import {mailParts} from './email-html.mjs';
import nodemailer from 'nodemailer';
import {randomUUID} from 'node:crypto';
const address=v=>typeof v==='string'&&v.length<=254&&/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(v)&&!v.includes('..')&&!v.startsWith('.');
export function smtpConfig(env=process.env){
 const host=env.SMTP_HOST?.trim()||'',port=Number(env.SMTP_PORT||587),user=env.SMTP_USER?.trim()||'',password=env.SMTP_PASSWORD||'';
 const fromEmail=env.SMTP_FROM_EMAIL?.trim()||'',fromName=(env.SMTP_FROM_NAME?.trim()||'AJ Portal').slice(0,100);
 const enabled=env.SMTP_ENABLED==='true';
 const missing=[];
 if(!host||!/^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/.test(host)||host.includes('..'))missing.push('SMTP_HOST');
 if(![465,587].includes(port))missing.push('SMTP_PORT (465 or 587)');
 if(!user||/[\r\n]/.test(user))missing.push('SMTP_USER');
 if(!password)missing.push('SMTP_PASSWORD');
 if(!address(fromEmail))missing.push('SMTP_FROM_EMAIL');
 if(/[\r\n]/.test(fromName))missing.push('SMTP_FROM_NAME');
 const serviceKey=(env.SUPABASE_SECRET_KEY||env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
 const publicKey=(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||env.NEXT_PUBLIC_SUPABASE_ANON_KEY||'').trim();
 const serviceReady=Boolean(serviceKey&&serviceKey!==publicKey);
 if(!serviceReady)missing.push('SUPABASE_SECRET_KEY');
 return {host,port,user,password,fromEmail,fromName,enabled,ready:missing.length===0,missing};
}
export function smtpPublicStatus(env=process.env){
 const {host,port,fromEmail,fromName,ready,enabled,missing}=smtpConfig(env);
 return {host,port,fromEmail,fromName,ready,enabled,missing,cronConfigured:Boolean(env.CRON_SECRET&&env.CRON_SECRET.length>=16)};
}
export function transportFor(c,createTransport=nodemailer.createTransport){
 if(!c.ready)throw Error('SMTP configuration incomplete.');
 return createTransport({
  host:c.host,port:c.port,secure:c.port===465,requireTLS:c.port===587,
  auth:{user:c.user,pass:c.password},
  tls:{...(c.servername?{servername:c.servername}:{}),minVersion:'TLSv1.2',rejectUnauthorized:true},
  connectionTimeout:7000,greetingTimeout:5000,socketTimeout:8000,dnsTimeout:5000,
  disableFileAccess:true,disableUrlAccess:true
 });
}
export async function sendMessage(transport,c,message){
 if(!address(message.recipient)||!message.id||!String(message.subject||'').trim()||!String(message.body||'').trim()){
  const e=new Error('Invalid email message.');e.code='AJ_BAD_MESSAGE';throw e;
 }
 const subject=String(message.subject).replace(/[\r\n]+/g,' ').slice(0,600);
 const info=await transport.sendMail({
  from:{name:c.fromName,address:c.fromEmail},to:{name:'',address:message.recipient},
  subject,...mailParts(message),messageId:'<aj-'+message.id+'@'+c.fromEmail.split('@')[1]+'>',
  disableFileAccess:true,disableUrlAccess:true
 });
 if(!Array.isArray(info.accepted)||!info.accepted.some(a=>String(a).toLowerCase()===message.recipient.toLowerCase())){
  const e=new Error('SMTP did not confirm acceptance.');e.code='AJ_UNCERTAIN';throw e;
 }
 return info.messageId;
}
export function classifySmtpError(e){
 const code=String(e?.code||''),command=String(e?.command||'').toUpperCase(),status=Number(e?.responseCode||0);
 if(code==='AJ_BAD_MESSAGE')return {result:'failed',error:'Invalid email message.'};
 if(code==='EAUTH')return {result:status>=400&&status<500?'retry':'failed',error:'SMTP authentication failed.'};
 if(code==='ETLS'||/CERT|TLS|SSL/.test(code))return {result:'failed',error:'SMTP TLS or certificate error.'};
 if(status>=400&&status<500)return {result:'retry',error:'SMTP temporarily unavailable.'};
 if(status>=500&&status<600)return {result:'failed',error:'SMTP rejected recipient or message.'};
 // A connection/timeout during DATA can conceal an accepted message. Only retry errors known to be pre-DATA.
 if(/^(EHLO|HELO|AUTH|STARTTLS|MAIL FROM|RCPT TO)/.test(command)||code==='EDNS'||code==='ECONNREFUSED'||e?.originalCode==='ECONNREFUSED'||['CONNECT_TIMEOUT','GREETING_TIMEOUT','UPGRADE_TIMEOUT'].includes(e?.timeoutType))
  return {result:'retry',error:'SMTP connection failed.'};
 return {result:'uncertain',error:'Delivery outcome unknown: review before retrying.'};
}
async function rpc(service,name,params){
 const {data,error}=await service.rpc(name,params);
 if(error)throw Error('Email queue operation failed.');
 return data;
}
// Durable claims are atomic, and each SMTP acceptance must be recorded before claiming another message.
export async function processOutbox(service,c,{userId=null,limit=3,transportFactory=transportFor,budgetMs=28000,portalOrigin=null}={}){
 const counts={claimed:0,sent:0,retry:0,failed:0,uncertain:0};
 if(!c.ready||!c.enabled)return {...counts,paused:true};
 const transport=transportFactory(c),start=Date.now();
 try{
  for(let i=0;i<Math.min(Math.max(1,limit),10);i++){
   if(Date.now()-start>budgetMs)break;
   const message=await rpc(service,'aj_claim_email',{p_user:userId});
   if(!message)break;
   counts.claimed++;
   let outcome;
   try{
    if(message.is_html&&message.body.includes('{{portal_link}}')){
     // Resolve the deployment URL only on the server. Never use a request Host header.
     message.body=portalOrigin?message.body.replaceAll('{{portal_link}}',()=>portalOrigin)
      :message.body.replace(/<a\b[^>]*href=["']\{\{portal_link\}\}["'][^>]*>[^<]*<\/a>/gi,'Sign in to AJ Portal').replaceAll('{{portal_link}}','AJ Portal');
    }
    await sendMessage(transport,c,message);outcome={result:'sent',error:null};}
   catch(e){outcome=classifySmtpError(e);}
   const recorded=await rpc(service,'aj_finish_email',{p_id:message.id,p_token:message.claim_token,p_result:outcome.result,p_error:outcome.error});
   if(!recorded)throw Error('Email queue claim no longer valid.');
   counts[outcome.result]++;
  }
  return counts;
 }finally{transport.close?.();}
}
export async function sendTestEmail(c,recipient,transportFactory=transportFor){
 const transport=transportFactory(c);
 try{return await sendMessage(transport,c,{id:randomUUID(),recipient,subject:'AJ Portal — SMTP test',body:'Your AJ Portal SMTP server accepted this test message. This confirms SMTP sending is working; check your inbox and spam folder.'});}
 finally{transport.close?.();}
}
export {address as validMailAddress};
