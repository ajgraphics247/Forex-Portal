import {draftTest,sendDraftTest} from '../../../lib/template-test.mjs';
import {templateIssue} from '../../../lib/access-content.mjs';
import {after} from 'next/server';
import {reserveAuthMail,deliverAuthMail,mailOrigin} from '../../../lib/auth-mail.mjs';
import {cleanEmail} from '../../../lib/email-html.mjs';
import { recoveryClient, supabaseServer, supabaseInviteAdmin, originFor, SetupError } from '../../../lib/supabase-server.mjs';
import {adminSmtp,loadSmtp,saveSmtp,deliveryConfig} from '../../../lib/smtp-settings.mjs';
import {sendTestEmail,classifySmtpError} from '../../../lib/smtp.mjs';
import {scheduleMail,drainMailQueue} from '../../../lib/mail-worker.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=60;
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store, max-age=0'}});
const text=(v,max)=>typeof v==='string'?v.trim().slice(0,max):'';
const emailOf=v=>text(v,254).toLowerCase();
const validEmail=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const validPassword=v=>typeof v==='string'&&v.length>=12&&v.length<=128;
const workspaceRoles={client:'client','back-office':'back_office',admin:'admin'};
const workspaceActions={client:new Set(['profile','account','request','ticket','notifications-read','ib-apply']),'back-office':new Set(['client-trades','client-bio','profile','request-status','review-live-account','review-kyc','reply','signal','delete-signal','staff-create-account','invite-client','verify-registration','review-registration','manual-verify','set-registration','ib-review','banner-save','banner-delete','client-correction','account-rename','signal-edit']),admin:new Set(['portal-options','method-layout','profile','admin-access','user-status','user-role','staff-permissions','save-email-template','template-test','template-category','payment-methods','payment-method-add','save-integration','smtp-save','smtp-test','smtp-process','smtp-retry','referral-settings','referral-review','referral-reconcile'])};
// Default to the role returned by the verified database profile; explicit legacy requests still enforce exact role.
const capabilityForAction={'client-trades':'client_view','client-bio':'client_view','client-correction':'client_view','account-rename':'client_view','signal-edit':'signals_manage','banner-save':'ib_review','banner-delete':'ib_review','request-status':'funding_review','review-live-account':'account_review','review-kyc':'kyc_review','reply':'support_manage','signal':'signals_manage','delete-signal':'signals_manage','staff-create-account':'account_create','invite-client':'client_create','verify-registration':'registration_review','review-registration':'registration_review','manual-verify':'registration_review','set-registration':'registration_review','ib-review':'ib_review'};
const workspaceOf=request=>new URL(request.url).searchParams.get('workspace')||'auto';
const workspaceAllowed=workspace=>workspace==='auto'||Object.hasOwn(workspaceRoles,workspace);
const resolvedWorkspace=(requested,role)=>{
 const actual=Object.keys(workspaceRoles).find(key=>workspaceRoles[key]===role);
 if(role==='admin'&&requested==='back-office')return 'back-office';
 // Staff may open their own Client Portal; every query there is limited to their own user ID.
 if(requested==='client'&&(role==='admin'||role==='back_office'))return 'client';
 return actual&&(requested==='auto'||requested===actual)?actual:null;
};
// The administrator may explicitly enter Back Office only after the latest migration is installed.
async function verifyWorkspaceAccess(s,workspace,profile){
 if(workspace==='client'&&profile.role!=='client'){
  const {data,error}=await s.rpc('aj_staff_client_access');
  if(error||data!==true)throw new SetupError('Apply Supabase migration 0017_staff_client_portal.sql before opening the Client Portal.');
 }
 if(workspace==='back-office'&&profile.role==='admin'){
  const {data,error}=await s.rpc('aj_back_office_access');
  if(error||data!==true)throw new SetupError('Apply Supabase migration 0004_admin_workspace_switch.sql before switching Admin to Back Office.');
 }
}
// Which Admin sections an action belongs to. The database enforces the same limits on writes.
const adminSections={'method-layout':['payments'],'banner-save':['referrals'],'banner-delete':['referrals'],'user-status':['user_management','staff_access'],'user-role':['staff_access'],'staff-permissions':['staff_access'],'save-email-template':['email_templates'],'template-test':['email_templates'],'template-category':['email_templates'],'payment-methods':['payments'],'payment-method-add':['payments'],'smtp-save':['mail_server'],'smtp-test':['mail_server'],'smtp-process':['mail_server','email_outbox'],'smtp-retry':['email_outbox'],'referral-settings':['referrals'],'referral-review':['referrals'],'referral-reconcile':['referrals']};
async function getAdminAccess(s){
 const {data,error}=await s.rpc('aj_my_admin_sections');
 if(error||!Array.isArray(data?.sections))throw new SetupError('Apply Supabase migration 0020_admin_sections.sql.');
 return data;
}
const wrongWorkspace=()=>json({error:'This account is not authorized for this workspace.',wrongWorkspace:true},403);
function fail(e){if(e instanceof SetupError)return json({error:e.message,setupRequired:true},503);console.error('AJ Portal backend error:',e?.code||e?.name||'unknown');return json({error:'Portal data is temporarily unavailable. Check your Supabase project and run the included database migration.'},500)}
async function verifiedUser(supabase){
 const {data,error}=await supabase.auth.getUser();
 if(error||!data?.user)return null;
 return data.user;
}
async function query(q){const {data,error}=await q;if(error)throw error;return data}
async function getProfile(s,userId){return query(s.from('aj_profiles').select('id,email,name,country,role,status,created,invite_pending,registration_source,registration_status,email_verified,registration_verified_at,registration_rejection_reason,registration_reviewed_at').eq('id',userId).maybeSingle())}
// Explicit new columns make stale schemas fail closed instead of treating live applications as demo.
async function getPermissions(s){
 const perms=await query(s.rpc('aj_my_permissions'));
 if(!Array.isArray(perms))throw new SetupError('Apply migration 0006_staff_permissions_and_settings.sql.');
 return perms;
}
const typedColumns={
 aj_accounts:'id,user_id,label,currency,balance,created,account_type,status,reason',
 aj_requests:'id,user_id,kind,amount,status,created,account_type,method_code,reason,account_id,account_label',
 aj_tickets:'id,user_id,subject,message,reply,status,created,account_type',
 aj_kyc_documents:'id,user_id,kind,status,mime_type,size_bytes,reason,reviewed_at,created'
};
const order=(s,table)=>s.from(table).select(typedColumns[table]||'*').order('created',{ascending:false}).order('id',{ascending:false});
async function listAll(queryFactory, maxRows=5000){
 // Supabase's default row cap is 1,000; request bounded pages to avoid silently losing rows.
 const out=[];const size=250;
 for(let offset=0;offset<maxRows;offset+=size){
  const rows=await query(queryFactory().range(offset,offset+size-1));
  out.push(...rows);if(rows.length<size)return out;
 }
 const more=await query(queryFactory().range(maxRows,maxRows));
 if(more.length)throw new Error('Workspace list exceeds the supported 5,000-row limit.');
 return out;
}
export async function GET(request){
 try {
  const requested=workspaceOf(request);
  if(!workspaceAllowed(requested))return json({error:'Invalid workspace.'},400);
  const s=await supabaseServer(request), identity=await verifiedUser(s);
  const {data:portalOptions}=await s.rpc('aj_portal_options');
  if(!identity)return json({identity:null,profile:null,portalOptions});
  const profile=await getProfile(s,identity.id);
  if(!profile)return json({error:'Your profile was not found. Ask the administrator to apply the AJ Portal database migrations.'},409);
  const workspace=resolvedWorkspace(requested,profile.role);
  if(!workspace)return wrongWorkspace();
  if(profile.status!=='active')return json({profile,suspended:true,workspace});
  if(profile.invite_pending)return json({profile,workspace,invitePending:true});
  const permissions=await getPermissions(s);
  await verifyWorkspaceAccess(s,workspace,profile);
  if(workspace==='back-office'&&!permissions.length)return wrongWorkspace();
  const {data:details,error:detailsError}=await s.from('aj_profile_details').select('user_id,phone,city,state_region,postal_code,address_line,referral_code,referred_by_code,updated_at').eq('user_id',profile.id).maybeSingle();
  if(detailsError||!details)throw new SetupError('Apply Supabase migration 0026_client_profile_details.sql after 0025.');
  const result={portalOptions,identity:{email:profile.email,name:profile.name},profile:{...profile,details},workspace,permissions};
  result.paymentMethods=await query(s.from('aj_payment_methods').select('*').order('position'));
  if(workspace==='client'){
   const [accounts,requests,tickets,signals,kycDocuments,updates,referrals,ib]=await Promise.all([
    listAll(()=>order(s,'aj_accounts').eq('user_id',profile.id)),
    listAll(()=>order(s,'aj_requests').eq('user_id',profile.id)),
    listAll(()=>order(s,'aj_tickets').eq('user_id',profile.id)),
    query(order(s,'aj_signals').limit(100)),
    listAll(()=>order(s,'aj_kyc_documents').eq('user_id',profile.id)),
    (async()=>{
     const {data,error}=await s.rpc('aj_my_client_updates');
     if(error||!Array.isArray(data?.notifications)||!Number.isSafeInteger(data?.demoBalance)||!Number.isSafeInteger(data?.legacyFundingBalance)||!Number.isSafeInteger(data?.unreadCount))throw new SetupError('Apply Supabase migration 0023_account_funding.sql after 0022.');
     return data;
    })(),
    (async()=>{const {data,error}=await s.rpc('aj_my_referrals');if(error||!Array.isArray(data?.rows))throw new SetupError('Apply Supabase migration 0027_referral_program.sql.');return data;})(),
    (async()=>{const {data,error}=await s.rpc('aj_my_ib');if(error||!data?.status)throw new SetupError('Apply Supabase migration 0028_introducing_brokers.sql.');return data;})()
   ]);
   if(!ib.approved)result.profile.details={...details,referral_code:null,referred_by_code:null};
   const referralLink=ib.approved&&referrals.can_share&&details.referral_code?originFor(request)+'/?ref='+encodeURIComponent(details.referral_code):null;
   return json({...result,accounts,requests,tickets,signals,kycDocuments,demoBalance:updates.demoBalance,legacyFundingBalance:updates.legacyFundingBalance,notifications:updates.notifications,unreadCount:updates.unreadCount,referrals,referralLink,ib,banners:referralLink?await query(s.from('aj_promotional_banners').select('*').eq('active',true).order('created',{ascending:false})):[]});
  }
  if(workspace==='back-office'){
   const has=(...keys)=>keys.some(k=>permissions.includes(k)), clientReaders=['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','registration_review'];
   const [profiles,accounts,requests,tickets,signals,kycDocuments,kycStatuses,profileDetails,ibRequests]=await Promise.all([
    has(...clientReaders)?listAll(()=>order(s,'aj_profiles')):[],
    has('client_view','account_create','account_review')?listAll(()=>order(s,'aj_accounts')):[],
    has('client_view','funding_review')?listAll(()=>order(s,'aj_requests')):[],
    has('client_view','support_manage')?listAll(()=>order(s,'aj_tickets')):[],
    has('client_view','signals_manage')?query(order(s,'aj_signals').limit(100)):[],
    has('kyc_review')?listAll(()=>order(s,'aj_kyc_documents').neq('status','Uploading')):[],
    has('client_view','account_review','kyc_review')?listAll(()=>s.rpc('aj_client_kyc_statuses').order('user_id')):[],
    has('client_view')?listAll(()=>s.from('aj_profile_details').select('user_id,phone,city,state_region,postal_code,address_line,referral_code,referred_by_code,updated_at').order('user_id')):[],
    has('ib_review')?query(s.rpc('aj_ib_queue')):[]
   ]);
   const detailsByUser=new Map(profileDetails.map(d=>[d.user_id,d]));
   const users=profiles.filter(u=>u.role==='client').map(u=>detailsByUser.has(u.id)?{...u,details:detailsByUser.get(u.id)}:u),map=new Map(profiles.map(u=>[u.id,u]));
   const names=rows=>rows.map(r=>({...r,name:map.get(r.user_id)?.name||'Client',email:map.get(r.user_id)?.email||''}));
   return json({...result,signals,backOffice:{users,people:profiles.map(u=>detailsByUser.has(u.id)?{...u,details:detailsByUser.get(u.id)}:u),accounts:names(accounts),requests:names(requests),tickets:names(tickets),kycDocuments:names(kycDocuments),kycStatuses,ibRequests,banners:has('ib_review')?await query(s.from('aj_promotional_banners').select('*').order('created',{ascending:false})):[],invitesConfigured:Boolean(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY)}});
  }
  const access=await getAdminAccess(s);
  const adminLimits=await query(s.from('aj_admin_limits').select('user_id,sections,permissions').order('user_id'));
  const [users,audit,staffPermissions,templates,integrations,outbox,referrals]=await Promise.all([
   listAll(()=>order(s,'aj_profiles')),query(order(s,'aj_audit_log').limit(250)),
   listAll(()=>s.from('aj_staff_permissions').select('user_id,permissions,updated').order('user_id')),
   query(s.from('aj_email_templates').select('*').order('title')),
   query(s.from('aj_integrations').select('*').order('category')),
query(s.from('aj_email_outbox').select('id,user_id,template_code,recipient,subject,body,is_html,status,created,attempts,next_attempt_at,last_attempt_at,sent_at,last_error').order('created',{ascending:false}).order('id',{ascending:false}).limit(100)),
   access.sections.includes('referrals')?query(s.rpc('aj_admin_referrals')):null
  ]);
  const categories=await s.from('aj_template_categories').select('id,name').order('position');
  if(categories.error&&!['PGRST205','42P01'].includes(categories.error.code))throw categories.error;
  return json({...result,admin:{users,audit,staffPermissions,templates,categories:categories.data,integrations,outbox,referrals,smtp:access.sections.includes('mail_server')?await adminSmtp():{},access,adminLimits,invitesConfigured:Boolean(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY)}});
 } catch(e){return fail(e)}
}
async function prepareAuthMail(request,email,kind){
 const origin=mailOrigin(),c=await loadSmtp();
 if(!origin||!c.ready||!c.enabled)return {failure:json({error:'Account email is unavailable. Contact the portal administrator.'},503)};
 const service=supabaseInviteAdmin();
 try{
  if(!await reserveAuthMail(service,email,kind,request))return {failure:json({error:'Too many email requests. Please wait before trying again.'},429)};
  return {service,origin,config:await deliveryConfig(c)};
 }catch{return {failure:json({error:'Email service unavailable. Ask the administrator to check mail settings and migration 0010.'},503)}}
}
export async function POST(request){
 try{
  if(!request.headers.get('content-type')?.startsWith('application/json')||request.headers.get('sec-fetch-site')==='cross-site')return json({error:'Invalid request.'},403);
  const origin=request.headers.get('origin');
  if(origin&&origin!==originFor(request))return json({error:'Invalid request origin.'},403);
  if(Number(request.headers.get('content-length')||0)>262144)return json({error:'Request is too large.'},413);
  const raw=await request.text();if(raw.length>262144)return json({error:'Request is too large.'},413);
  let data;try{data=JSON.parse(raw)}catch{return json({error:'Invalid JSON.'},400)}
  if(!data||typeof data!=='object'||Array.isArray(data))return json({error:'Invalid request.'},400);
  if(raw.length>16384&&!['client-trades','save-email-template','template-test'].includes(data.action))return json({error:'Request is too large.'},413);
  const requested=workspaceOf(request);
  if(!workspaceAllowed(requested))return json({error:'Invalid workspace.'},400);
  const action=text(data.action,80),s=await supabaseServer(request);
  if(action==='logout'){
   const {error}=await s.auth.signOut({scope:'local'});if(error&&error.code!=='session_not_found')return json({error:'Sign out failed. Please try again.'},400);
   return json({ok:true});
  }
  if(action==='register'){
   if(!['auto','client'].includes(requested))return json({error:'Staff accounts must be provisioned by the administrator.'},403);
   const name=text(data.name,80),country=text(data.country,80),email=emailOf(data.email),password=data.password;
   if(name.length<2||!country||!validEmail(email)||!validPassword(password)||data.confirmPassword!==password||data.agree!==true)return json({error:'Enter valid details, match both passwords (12–128 characters), and accept the portal notice.'},400);
   const referralCode=typeof data.referralCode==='string'?data.referralCode.trim().toUpperCase():'';
   if(referralCode&&!/^AJ-[A-F0-9]{16}$/.test(referralCode))return json({error:'Enter a valid referral code or leave it blank.'},400);
   const mail=await prepareAuthMail(request,email,'signup');
   if(mail.failure)return mail.failure;
   if(referralCode){
    const {data:valid,error:refError}=await mail.service.rpc('aj_validate_referral_code',{p_code:referralCode});
    if(refError)throw new SetupError('Apply Supabase migration 0027_referral_program.sql before accepting referral registrations.');
    if(valid!==true)return json({error:'This referral code is unavailable. Use a code issued to an approved IB or leave it blank.'},400);
   }
   const {data:generated,error}=await mail.service.auth.admin.generateLink({type:'signup',email,password,options:{data:{name,country,...(referralCode?{aj_referral_code:referralCode}:{})}}});
   if(error)return json({error:'Could not register. If already registered, sign in or request a password reset.'},400);
   try{await deliverAuthMail(mail.config,mail.origin,'signup',generated,undefined,mail.service)}
   catch{return json({error:'Verification email could not be delivered. Retry registration in a minute or contact support.'},502)}
   return json({ok:true,needsConfirmation:true},201);
  }
  if(action==='forgot-password'){
   const email=emailOf(data.email);
   if(!validEmail(email))return json({error:'Enter a valid email address.'},400);
   const mail=await prepareAuthMail(request,email,'recovery');
   if(mail.failure)return mail.failure;
   // The response and timing do not depend on whether the address exists.
   after(async()=>{
    try{
     const {data:generated,error}=await mail.service.auth.admin.generateLink({type:'recovery',email});
     if(!error&&generated?.user?.email_confirmed_at)await deliverAuthMail(mail.config,mail.origin,'recovery',generated,undefined,mail.service);
     else if(error&&error.status>=500)console.error('Recovery link generation failed.');
    }catch{console.error('Recovery email delivery failed. Check Admin mail settings.')}
   });
   return json({ok:true,message:'If the address belongs to a verified account, a reset link will arrive shortly.'});
  }
  if(action==='use-email-link'){
   const {token,kind,password,confirmPassword}=data;
   if(!['signup','invite','recovery'].includes(kind)||typeof token!=='string'||!/^[a-zA-Z0-9_-]{20,512}$/.test(token))return json({error:'Invalid email link.'},400);
   const reset=kind==='recovery';
   if(reset&&(!validPassword(password)||password!==confirmPassword))return json({error:'Enter matching passwords of 12–128 characters.'},400);
   const client=reset?recoveryClient():s;
   const {data:verified,error}=await client.auth.verifyOtp({token_hash:token,type:kind});
   if(error||!verified?.session||!verified.user?.id)return json({error:'This link has expired or was already used. Request a new link.'},400);
   if(reset){
    try{
     const {error:updateError}=await client.auth.updateUser({password});
     if(updateError)return json({error:'Password change failed. Request a new link and choose a different password.'},400);
     after(async()=>{
      try{
       const c=await loadSmtp(),origin=mailOrigin();
       if(c.ready&&c.enabled&&origin)await deliverAuthMail(await deliveryConfig(c),origin,'changed',verified,undefined,supabaseInviteAdmin());
      }catch{console.error('Password change notification failed.')}
     });
    }finally{await client.auth.signOut({scope:'local'}).catch(()=>{})}
   }else if(kind==='signup')scheduleMail(verified.user.id);
   return json({ok:true});
  }
  if(action==='login'){
   const email=emailOf(data.email),password=data.password;
   if(!validEmail(email)||typeof password!=='string'||!password.length||password.length>128)return json({error:'Enter your email and password.'},400);
   const {data:logged,error}=await s.auth.signInWithPassword({email,password});
   if(error)return json({error:error.code==='email_not_confirmed'?'Please confirm your email before signing in.':error.status===429?'Too many attempts. Try again later.':'Incorrect email or password, or account unavailable.'},error.status===429?429:401);
   const profile=await getProfile(s,logged.user.id);
   if(!profile||profile.status!=='active'){await s.auth.signOut({scope:'local'});return json({error:profile?'This account is '+profile.status+'. Contact support.':'Your profile is missing; please contact the portal administrator.'},403)}
   const workspace=resolvedWorkspace(requested,profile.role);
   if(!workspace){await s.auth.signOut({scope:'local'});return wrongWorkspace()}
   await verifyWorkspaceAccess(s,workspace,profile);
   if(profile.role==='client')scheduleMail(profile.id);
   return json({ok:true});
  }
  const identity=await verifiedUser(s);
  if(!identity)return json({error:'Please sign in first.'},401);
  const profile=await getProfile(s,identity.id);
  if(!profile||profile.status!=='active')return json({error:'Active portal account required.'},403);
  if(action==='complete-invite'){
   if(profile.role!=='client'||!profile.invite_pending)return json({error:'No pending invitation.'},403);
   if(!validPassword(data.password)||data.password!==data.confirmPassword)return json({error:'Enter matching passwords of 12–128 characters.'},400);
   const {error:passwordError}=await s.auth.updateUser({password:data.password});
   if(passwordError)return json({error:'Password setup failed. Try a stronger password.'},400);
   const {error:completeError}=await s.rpc('aj_complete_invite');
   if(completeError)throw completeError;
   scheduleMail(profile.id);
   return json({ok:true});
  }
  if(profile.invite_pending)return json({error:'Finish setting your invitation password first.'},403);
  const workspace=resolvedWorkspace(requested,profile.role);
  if(!workspace)return wrongWorkspace();
  await verifyWorkspaceAccess(s,workspace,profile);
  const permissions=await getPermissions(s);
  if(workspace==='back-office'&&!permissions.length)return wrongWorkspace();
  if(workspace==='back-office'&&capabilityForAction[action]&&!permissions.includes(capabilityForAction[action]))return json({error:'This Back Office permission is not assigned.'},403);
  if(!workspaceActions[workspace].has(action))return json({error:'This action is unavailable in the selected workspace. Refresh the portal or switch to the correct workspace.',wrongActionWorkspace:true},403);
  // These operations are Admin-only, with SQL-level authorization for retry and test.
  if(workspace==='admin'&&action!=='profile'){
   const access=await getAdminAccess(s);
   const needed=action==='save-integration'?[data.category]:adminSections[action];
   if(['admin-access','portal-options'].includes(action)?!access.full:!needed?.some(k=>access.sections.includes(k)))return json({error:'Your Admin access does not include this section.'},403);
  }
  if(action==='client-trades'){
   const {data:report,error}=await s.rpc('aj_client_trades',{target:data.id,account:data.account??null,items:data.items??null});
   if(error)return json({error:error.code==='P0001'?error.message:error.code==='PGRST202'?'Install migration 0040 to enable trade history.':'Check trade dates, amounts and ticket numbers.'},400);
   return json(report);
  }
  if(action==='client-bio'){
   const {data:bio,error}=await s.rpc('aj_client_bio',{target:data.id,changes:data.changes??null});
   if(error)return json({error:error.code==='P0001'?error.message:error.code==='PGRST202'?'Install migration 0039 to enable personal information.':'Check the client information and try again.'},400);
   if(data.changes?.status&&data.changes.previous!==bio.status)scheduleMail(data.id);
   return json({bio});
  }
  if(['portal-options','method-layout','client-correction','account-rename','signal-edit'].includes(action)){
   const {error}=await s.rpc('aj_manage_operations',{op:action,p:data});
   if(error)return json({error:error.code==='P0001'?error.message:'Could not save. Check the fields and migration 0037.'},400);
   return json({ok:true});
  }
  if(action==='banner-save'||action==='banner-delete'){
   if(data.id&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id))return json({error:'Invalid banner ID.'},400);
   const table=s.from('aj_promotional_banners');
   if(action==='banner-delete'){
    if(!data.id)return json({error:'Banner ID required.'},400);
    await query(table.delete().eq('id',data.id));
   }else{
    const title=text(data.title,120),image_url=text(data.image_url,2000);
    let url;try{url=new URL(image_url)}catch{}
    if(!title||url?.protocol!=='https:'||url.username||url.password||typeof data.active!=='boolean')return json({error:'Enter a title and valid HTTPS image URL.'},400);
    const values={title,image_url,active:data.active};
    await query(data.id?table.update(values).eq('id',data.id):table.insert(values));
   }
   return json({ok:true});
  }
  if(action==='ib-apply'){
   const plan=typeof data.plan==='string'?data.plan.trim():'';
   if(Array.from(plan).length<10||Array.from(plan).length>1000)return json({error:'Describe your referral plans in 10–1000 characters.'},400);
   const {error}=await s.rpc('aj_apply_ib',{p_plan:plan});
   if(error){if(error.code==='P0001')return json({error:error.message},400);throw error;}
   return json({ok:true});
  }
  if(action==='ib-review'){
   const reason=typeof data.reason==='string'?data.reason.trim():'';
   if(typeof data.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id)||!['Approved','Rejected'].includes(data.status))return json({error:'Choose an IB application and decision.'},400);
   if(data.status==='Rejected'&&(!reason||Array.from(reason).length>500))return json({error:'Enter a rejection reason (1–500 characters).'},400);
   const {error}=await s.rpc('aj_review_ib',{p_id:data.id,p_status:data.status,p_reason:data.status==='Rejected'?reason:null});
   if(error){if(error.code==='P0001')return json({error:error.message},400);throw error;}
   return json({ok:true});
  }
  if(action==='referral-settings'){
   const reward=typeof data.reward==='string'?data.reward.trim():'';
   if(typeof data.enabled!=='boolean'||!['registration','kyc','live'].includes(data.milestone)||!/^\d{1,6}(\.\d{1,2})?$/.test(reward))return json({error:'Choose a valid milestone and USD reward.'},400);
   const [dollars,dec='']=reward.split('.'),cents=Number(dollars)*100+Number(dec.padEnd(2,'0'));
   if(cents>10000000||(data.enabled&&cents===0))return json({error:'Set a positive reward up to USD 100,000 to enable commissions.'},400);
   const {error}=await s.rpc('aj_save_referral_settings',{p_enabled:data.enabled,p_milestone:data.milestone,p_reward_cents:cents});
   if(error){if(error.code==='P0001')return json({error:error.message},400);throw error;}
   return json({ok:true});
  }
  if(action==='referral-reconcile'){
   const {data:count,error}=await s.rpc('aj_reconcile_referrals');
   if(error){if(error.code==='P0001')return json({error:error.message},400);throw error;}
   return json({ok:true,message:count+' eligible commission'+(count===1?'':'s')+' recorded.'});
  }
  if(action==='referral-review'){
   const reason=typeof data.reason==='string'?data.reason.trim():'';
   if(typeof data.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id)||!['Approved','Rejected'].includes(data.status))return json({error:'Choose a commission and decision.'},400);
   if(data.status==='Rejected'&&(!reason||Array.from(reason).length>500))return json({error:'Enter a rejection reason (1–500 characters).'},400);
   const {error}=await s.rpc('aj_review_referral_commission',{p_id:data.id,p_status:data.status,p_reason:data.status==='Rejected'?reason:null});
   if(error){if(error.code==='P0001')return json({error:error.message},400);throw error;}
   return json({ok:true});
  }
  if(action==='review-registration'){
   const {id,status,expectedStatus}=data;
   const reason=typeof data.reason==='string'?data.reason.trim():'';
   if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return json({error:'Choose a registered client.'},400);
   if(!['Approved','Rejected'].includes(status)||!['Pending','Rejected'].includes(expectedStatus)||(status==='Rejected'&&expectedStatus!=='Pending'))return json({error:'Choose a valid registration decision.'},400);
   if(status==='Rejected'&&(!reason||Array.from(reason).length>500))return json({error:'Enter a rejection reason (1–500 characters).'},400);
   const {error}=await s.rpc('aj_review_registration',{p_target:id,p_status:status,p_reason:status==='Rejected'?reason:null,p_expected_status:expectedStatus});
   if(error){if(error.code==='P0001')return json({error:error.message},400);throw error;}
   return json({ok:true});
  }
  if(action==='manual-verify'){
   const reason=typeof data.reason==='string'?data.reason.trim():'';
   if(typeof data.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id))return json({error:'Choose a registered client.'},400);
   // Fail before recording anything if the server key is missing.
   const service=supabaseInviteAdmin();
   const {data:status,error}=await s.rpc('aj_authorize_manual_verification',{p_target:data.id,p_reason:reason});
   if(error){if(error.code==='P0001')return json({error:error.message},400);if(error.code==='PGRST202')throw new SetupError('Apply Supabase migration 0029_manual_email_verification.sql.');throw error;}
   const {error:confirmError}=await service.auth.admin.updateUserById(data.id,{email_confirm:true});
   if(confirmError)return json({error:'The email could not be verified. Try again.'},502);
   if(data.emailOnly===true){scheduleMail(data.id);return json({ok:true});}
   const {error:approveError}=await s.rpc('aj_review_registration',{p_target:data.id,p_status:'Approved',p_reason:null,p_expected_status:status});
   if(approveError)return json({error:'Email verified, but registration was not approved. Refresh and use Approve.'},409);
   scheduleMail(data.id);
   return json({ok:true});
  }
  if(action==='set-registration'){
   const reason=typeof data.reason==='string'?data.reason.trim():'';
   if(typeof data.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id)||!['Approved','Rejected','Pending'].includes(data.status))return json({error:'Choose a client and a status.'},400);
   const {error}=await s.rpc('aj_set_registration_status',{p_target:data.id,p_status:data.status,p_reason:reason});
   if(error){if(error.code==='P0001')return json({error:error.message},400);if(error.code==='PGRST202')throw new SetupError('Apply Supabase migration 0031_registration_status_actions.sql.');throw error;}
   scheduleMail(data.id);
   return json({ok:true});
  }
  if(action==='verify-registration'){
   if(typeof data.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id))return json({error:'Choose a registered client.'},400);
   await query(s.rpc('aj_verify_registration',{p_target:data.id}));
   return json({ok:true});
  }
  if(action==='notifications-read'){
   const all=data.all===true;
   const id=typeof data.id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id)?data.id:null;
   if((all&&data.id!=null)||(!all&&!id))return json({error:'Choose a notification or mark all as read.'},400);
   const {error}=await s.rpc('aj_mark_notifications_read',{p_id:id,p_all:all});
   if(error){if(error.code==='P0001')return json({error:error.message},400);throw error;}
   return json({ok:true});
  }
  if(action==='admin-access'){
   const list=v=>Array.isArray(v)&&v.every(x=>typeof x==='string')?v:null;
   const {error}=await s.rpc('aj_set_admin_access',{p_target:data.id,p_sections:list(data.sections),p_permissions:list(data.permissions)});
   if(error)return json({error:error.code==='P0001'?error.message:'Could not save Admin access. Check migration 0020.'},400);
   return json({ok:true});
  }
  if(action==='smtp-save'){
   const issue=await saveSmtp(data,profile.id);
   if(issue)return json({error:issue},400);
   return json({ok:true,message:'Mail server settings saved.'});
  }
  if(action==='payment-methods'){
   const {error}=await s.rpc('aj_save_methods',{p:data.methods});
   if(error)return json({error:error.code==='P0001'?error.message:'Unable to save payment methods.'},400);
   return json({ok:true});
  }
  if(action==='payment-method-add'){
   const {error}=await s.rpc('aj_add_method',{p:{name:data.name,deposit_enabled:data.deposit_enabled,withdrawal_enabled:data.withdrawal_enabled}});
   if(error)return json({error:error.code==='P0001'?error.message:'Unable to add the payment method. Check migration 0019.'},400);
   return json({ok:true});
  }
  if(action==='template-category'){
   if(!['create','move','rename','delete'].includes(data.operation)||(['rename','delete'].includes(data.operation)&&(!data.id||!data.previous)))return json({error:'Unsupported category operation.'},400);
   const {error}=await s.rpc('aj_manage_template_category',{p:data});
   if(error)return json({error:error.code==='P0001'?error.message:'Unable to update categories. Check migration 0014.'},400);
   return json({ok:true});
  }
  if(action==='template-test'){
   let draft;
   try{draft=draftTest(data)}catch(e){return json({error:e.message},400)}
   const config=await loadSmtp();
   if(!config.ready)return json({error:'Configure the Admin mail server first.'},400);
   const {error}=await s.rpc('aj_reserve_template_test');
   if(error)return json({error:error.code==='P0001'?error.message:'Apply migration 0012 before sending draft tests.'},error.code==='P0001'?429:503);
   try{
    await sendDraftTest(await deliveryConfig(config),draft);
    return json({ok:true,message:'SMTP accepted the test email. Check your inbox and spam folder.'});
   }catch(e){return json({error:classifySmtpError(e).error},502)}
  }
  if(action==='smtp-test'){
   const config=await loadSmtp();
   if(!config.ready)return json({error:'Complete the server-side SMTP configuration first.'},400);
   const {data:recipient,error:reserveError}=await s.rpc('aj_reserve_smtp_test');
   if(reserveError)return json({error:reserveError.code==='P0001'?reserveError.message:'Could not reserve test email. Apply migration 0007.'},400);
   try{await sendTestEmail(await deliveryConfig(config),recipient);return json({ok:true,message:'SMTP accepted the test email. Check your verified Admin inbox.'});}
   catch(e){return json({error:classifySmtpError(e).error},502);}
  }
  if(action==='smtp-process'){
   const config=await loadSmtp();
   if(!config.ready||!config.enabled)return json({error:'Save a connection and enable automatic delivery in Mail server first.'},400);
   const counts=await drainMailQueue({limit:5});
   return json({ok:true,message:`Queue processed: ${counts.sent} accepted, ${counts.retry} retry scheduled, ${counts.failed} failed, ${counts.uncertain} needs review.`});
  }
  if(action==='smtp-retry'){
   if(typeof data.id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.id))return json({error:'Invalid message ID.'},400);
   const {error}=await s.rpc('aj_retry_email',{p_id:data.id});
   if(error)return json({error:error.code==='P0001'?error.message:'Could not release message. Apply migration 0007.'},400);
   scheduleMail();
   return json({ok:true,message:'Message queued for delivery when eligible.'});
  }
  if(action==='save-integration'&&data.category==='mail')return json({error:'Use the Mail server form for SMTP settings.'},400);
  if(action==='save-email-template'){
   if(typeof data.body!=='string'||data.body.length>60000)return json({error:'Use up to 60,000 characters.'},400);
   const body=cleanEmail(data.body);
   const issue=templateIssue(String(data.event_code||data.code||''),String(data.subject||''),body);
   if(issue)return json({error:issue},400);
   if(!body.replace(/<[^>]*>|&nbsp;/gi,'').trim()&&!body.includes('<img '))return json({error:'Enter an email message.'},400);
   const {error}=await s.rpc(data.create===true&&Object.hasOwn(data,'category_id')?'aj_create_categorized_template':'aj_save_template',{p:{...data,body}});
   if(error)return json({error:error.code==='P0001'?error.message:'Could not save template. Check migration 0008.'},400);
   return json({ok:true});
  }
  const payload={...data};delete payload.action;
  if(action==='profile'){
   const limits={name:80,country:80,phone:40,city:80,state_region:80,postal_code:20,address_line:160};
   for(const [key,max] of Object.entries(limits))if(Object.hasOwn(payload,key)&&(typeof payload[key]!=='string'||Array.from(payload[key].trim()).length>max))return json({error:'Check the '+key.replaceAll('_',' ')+' field.'},400);
   if(typeof payload.name!=='string'||payload.name.trim().length<2||typeof payload.country!=='string'||!payload.country.trim())return json({error:'Name and country are required.'},400);
   for(const key of Object.keys(payload))if(!Object.hasOwn(limits,key))delete payload[key];
   const {error}=await s.from('aj_profile_details').select('user_id').limit(0);
   if(error)throw new SetupError('Apply Supabase migration 0026_client_profile_details.sql.');
  }
  if(action==='request'){
   if(typeof payload.account_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.account_id))return json({error:'Select a trading account.'},400);
   // Fail closed if the new account-linked funding migration has not been applied.
   const {error}=await s.from('aj_requests').select('account_id,account_label').limit(0);
   if(error)throw new SetupError('Apply Supabase migration 0023_account_funding.sql.');
  }

  if(action==='invite-client'){
   const name=text(data.name,80),country=text(data.country,80),email=emailOf(data.email),type=data.initialAccount||'none',label=text(data.label,60)||(type==='live'?'Live USD account':'Demo USD account');
   if(name.length<2||!country||!validEmail(email)||!['none','demo','live'].includes(type))return json({error:'Enter valid client details.'},400);
   if(type!=='none'&&!permissions.includes('account_create'))return json({error:'Account creation permission is required for an initial account.'},403);
   const existing=await query(s.from('aj_profiles').select('id,invite_pending').eq('email',email).limit(1));
   if(existing.length&&!existing[0].invite_pending)return json({error:'A client already uses this email. Link accounts from their existing client record.'},409);
   const mail=await prepareAuthMail(request,email,'invite');
   if(mail.failure)return mail.failure;
   const {data:invited,error:inviteError}=await mail.service.auth.admin.generateLink({type:'invite',email,options:{data:{name,country}}});
   if(inviteError||!invited?.user?.id)return json({error:'Invitation could not be created. Check whether the client has already confirmed their email.'},400);
   try{await deliverAuthMail(mail.config,mail.origin,'invite',invited,undefined,mail.service)}
   catch{return json({error:'Client created but invitation delivery was not confirmed. Retry with the same email after one minute. No trading account was added.'},502)}
   const id=invited.user.id, warnings=[];
   const {error:auditError}=await s.rpc('aj_portal_action',{p_action:'staff-record-invite',p_payload:{id}});
   if(auditError)warnings.push('Invitation created, but recording the invitation audit failed.');
   if(existing.length&&type!=='none')warnings.push('Invitation resent. Add any required account from the existing client record.');
   if(!existing.length&&type!=='none'){
    const {error:accountError}=await s.rpc('aj_portal_action',{p_action:'staff-create-account',p_payload:{id,account_type:type,label}});
    if(accountError)warnings.push('Invitation created, but the initial account was not created. Add the account later.');
   }
   return json({ok:true,clientId:id,warning:warnings.join(' ')},201);
  }
  if(['account','request','ticket','review-live-account','request-status','staff-create-account'].includes(action)){
   if(payload.account_type!==undefined&&!['demo','live'].includes(payload.account_type))return json({error:'Invalid account type.'},400);
   // The migration is transactional; verify its presence before any new-mode writes.
   await query(s.from('aj_accounts').select('account_type,status').limit(0));
  }
  if(action==='review-live-account'||action==='review-kyc'||(action==='request'&&payload.account_type==='live'))await query(s.from('aj_kyc_documents').select('id').limit(0));
  const {error}=await s.rpc('aj_portal_action',{p_action:action,p_payload:payload});
  if(error){if(error.code==='P0001')return json({error:error.message},400);throw error;}
  if(['account','ticket','request','profile'].includes(action))scheduleMail(profile.id);
  else if(['staff-create-account','user-status'].includes(action))scheduleMail(payload.id);
  else if(['review-live-account','review-kyc','reply','request-status'].includes(action))scheduleMail();
  return json({ok:true});
 }catch(e){return fail(e)}
}
