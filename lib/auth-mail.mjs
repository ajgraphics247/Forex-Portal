import {renderAccess,templateIssue} from './access-content.mjs';
const codes={signup:'email_verification',invite:'client_invitation',recovery:'password_reset',changed:'password_changed'};
import {randomUUID,createHmac} from 'node:crypto';
import {sendMessage,transportFor} from './smtp.mjs';

const copy={
 changed:['Your AJ Portal password has changed','Your password was reset. If this was unexpected, contact support immediately.','Open portal'],
 signup:['Verify your AJ Portal email','Confirm your email address to finish creating your AJ Portal account.','Verify email'],
 invite:['Your AJ Portal invitation','You have been invited to AJ Portal. Accept your invitation to choose a password and access your client workspace.','Accept invitation'],
 recovery:['Reset your AJ Portal password','Use this link to choose a new password for your AJ Portal account.','Reset password']
};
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
 if((kind!=='changed'&&!token)||!generated.user?.email||!origin||!Object.hasOwn(copy,kind))throw Error('Missing email link');
 const [subject,intro,label]=copy[kind];
 // The fragment stays out of HTTP access logs. A user action consumes the token.
 const url=kind==='changed'?origin:origin+'/auth/access#'+new URLSearchParams({kind,token}).toString().replaceAll('&','&amp;');
 const body=`<div style="max-width:540px;margin:24px auto;font:16px Arial,sans-serif;color:#152c50;line-height:1.6">
 <div style="font-size:18px;color:#215ed7;font-weight:bold">AJ Portal</div>
 <h2 style="font-size:22px">${subject}</h2><p>${intro}</p>
 <p><a style="display:inline-block;background-color:#235fd9;color:#ffffff;padding:12px 22px;border-radius:7px;text-decoration:none" href="${url}">${label}</a></p>
 <p style="color:#52647e;font-size:14px">${kind==='changed'?'Contact support if you did not initiate this change.':'This link expires and can only be used once. If you did not expect this email, you can ignore it.'}</p></div>`;
 let content={subject,body};
 if(service){
  // Fetch the editable content without transmitting the one-time token to Postgres.
  try{
   const event=codes[kind];
   const {data:t,error}=await service.rpc('aj_access_template',{p_code:event,p_user:generated.user.id});
   if(error||!t||templateIssue(event,t.subject,t.body))throw Error();
   const link=kind==='changed'?origin:origin+'/auth/access#'+new URLSearchParams({kind,token});
   content=renderAccess(event,t,generated.user,origin,link);
  }catch{console.warn('Using built-in account email. Check template settings and migration 0011.')}
 }
 const transport=factory(config);
 try{return await sendMessage(transport,config,{recipient:generated.user.email,id:randomUUID(),...content,is_html:true});}
 finally{transport.close?.()}
}
