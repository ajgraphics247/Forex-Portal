import {SMTPServer} from 'smtp-server';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {once} from 'node:events';
export async function localMail(){
 const temp=mkdtempSync(join(tmpdir(),'aj-route-'));
 const key=join(temp,'key.pem'),cert=join(temp,'cert.pem'),preload=join(temp,'local.cjs');
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',key,'-out',cert,'-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'ignore'});
 const messages=[];
 const server=new SMTPServer({key:readFileSync(key),cert:readFileSync(cert),secure:true,disableReverseLookup:true,
  onAuth(auth,session,cb){auth.username==='local-user'&&auth.password==='local-secret'&&session.secure?cb(null,{user:'local-user'}):cb(new Error('Unauthorized'))},
  onData(stream,session,cb){let data='';stream.on('data',chunk=>data+=chunk);stream.on('end',()=>{messages.push(data);cb(null,'accepted')})}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 // The local test server uses an ephemeral port instead of a privileged port.
 writeFileSync(preload,`const tls=require('node:tls'),connect=tls.connect;
 tls.connect=function(o,...args){if(o.host==='127.0.0.1'&&Number(o.port)===465)o={...o,port:${server.server.address().port}};return connect.call(this,o,...args)};`);
 return {messages,preload,env:{NODE_EXTRA_CA_CERTS:cert,SMTP_ENABLED:'true',SMTP_HOST:'127.0.0.1',SMTP_PORT:'465',SMTP_USER:'local-user',SMTP_PASSWORD:'local-secret',SMTP_FROM_EMAIL:'portal@example.com'},
 close(){server.close();rmSync(temp,{recursive:true,force:true})}};
}
