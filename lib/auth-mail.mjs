import {brandedEmail} from './brand-emails.mjs';
import {renderAccess,templateIssue} from './access-content.mjs';
const codes={signup:'email_verification',invite:'client_invitation',recovery:'password_reset',changed:'password_changed'};
import {randomUUID,createHmac} from 'node:crypto';
import {sendMessage,transportFor} from './smtp.mjs';

export function mailOrigin(env=process.env){
 const domain=env.VERCEL_PROJECT_PRODUCTION_URL||env.VERCEL_URL;
 const base=env.AJ_PORTAL_ORIGIN||(domain?'https://'+domain:'');
 if(!base)return null;
 try{
  const u=new URL(base);
  if(u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;
  if(u.protocol==='https:'||(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))return u.origin;
 }catch{}
 return null;
}
export async function reserveAuthMail(service,email,kind,request){
 const key=process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
 const digest=v=>createHmac('sha256',key).update(v).digest('hex');
 const ip=process.env.VERCEL==='1'?request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim():null;
 const {data,error}=await service.rpc('aj_allow_auth_mail',{p_recipient:digest(email),p_network:digest(ip||'shared'),p_kind:kind});
 if(error)throw Error('Auth mail throttle unavailable');
 return data===true;
}
export async function deliverAuthMail(config,origin,kind,generated,factory=transportFor,service=null){
 const token=generated?.properties?.hashed_token;
 if((kind!=='changed'&&!token)||!generated.user?.email||!origin||!Object.hasOwn(codes,kind))throw Error('Missing email link');
 const event=codes[kind];
 const link=kind==='changed'?origin:origin+'/auth/access#'+new URLSearchParams({kind,token});
 let content;
 if(service){
  try{
   const {data:t,error}=await service.rpc('aj_access_template',{p_code:event,p_user:generated.user.id});
   if(error||!t||templateIssue(event,t.subject,t.body))throw Error();
   content=renderAccess(event,t,generated.user,origin,link);
  }catch{console.warn('Using built-in account email. Check template settings and migration 0011.')}
 }
 if(!content)content=renderAccess(event,brandedEmail(event),generated.user,origin,link);
 const transport=factory(config);
 try{return await sendMessage(transport,config,{recipient:generated.user.email,id:randomUUID(),...content,is_html:true});}
 finally{transport.close?.()}
}
