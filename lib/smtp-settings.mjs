import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto';
import {lookup} from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import {smtpConfig} from './smtp.mjs';
import {supabaseService} from './supabase-server.mjs';

const serviceKey=()=> (process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
function key(){
 const secret=process.env.SMTP_SETTINGS_KEY?.trim()||serviceKey();
 if(!secret)throw Error('Missing key');
 return hkdfSync('sha256',secret,process.env.NEXT_PUBLIC_SUPABASE_URL||'','AJ Portal SMTP settings v1',32);
}
function seal(settings){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);
 const bytes=Buffer.concat([cipher.update(JSON.stringify(settings),'utf8'),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64');
}
function open(sealed){
 const bytes=Buffer.from(sealed,'base64');
 const cipher=createDecipheriv('aes-256-gcm',key(),bytes.subarray(0,12));
 cipher.setAuthTag(bytes.subarray(12,28));
 return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString());
}
function config(v){
 return smtpConfig({...process.env,SMTP_HOST:v.host,SMTP_PORT:v.port,SMTP_USER:v.user,SMTP_PASSWORD:v.password,SMTP_FROM_NAME:v.fromName,SMTP_FROM_EMAIL:v.fromEmail,SMTP_ENABLED:String(v.enabled)});
}
export async function loadSmtp(service){
 const env=smtpConfig();
 if(!serviceKey()||env.missing.includes('SUPABASE_SECRET_KEY'))return {...env,problem:'The developer must configure the server Supabase secret key once.'};
 try{
  const {data,error}=await (service||supabaseService()).rpc('aj_read_smtp');
  if(error){
   if(['PGRST202','42883'].includes(error.code))return {...env,problem:'Apply migration 0009 to enable editing.'};
   throw Error();
  }
  if(!data)return env;
  try{return {...config(open(data.sealed)),version:data.updated}}
  catch{return {ready:false,enabled:false,version:data.updated,reenter:true,problem:'The encryption key changed. Re-enter all SMTP settings to replace the saved connection.'}}
 }catch{return {ready:false,enabled:false,problem:'Unable to load SMTP settings. Check migration 0009 and the server connection.'}}
}
export async function adminSmtp(){
 const {host,port,fromEmail,fromName,ready,enabled,problem,reenter,version,user,password}=await loadSmtp();
 return {host,port,fromEmail,fromName,ready,enabled,problem,version,editable:!problem||!!reenter,hasLogin:!!(user&&password),cronConfigured:(process.env.CRON_SECRET||'').length>=16};
}
export async function saveSmtp(data,actor,service=supabaseService()){
 const old=await loadSmtp(service);
 if(old.problem&&!old.reenter)return old.problem;
 if((data.version??null)!==(old.version??null))return 'Settings changed. Reload and try again.';
 const {host,port,user,password,fromEmail,fromName,enabled}=data;
 if(![host,user,password,fromEmail,fromName].every(v=>typeof v==='string'&&!/[\r\n\0]/.test(v))||
    ![465,587].includes(port)||typeof enabled!=='boolean'||host.length>253||user.length>320||password.length>1024||fromName.length>100)
  return 'Check the SMTP fields and port.';
 const keep=!user.trim()&&!password&&old.host===host.trim()&&old.port===port;
 if(!keep&&(!user.trim()||!password))return 'Enter both username and password for a new or changed connection.';
 const c=config({host,port,user:keep?old.user:user,password:keep?old.password:password,fromEmail,fromName,enabled});
 if(!c.ready||!c.host.includes('.')||ipaddr.isValid(c.host))return 'Enter a valid SMTP hostname, sender address and login.';
 const {error}=await service.rpc('aj_store_smtp',{p_actor:actor,p_sealed:seal(c),p_version:old.version??null});
 return error?'Could not save settings. Check migration 0009 and reload the panel.':null;
}
// Pin the SMTP socket to a public address and retain the original TLS hostname.
export async function deliveryConfig(c,resolve=lookup){
 if(!c.version)return c;
 const addresses=await resolve(c.host,{all:true});
 if(!addresses.length||addresses.some(a=>ipaddr.process(a.address).range()!=='unicast'))throw Error('Invalid SMTP destination');
 return {...c,host:addresses[0].address,servername:c.host};
}
