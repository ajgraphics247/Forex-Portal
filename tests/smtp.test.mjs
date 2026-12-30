import test from 'node:test';
import assert from 'node:assert/strict';
import {SMTPServer} from 'smtp-server';
import nodemailer from 'nodemailer';
import {smtpConfig,smtpPublicStatus,transportFor,processOutbox,sendTestEmail,classifySmtpError} from '../lib/smtp.mjs';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const env={SMTP_ENABLED:'true',SMTP_HOST:'smtp.example.invalid',SMTP_PORT:'587',SMTP_USER:'test-user',SMTP_PASSWORD:'synthetic-test-secret',SMTP_FROM_EMAIL:'notifications@example.invalid',SUPABASE_SECRET_KEY:'synthetic-test-key',CRON_SECRET:'synthetic-cron-secret'};
test('SMTP configuration is strict and never leaks credentials to Admin UI',()=>{
 const c=smtpConfig(env);assert.equal(c.ready,true);
 assert.equal(c.enabled,true);
 assert.equal(smtpConfig({...env,SMTP_PORT:'25'}).ready,false);
 assert.equal(smtpConfig({...env,SMTP_HOST:'https://evil.invalid'}).ready,false);
 assert.equal(smtpConfig({...env,SMTP_FROM_EMAIL:'two@example.invalid,other@example.invalid'}).ready,false);
 assert.equal(smtpConfig({...env,SMTP_PASSWORD:''}).ready,false);
 assert.equal(smtpConfig({...env,SMTP_ENABLED:'false'}).enabled,false);
 assert.ok(!JSON.stringify(smtpPublicStatus(env)).includes('synthetic-test-secret'));
 assert.ok(!JSON.stringify(smtpPublicStatus(env)).includes('test-user'));
 let options;
 transportFor(c,o=>{options=o;return {}});
 assert.equal(options.requireTLS,true);assert.equal(options.tls.rejectUnauthorized,true);
 transportFor(smtpConfig({...env,SMTP_PORT:'465'}),o=>{options=o;return {}});
 assert.equal(options.secure,true);
 assert.equal(classifySmtpError({code:'ETIMEDOUT',command:'DATA'}).result,'uncertain');
 assert.equal(classifySmtpError({code:'ECONNECTION',command:'CONN'}).result,'uncertain');
 assert.equal(classifySmtpError({code:'ETIMEDOUT',command:'CONN',timeoutType:'CONNECT_TIMEOUT'}).result,'retry');
 assert.equal(classifySmtpError({code:'ETIMEDOUT',command:'CONN',timeoutType:'SOCKET_TIMEOUT'}).result,'uncertain');
 assert.equal(classifySmtpError({code:'EENVELOPE',responseCode:550}).result,'failed');
 assert.equal(classifySmtpError({code:'EMESSAGE',responseCode:451,command:'DATA'}).result,'retry');
});
test('Worker sends real MIME messages through authenticated, certificate-validated local SMTP with STARTTLS and records outcomes',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'aj-smtp-test-'));
 const key=join(temp,'key.pem'),cert=join(temp,'cert.pem');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',key,'-out',cert,'-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost'],{stdio:'ignore'});
 const certificate=readFileSync(cert),messages=[];
 const server=new SMTPServer({
  key:readFileSync(key),cert:certificate,secure:false,authOptional:false,disabledCommands:[],
  onAuth(auth,session,cb){auth.username==='test-user'&&auth.password==='synthetic-test-secret'&&session.secure?cb(null,{user:'test-user'}):cb(new Error('Unauthorized'))},
  onData(stream,session,cb){let data='';stream.on('data',chunk=>data+=chunk);stream.on('end',()=>{messages.push({data,secure:session.secure,to:session.envelope.rcptTo[0].address});cb(null,'accepted');});}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 try{
  const c=smtpConfig(env);
  const factory=config=>transportFor(config,options=>nodemailer.createTransport({...options,host:'127.0.0.1',port:server.server.address().port,tls:{...options.tls,ca:certificate,servername:'localhost'}}));
  const row={id:'00000000-0000-4000-8000-000000000015',claim_token:'claim-token',recipient:'client@example.invalid',subject:'Welcome Client',body:'Hello client. Your demo account is ready.'};
  let queue=[row],finishes=[];
  const service={async rpc(name,params){if(name==='aj_claim_email')return {data:queue.shift()||null};if(name==='aj_finish_email'){finishes.push(params);return {data:true};}throw Error('Unexpected RPC')}};
  const counts=await processOutbox(service,c,{transportFactory:factory});
  assert.equal(counts.sent,1);assert.equal(finishes[0].p_result,'sent');assert.equal(finishes[0].p_token,'claim-token');
  assert.equal(messages[0].secure,true);assert.equal(messages[0].to,row.recipient);assert.match(messages[0].data,/Welcome Client/);assert.match(messages[0].data,/aj-00000000-0000-4000-8000-000000000015@example.invalid/);
  await sendTestEmail(c,'admin@example.invalid',factory);
  assert.equal(messages.length,2);assert.equal(messages[1].to,'admin@example.invalid');
  queue=[row];finishes=[];
  const tempFailure=await processOutbox(service,c,{transportFactory:()=>({async sendMail(){throw Object.assign(Error('sensitive SMTP reply'),{responseCode:451,command:'DATA'})}})});
  assert.equal(tempFailure.retry,1);assert.equal(finishes[0].p_error,'SMTP temporarily unavailable.');
  queue=[row];finishes=[];
  const ambiguous=await processOutbox(service,c,{transportFactory:()=>({async sendMail(){throw Object.assign(Error('lost connection'),{code:'ETIMEDOUT',command:'DATA'})}})});
  assert.equal(ambiguous.uncertain,1);assert.equal(finishes[0].p_result,'uncertain');
  const paused=await processOutbox(service,{...c,enabled:false},{transportFactory:()=>{throw Error('Should not connect')}});
  assert.equal(paused.paused,true);
 }finally{await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true});}
});
test('HTML mail includes a text alternative and filters active markup',async()=>{
 const {sendMessage}=await import('../lib/smtp.mjs');
 let mail;
 await sendMessage({sendMail:async data=>{mail=data;return {accepted:['test@example.com']}}},{fromEmail:'portal@example.com'},{id:'1',recipient:'test@example.com',subject:'Hello',is_html:true,body:'<p style="color:#2456ab" onclick="alert()">Welcome <strong>Ali</strong></p><script>bad()</script>'});
 assert.match(mail.html,/color:#2456ab/);assert.doesNotMatch(mail.html,/onclick|script/);assert.match(mail.text,/Welcome Ali/);
});
test('All account emails use the same transport with one-time links in HTML and text',async()=>{
 const {mailOrigin,deliverAuthMail}=await import('../lib/auth-mail.mjs');
 assert.equal(mailOrigin({AJ_PORTAL_ORIGIN:'http://example.com'}),null);
 assert.equal(mailOrigin({VERCEL_PROJECT_PRODUCTION_URL:'portal.example.com'}),'https://portal.example.com');
 const c=smtpConfig(env),token='a'.repeat(64);
 for(const kind of ['invite','signup','recovery']){
  let mail;
  const factory=cfg=>{assert.equal(cfg,c);return {async sendMail(v){mail=v;return {accepted:['user@example.com']}}}};
  const link={user:{email:'user@example.com'},properties:{hashed_token:token}};
  await deliverAuthMail(c,'https://portal.example.com',kind,link,factory);
  assert.ok(mail.text.includes('https://portal.example.com/auth/access#kind='+kind+'&token='+token),mail.text);
  assert.ok(mail.html.includes('#kind='+kind+'&amp;token='+token));
  await assert.rejects(()=>deliverAuthMail(c,'https://portal.example.com',kind,link,()=>({async sendMail(){throw Error('send failed')}})),/send failed/);
 }
});
test('Access links are scoped to their messages and personalized in one pass',async()=>{
 const {templateIssue,renderAccess}=await import('../lib/access-content.mjs');
 const code='email_verification',subject='Verify {{first_name}}',body='<p>{{client_name}}</p><a style="color:blue" href="{{verification_link}}">Open</a>';
 assert.equal(templateIssue(code,subject,body),'');
 for(const b of ['<img src="https://example.com/{{verification_link}}">','<a href="https://example.com/{{verification_link}}">x</a>','{{invitation_link}}','Missing'])assert.ok(templateIssue(code,subject,b));
 assert.ok(templateIssue(code,'{{verification_link}}',body));
 const out=renderAccess(code,{subject,body,name:'Ali <b> {{verification_link}}'},{},'https://example.org','https://example.org/#kind=signup&token=private');
 assert.match(out.body,/Ali &lt;b&gt; {{verification_link}}/);
 assert.equal(out.subject,'Verify Ali');assert.equal(out.body.split('private').length,2);
 assert.equal(templateIssue(code,subject,'<p>{{verification_link}}</p>'),'');
});
test('All 35 branded designs render matching HTML and readable plain text',async()=>{
 const {brandedEmail}=await import('../lib/brand-emails.mjs');
 const {groups}=await import('../lib/template-fields.mjs');
 const {draftTest}=await import('../lib/template-test.mjs');
 const {mailParts}=await import('../lib/email-html.mjs');
 const keys=Object.values(groups).flat();assert.equal(keys.length,35);
 for(const code of keys){
  const design=brandedEmail(code);
  const m=draftTest({...design,event_code:code,recipient:'test@example.com'});
  const {html,text}=mailParts(m);
  assert.match(html,/class="aj-mark"/);assert.match(html,/href="https:\/\/portal.example.invalid/);
  assert.match(text,/Hello Aamir,/);assert.doesNotMatch(text,/AJ AJ|{{|token=/);
  assert.doesNotMatch(html,/{{|<script|<style|<img/);
 }
});
test('Queued notification links use the configured portal origin',async()=>{
 const {brandedEmail}=await import('../lib/brand-emails.mjs');
 const row={id:'1',recipient:'person@example.com',claim_token:'id',is_html:true,...brandedEmail('welcome')};
 let mail;
 const service={async rpc(name){return {data:name==='aj_claim_email'?row:true}}};
 const transportFactory=()=>({async sendMail(v){mail=v;return {accepted:[row.recipient]}}});
 await processOutbox(service,smtpConfig(env),{limit:1,portalOrigin:'https://portal.example.com',transportFactory});
 assert.match(mail.html,/href="https:\/\/portal.example.com"/);assert.doesNotMatch(mail.text,/portal_link/);
});
