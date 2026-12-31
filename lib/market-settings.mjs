import {createCipheriv,createDecipheriv,hkdfSync,randomBytes} from 'node:crypto';
import {lookup} from 'node:dns/promises';
import {get} from 'node:https';
import ipaddr from 'ipaddr.js';

function encryptionKey(kind){
 const secret=(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
 if(!secret)throw Error('Missing server secret');
 return hkdfSync('sha256',secret,process.env.NEXT_PUBLIC_SUPABASE_URL||'','AJ market settings v1 '+kind,32);
}
export function encrypt(kind,value){
 const iv=randomBytes(12);
 const cipher=createCipheriv('aes-256-gcm',encryptionKey(kind),iv);
 const data=Buffer.concat([cipher.update(JSON.stringify(value),'utf8'),cipher.final()]);
 return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64');
}
export function decrypt(kind,sealed){
 const data=Buffer.from(sealed,'base64');
 const cipher=createDecipheriv('aes-256-gcm',encryptionKey(kind),data.subarray(0,12));
 cipher.setAuthTag(data.subarray(12,28));
 return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)),cipher.final()]).toString());
}
export function validateUrl(raw){
 if(typeof raw!=='string'||raw.length>2048||!/^https:\/\//i.test(raw)||/[\s\\#]/.test(raw))throw Error('url');
 const url=new URL(raw);
 const host=url.hostname;
 if(url.protocol!=='https:'||url.port||url.username||url.password||!host.includes('.')||ipaddr.isValid(host)||host.endsWith('.')||/\.(local|internal|localhost|home|lan)$/.test(host))throw Error('url');
 for(const name of url.searchParams.keys()){
  if(/key|token|secret|password|auth|signature|credential|^sig$/i.test(name))throw Error('url');
 }
 return url.href;
}
export function draft(input,previous){
 let url;
 try{url=validateUrl(input.url?.trim())}catch{throw Error('Use a public HTTPS URL without credentials. Enter the key separately.')}
 const auth=input.auth;
 if(!['bearer','x-api-key','none'].includes(auth))throw Error('Select an authentication method.');
 const key=auth==='none'?'':input.key||((previous?.url===url&&previous.auth===auth)?previous.key:'');
 if(auth!=='none'&&(typeof key!=='string'||!/^[!-~]{1,2048}$/.test(key)))throw Error('Enter the API key for this URL and authentication method.');
 return {url,key,auth};
}
export function publicSettings(records){
 return Object.fromEntries(['quotes','calendar'].map(kind=>{
  const row=records[kind];
  let value,reset=false;
  if(row.sealed){
   try{value=decrypt(kind,row.sealed)}catch{reset=true}
  }
  return [kind,{enabled:row.enabled,version:row.version,url:value?.url||'',auth:value?.auth||'bearer',hasKey:Boolean(value?.key),saved:Boolean(row.sealed),reset,
   legacy:!row.sealed&&Boolean(process.env[kind==='quotes'?'MARKET_QUOTES_URL':'MARKET_CALENDAR_URL'])}];
 }));
}
export async function destination(url,resolve=lookup){
 const {hostname}=new URL(validateUrl(url));
 const ips=await resolve(hostname,{all:true});
 if(!ips.length||ips.some(i=>ipaddr.process(i.address).range()!=='unicast'))throw Error('Destination unavailable');
 return ips.find(i=>i.family===4)||ips[0];
}
// Connect to the verified IP while retaining the original HTTPS hostname for TLS.
// No redirects, connection reuse, cookies, portal headers or provider error bodies.
export async function readProvider(config){
 const url=new URL(validateUrl(config.url));
 const ip=await destination(url.href);
 const headers={Accept:'application/json'};
 if(config.auth==='bearer')headers.Authorization='Bearer '+config.key;
 else if(config.auth==='x-api-key')headers['X-API-Key']=config.key;
 return new Promise((resolve,reject)=>{
  const req=get(url,{agent:false,family:ip.family,headers,signal:AbortSignal.timeout(8500),
   lookup:(_host,_opts,done)=>done(null,ip.address,ip.family)},res=>{
   if(res.statusCode!==200){res.destroy();reject(Error('Unavailable'));return}
   const chunks=[];let size=0;
   res.on('error',reject);
   res.on('data',b=>{
    size+=b.length;
    if(size>3000000){res.destroy();reject(Error('Payload too large'));return}
    chunks.push(b);
   });
   res.on('end',()=>{
    const text=Buffer.concat(chunks).toString('utf8');
    if(config.key&&config.key.length>=8&&text.includes(config.key))reject(Error('Invalid response'));
    else resolve(text);
   });
  });
  req.on('error',reject);
 });
}
