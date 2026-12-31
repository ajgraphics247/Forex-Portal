import {localMail} from './local-smtp-test.mjs';
// Integration smoke test against a local mock of Auth/Data API, not live Supabase.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
const uid='00000000-0000-4000-8000-000000000001';
const user={id:uid,email:'test@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},user_metadata:{name:'Test Client',country:'Pakistan'},created_at:'2026-12-30T00:00:00Z',email_confirmed_at:'2026-12-30T00:00:00Z'};
const profile={id:uid,email:user.email,name:'Test Client',country:'Pakistan',role:'client',status:'active',registration_source:'self',registration_status:'Verified',email_verified:true,created:user.created_at};
const ownDetails={user_id:uid,phone:'',city:'',state_region:'',postal_code:'',address_line:'',referral_code:'AJ-0123456789ABCDEF',referred_by_code:null,updated_at:user.created_at};
let profileSave=null,signupMetadata=null,referralDecision=null,ibDecision=null;
let ibState={status:'Approved',approved:true,can_apply:false};
let referralSettings={enabled:false,milestone:'live',reward_cents:0};
const referralSummary=()=>({settings:referralSettings,total:0,pending:0,approved:0,rejected:0,rows:[],can_share:profile.role==='client'});
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:uid,exp:Math.floor(Date.now()/1000)+3600,aud:'authenticated',role:'authenticated'})+'.mock_signature';
const accounts=[],fundingRequests=[],documents=[],files=new Map();let switchMigration=true;
const noticeId='00000000-0000-4000-8000-000000000083';
let notificationRows=[{id:noticeId,event_type:'demo_deposit_approved',title:'Demo deposit approved',message:'Your virtual deposit has been approved.',read_at:null,created:'2026-12-30T00:00:00Z'}];
const allPermissions=['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review','ib_review'];
let staffPermissions=[...allPermissions],inviteCalls=0,verifiedRegistration=null,registrationDecision=null;
const allSections=['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log','referrals'];
let adminAccess={full:true,sections:allSections},adminGrant=null;
const invitedId='00000000-0000-4000-8000-000000000020';
const bucket='aj-portal-kyc-private',docId='00000000-0000-4000-8000-000000000010';
const res=(r,body,status=200)=>{r.writeHead(status,{'Content-Type':'application/json'});r.end(JSON.stringify(body))};
let smtpRow=null;
const mock=createServer(async(req,r)=>{
 try{
 const u=new URL(req.url,'http://localhost');const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.concat(chunks);const body=raw.length&&req.headers['content-type']?.includes('application/json')?JSON.parse(raw.toString()):{};
 if(u.pathname==='/auth/v1/verify'&&body.token_hash==='expired'.repeat(6))return res(r,{msg:'Expired'},403);
 if(u.pathname==='/auth/v1/token'||u.pathname==='/auth/v1/verify')return res(r,{access_token:jwt,refresh_token:'test-refresh-token',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user});
 if(u.pathname==='/auth/v1/admin/generate_link'){
  if(req.headers.apikey!=='sb_secret_mock_only')return res(r,{msg:'Forbidden'},403);
  if(body.type==='invite')inviteCalls++;
  if(body.type==='signup')signupMetadata=body.data;
  if(body.email==='unknown@example.invalid')return res(r,{msg:'Missing'},404);
  return res(r,{...user,id:body.type==='invite'?invitedId:uid,email:body.email,hashed_token:body.type+'a'.repeat(50),verification_type:body.type});
 }
 if(u.pathname==='/rest/v1/rpc/aj_portal_options')return res(r,{countries:['Pakistan','Other']});
 if(u.pathname==='/rest/v1/rpc/aj_access_template'){
  const key={email_verification:'verification_link',password_reset:'password_reset_link',client_invitation:'invitation_link',password_changed:'portal_link'}[body.p_code];
  return res(r,{name:'Test Client',subject:'Custom '+body.p_code+' {{first_name}}',body:'<a href="{{'+key+'}}">Continue</a>'});
 }
 if(u.pathname==='/rest/v1/rpc/aj_validate_referral_code')return req.headers.apikey==='sb_secret_mock_only'?res(r,body.p_code===ownDetails.referral_code):res(r,{message:'Forbidden'},403);
 if(u.pathname==='/rest/v1/rpc/aj_allow_auth_mail')return res(r,true);
 if(u.pathname==='/rest/v1/rpc/aj_claim_email')return res(r,null);
 if(u.pathname==='/auth/v1/user')return req.headers.authorization==='Bearer '+jwt?res(r,user):res(r,{msg:'No user',code:'session_not_found'},401);
 if(u.pathname==='/auth/v1/logout')return res(r,{});
 if(u.pathname.startsWith('/storage/v1/object/')){
  if(req.headers.authorization!=='Bearer '+jwt)return res(r,{message:'Not authenticated'},403);
  const path=u.pathname.replace('/storage/v1/object/','').replace(/^authenticated\//,'').replace(bucket+'/','');
  if(req.method==='POST'){files.set(path,raw);return res(r,{Key:bucket+'/'+path,Id:docId});}
  if(req.method==='GET'){if(!files.has(path))return res(r,{message:'Missing'},404);r.writeHead(200,{'Content-Type':'application/pdf'});r.end(files.get(path));return;}
  if(req.method==='DELETE'){for(const prefix of body.prefixes||[])files.delete(prefix);return res(r,[])}
 }
 if(['/rest/v1/rpc/aj_read_smtp','/rest/v1/rpc/aj_store_smtp'].includes(u.pathname)){
  if(req.headers.apikey!=='sb_secret_mock_only')return res(r,{message:'Forbidden'},403);
  if(u.pathname.endsWith('aj_read_smtp'))return res(r,smtpRow);
  smtpRow={sealed:body.p_sealed,updated:new Date().toISOString()};return res(r,null);
 }
 if(u.pathname.startsWith('/rest/v1/')){
  if(req.headers.authorization!=='Bearer '+jwt)return res(r,{code:'42501',message:'Not authenticated'},403);
  if(u.pathname==='/rest/v1/aj_promotional_banners')return res(r,[]);
  if(u.pathname==='/rest/v1/rpc/aj_manage_operations')return res(r,null);
  if(u.pathname==='/rest/v1/rpc/aj_reserve_template_test')return res(r,null);
  if(u.pathname==='/rest/v1/rpc/aj_save_template')return res(r,null);
  if(u.pathname==='/rest/v1/rpc/aj_staff_client_access')return res(r,profile.status==='active'&&['admin','back_office'].includes(profile.role));
  if(u.pathname==='/rest/v1/rpc/aj_my_ib')return res(r,ibState);
  if(u.pathname==='/rest/v1/rpc/aj_ib_queue')return res(r,[]);
  if(u.pathname==='/rest/v1/rpc/aj_apply_ib'){ibState={status:'Pending',approved:false,can_apply:false};return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_review_ib'){ibDecision=body;return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_my_referrals'||u.pathname==='/rest/v1/rpc/aj_admin_referrals')return res(r,referralSummary());
  if(u.pathname==='/rest/v1/rpc/aj_save_referral_settings'){referralSettings={enabled:body.p_enabled,milestone:body.p_milestone,reward_cents:body.p_reward_cents};return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_review_referral_commission'){referralDecision=body;return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_reconcile_referrals')return res(r,1);
  if(u.pathname==='/rest/v1/rpc/aj_my_admin_sections')return res(r,adminAccess);
  if(u.pathname==='/rest/v1/aj_admin_limits')return res(r,[]);
  if(u.pathname==='/rest/v1/rpc/aj_set_admin_access'){adminGrant=body;return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_my_client_updates')return res(r,{legacyFundingBalance:5000000,demoBalance:5000000+accounts.filter(a=>a.user_id===uid&&a.account_type==='demo').reduce((sum,a)=>sum+a.balance,0),unreadCount:notificationRows.filter(n=>!n.read_at).length,notifications:notificationRows});
  if(u.pathname==='/rest/v1/rpc/aj_mark_notifications_read'){notificationRows=notificationRows.map(n=>body.p_all||n.id===body.p_id?{...n,read_at:new Date().toISOString()}:n);return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_my_permissions')return res(r,profile.role==='admin'?allPermissions:profile.role==='back_office'?staffPermissions:[]);
  if(u.pathname==='/rest/v1/rpc/aj_client_kyc_statuses')return res(r,[{user_id:uid,status:'Pending'}]);
  if(u.pathname==='/rest/v1/rpc/aj_review_registration'){registrationDecision=body;return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_verify_registration'){verifiedRegistration=body.p_target;return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_complete_invite'){profile.invite_pending=false;return res(r,null);}
  if(u.pathname==='/rest/v1/aj_staff_permissions')return res(r,[]);
  if(u.pathname==='/rest/v1/aj_payment_methods')return res(r,[]);
  if(u.pathname==='/rest/v1/aj_integrations')return res(r,[{category:'mail',provider:'',settings:{}}]);
  if(u.pathname==='/rest/v1/aj_template_categories')return res(r,[{id:uid,name:'Account'}]);
  if(u.pathname==='/rest/v1/rpc/aj_manage_template_category')return res(r,null);
  if(u.pathname==='/rest/v1/aj_email_templates')return res(r,[{code:'welcome',title:'Welcome',subject:'Welcome',body:'Hello',enabled:true}]);
  if(u.pathname==='/rest/v1/aj_email_outbox')return res(r,[]);
  if(u.pathname==='/rest/v1/rpc/aj_back_office_access')return switchMigration?res(r,profile.status==='active'&&['admin','back_office'].includes(profile.role)):res(r,{code:'PGRST202',message:'Missing function'},404);
  if(u.pathname==='/rest/v1/rpc/aj_kyc_begin_upload'){
   const path=uid+'/'+docId+'.pdf';documents.push({id:docId,user_id:uid,kind:body.p_kind,mime_type:body.p_mime_type,size_bytes:body.p_size,storage_path:path,status:'Uploading',reason:'',created:user.created_at});
   return res(r,{id:docId,path});
  }
  if(u.pathname==='/rest/v1/rpc/aj_kyc_finalize'){documents.find(d=>d.id===body.p_id).status='Pending';return res(r,null);}
  if(u.pathname==='/rest/v1/rpc/aj_kyc_cancel'){const i=documents.findIndex(d=>d.id===body.p_id);if(i>=0)documents.splice(i,1);return res(r,null);}
  if(u.pathname==='/rest/v1/aj_kyc_documents'){
   if(u.searchParams.get('limit')==='0')return res(r,[]);
   let ds=documents.filter(d=>!u.searchParams.get('id')||u.searchParams.get('id')==='eq.'+d.id);
   if(u.searchParams.get('status')==='neq.Uploading')ds=ds.filter(d=>d.status!=='Uploading');
   if(u.searchParams.get('status')==='eq.Uploading')ds=ds.filter(d=>d.status==='Uploading');
   const cols=(u.searchParams.get('select')||'').split(',');
   return res(r,ds.map(d=>Object.fromEntries(Object.entries(d).filter(([k])=>cols.includes(k)||cols.includes('*')))));
  }
  if(u.pathname==='/rest/v1/aj_profiles')return res(r,u.searchParams.get('email')&&u.searchParams.get('email')!=='eq.'+profile.email?[]:[profile]);
  if(u.pathname==='/rest/v1/aj_profile_details')return res(r,u.searchParams.get('limit')==='0'?[]:[ownDetails]);
  if(u.pathname==='/rest/v1/aj_accounts')return res(r,accounts);
  if(u.pathname==='/rest/v1/aj_requests')return res(r,u.searchParams.get('limit')==='0'?[]:fundingRequests);
  if(['/rest/v1/aj_tickets','/rest/v1/aj_signals','/rest/v1/aj_audit_log'].includes(u.pathname))return res(r,[]);
  if(u.pathname==='/rest/v1/rpc/aj_portal_action'){
   if(body.p_action==='profile'){profileSave=body.p_payload;for(const key of ['name','country'])if(Object.hasOwn(profileSave,key))profile[key]=profileSave[key];for(const key of ['phone','city','state_region','postal_code','address_line','referred_by_code'])if(Object.hasOwn(profileSave,key))ownDetails[key]=profileSave[key];return res(r,null);}
   if(body.p_action==='request'){
    const v=body.p_payload,a=accounts.find(a=>a.id===v.account_id&&a.user_id===uid&&a.account_type===v.account_type);
    if(!a)return res(r,{code:'P0001',message:'Select an eligible trading account in your current account mode.'},400);
    fundingRequests.push({id:crypto.randomUUID(),user_id:uid,kind:v.kind,amount:Number(v.amount)*100,account_type:v.account_type,account_id:a.id,account_label:a.label,method_code:v.method_code,status:'Pending',created:user.created_at});return res(r,null);
   }
if(body.p_action==='review-kyc'){const d=documents.find(x=>x.id===body.p_payload.id);if(d){d.status=body.p_payload.status;d.reason=body.p_payload.reason||''}}if(['account','staff-create-account'].includes(body.p_action))accounts.push({id:crypto.randomUUID(),user_id:body.p_action==='staff-create-account'?body.p_payload.id:uid,label:body.p_payload.label,account_type:body.p_payload.account_type||'demo',status:body.p_payload.account_type==='live'?'Pending':'Ready',balance:body.p_payload.account_type==='live'?0:1000000,currency:'USD',created:user.created_at});return res(r,null);}
 }
 res(r,{msg:'Unhandled mock endpoint'},404);
 }catch(e){res(r,{msg:e.message},500)}
});
mock.listen(0,'127.0.0.1');await once(mock,'listening');
const mockUrl='http://127.0.0.1:'+mock.address().port;
const reserv=createServer();reserv.listen(0,'127.0.0.1');await once(reserv,'listening');const port=reserv.address().port;await new Promise(r=>reserv.close(r));
const base='http://127.0.0.1:'+port;
const local=await localMail();
const next=spawn(process.execPath,['--require',local.preload,'node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{env:{...process.env,NEXT_TELEMETRY_DISABLED:'1',NEXT_PUBLIC_SUPABASE_URL:mockUrl,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_mock_only',SUPABASE_SECRET_KEY:'sb_secret_mock_only',AJ_PORTAL_ORIGIN:base,...local.env,CRON_SECRET:'synthetic-cron-route-secret'},stdio:['ignore','pipe','pipe']});
let log='';next.stdout.on('data',b=>log+=b);next.stderr.on('data',b=>log+=b);
let cookies=new Map();
function capture(response){for(const c of response.headers.getSetCookie()){const pair=c.split(';')[0];const i=pair.indexOf('=');const k=pair.slice(0,i),v=pair.slice(i+1);if(v)cookies.set(k,v);else cookies.delete(k);}}
async function call(method,body,workspace='client'){const r=await fetch(base+'/api/portal'+(workspace==='auto'?'':'?workspace='+workspace),{method,headers:{Origin:base,'Content-Type':'application/json',Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')},body:body?JSON.stringify(body):undefined});capture(r);return {status:r.status,data:await r.json(),headers:r.headers}}
const authHeaders=()=>({Origin:base,Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')});
const upload=(content='%PDF-1.4\nFake test only',type='application/pdf',consent='true')=>{const form=new FormData();form.append('kind','identity');form.append('consent',consent);form.append('file',new Blob([content],{type}),'test.pdf');return fetch(base+'/api/kyc',{method:'POST',headers:authHeaders(),body:form});};
try{
 let ready=false;
 for(let i=0;i<30;i++){try{await fetch(base+'/');ready=true;break}catch{await sleep(500)}}
 if(!ready)throw Error('Next server did not start: '+log);
 assert.equal((await fetch(base+'/')).status,200);
 assert.equal((await fetch(base+'/api/mail-worker')).status,401);
 assert.equal((await fetch(base+'/api/mail-worker',{headers:{Authorization:'Bearer wrong-secret'}})).status,401);
 const worker=await fetch(base+'/api/mail-worker',{headers:{Authorization:'Bearer synthetic-cron-route-secret'}});assert.equal(worker.status,200);assert.equal((await worker.json()).claimed,0);
 for(const route of ['/back-office','/admin']){
  const redirect=await fetch(base+route,{redirect:'manual'});assert.ok([307,308].includes(redirect.status));assert.equal(new URL(redirect.headers.get('location'),base).pathname,'/');
 }
 for(const workspace of ['back-office','admin']){
  assert.equal((await call('GET',undefined,workspace)).data.profile,null);
  assert.equal((await call('POST',{action:'register'},workspace)).status,403);
 }
 assert.equal((await upload()).status,401);
 assert.equal((await fetch(base+'/api/kyc?document='+docId)).status,401);
 const anon=await call('GET',undefined,'auto');assert.equal(anon.status,200);assert.equal(anon.data.profile,null);
 const blocked=await call('POST',{action:'account',label:'No'});assert.equal(blocked.status,401);
 const invalidReferral=await call('POST',{action:'register',name:'Test Client',email:user.email,password:'Fake-test-1234!',confirmPassword:'Fake-test-1234!',country:'Pakistan',agree:true,referralCode:'AJ-FFFFFFFFFFFFFFFF'},'auto');assert.equal(invalidReferral.status,400);
 const registration=await call('POST',{action:'register',name:'Test Client',email:user.email,password:'Fake-test-1234!',confirmPassword:'Fake-test-1234!',country:'Pakistan',agree:true,referralCode:ownDetails.referral_code},'auto');
 assert.equal(registration.status,201,JSON.stringify(registration.data));assert.equal(registration.data.needsConfirmation,true);assert.equal(signupMetadata.aj_referral_code,ownDetails.referral_code);
 assert.equal(local.messages.length,1);assert.match(local.messages[0],/Custom email_verification Test/i);
 const forgot=await call('POST',{action:'forgot-password',email:user.email});
 const unknown=await call('POST',{action:'forgot-password',email:'unknown@example.invalid'});
 assert.equal(forgot.status,200);assert.deepEqual(unknown.data,forgot.data);
 for(let i=0;i<60&&local.messages.length<2;i++)await sleep(100);
 assert.equal(local.messages.length,2);assert.match(local.messages[1],/Custom password_reset Test/i);
 const reset={action:'use-email-link',kind:'recovery',token:'recovery'+'a'.repeat(50),password:'Password-12345',confirmPassword:'Password-12345'};
 assert.equal((await call('POST',{...reset,confirmPassword:'wrong'})).status,400);
 assert.equal((await call('POST',{...reset,token:'expired'.repeat(6)})).status,400);
 const changed=await call('POST',reset);assert.equal(changed.status,200,JSON.stringify(changed.data));assert.equal(cookies.size,0);
 assert.equal((await call('POST',{action:'use-email-link',kind:'signup',token:'signup'+'a'.repeat(50)})).status,200);
 for(let i=0;i<50&&local.messages.length<3;i++)await sleep(100);
 assert.match(local.messages[2],/Custom password_changed Test/i);
 const confirmation=await fetch(base+'/auth/confirm?token_hash=mock-token&type=email',{redirect:'manual',headers:{Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')}});
 capture(confirmation);assert.equal(confirmation.status,307);assert.ok(confirmation.headers.get('location').endsWith('?auth=confirmed'));
 assert.equal((await call('GET')).data.profile.id,uid);
 assert.equal((await call('POST',{action:'logout'})).status,200);
 const login=await call('POST',{action:'login',email:user.email,password:'Fake-test-1234!'},'auto');
 assert.equal(login.status,200,JSON.stringify(login.data));assert.ok(login.headers.getSetCookie().some(c=>c.toLowerCase().includes('httponly')),'Session must use HttpOnly cookies');
 const signed=await call('GET',undefined,'auto');assert.equal(signed.status,200,JSON.stringify(signed.data));assert.equal(signed.data.profile.role,'client');assert.equal(signed.data.admin,undefined);
 assert.equal(signed.data.profile.details.referral_code,ownDetails.referral_code);
 assert.equal(signed.data.referralLink,base+'/?ref='+ownDetails.referral_code);assert.equal(signed.data.referrals.total,0);
 ibState={status:'Not applied',approved:false,can_apply:true};const simpleClient=(await call('GET',undefined,'client')).data;
 assert.equal(simpleClient.profile.details.referral_code,null);assert.equal(simpleClient.referralLink,null);
 assert.equal((await call('POST',{action:'ib-apply',plan:'Short'},'client')).status,400);
 assert.equal((await call('POST',{action:'ib-apply',plan:'Testing an IB application with a valid plan.'},'client')).status,200);
 assert.equal((await call('GET',undefined,'client')).data.ib.status,'Pending');
 assert.equal((await call('POST',{action:'ib-review',id:noticeId,status:'Approved'},'client')).status,403);
 ibState={status:'Approved',approved:true,can_apply:false};
 assert.equal((await call('POST',{action:'referral-settings',enabled:true,milestone:'kyc',reward:'15.50'},'client')).status,403);
 const profileEdit={action:'profile',name:'Test Client',country:'Pakistan',phone:'+92 300 1234567',city:'Islamabad',state_region:'Capital',postal_code:'44000',address_line:'Fictional Test Street',role:'admin',status:'suspended',registration_status:'Verified',referral_code:'FORGED'};
 assert.equal((await call('POST',{...profileEdit,postal_code:44000},'client')).status,400);
 assert.equal((await call('POST',profileEdit,'client')).status,200);
 assert.equal(profileSave.city,'Islamabad');assert.equal(profileSave.postal_code,'44000');assert.equal(profileSave.role,undefined);assert.equal(profileSave.status,undefined);assert.equal(profileSave.referral_code,undefined);
 const savedProfile=(await call('GET',undefined,'client')).data.profile;assert.equal(savedProfile.details.city,'Islamabad');assert.equal(savedProfile.details.phone,'+92 300 1234567');assert.equal(savedProfile.role,'client');assert.equal(savedProfile.details.referral_code,ownDetails.referral_code);
 assert.equal(signed.data.notifications[0].id,noticeId);assert.equal(signed.data.unreadCount,1);assert.equal(signed.data.demoBalance,5000000);
 assert.equal((await call('POST',{action:'notifications-read',id:'invalid'},'auto')).status,400);
 assert.equal((await call('POST',{action:'notifications-read',id:noticeId},'auto')).status,200);
 assert.equal((await call('GET',undefined,'auto')).data.unreadCount,0);

 profile.registration_status='Pending';
 assert.equal((await upload()).status,403);
 assert.equal((await call('GET',undefined,'auto')).data.profile.registration_status,'Pending');
 assert.equal((await call('POST',{action:'verify-registration',id:uid},'auto')).status,403);
 profile.registration_status='Rejected';profile.registration_rejection_reason='Please correct your name.';
 assert.equal((await upload()).status,403);
 assert.equal((await call('GET',undefined,'auto')).data.profile.registration_rejection_reason,'Please correct your name.');
 assert.equal((await call('POST',{action:'review-registration',id:uid,status:'Rejected',expectedStatus:'Pending',reason:'Invalid'},'auto')).status,403);
 profile.registration_status='Verified';profile.registration_rejection_reason=null;
 assert.equal((await upload('not a pdf')).status,415);
 assert.equal((await upload('%PDF-1.4','application/pdf','false')).status,400);
 const submitted=await upload();assert.equal(submitted.status,201,await submitted.text());
 const kyc=(await call('GET',undefined,'auto')).data.kycDocuments;assert.equal(kyc.length,1);assert.equal(kyc[0].status,'Pending');assert.equal(kyc[0].storage_path,undefined);
 const fetched=await fetch(base+'/api/kyc?document='+docId,{headers:authHeaders()});assert.equal(fetched.status,200);assert.ok(fetched.headers.get('content-disposition').startsWith('attachment;'));assert.ok(fetched.headers.get('cache-control').includes('no-store'));assert.ok((await fetched.text()).startsWith('%PDF-'));
 assert.equal((await call('POST',{action:'review-kyc',id:docId,status:'Approved'},'auto')).status,403);
 const created=await call('POST',{action:'account',label:'Practice'});assert.equal(created.status,200,JSON.stringify(created.data));
 const detail=await call('GET');assert.equal(detail.data.accounts[0].balance,1000000);assert.equal(detail.data.demoBalance,6000000);
 assert.equal(detail.data.legacyFundingBalance,5000000);
 const funding={action:'request',kind:'Deposit',account_type:'demo',method_code:'bank',amount:'100'};
 assert.equal((await call('POST',funding)).status,400);
 assert.equal((await call('POST',{...funding,account_id:'00000000-0000-4000-8000-000000000099'})).status,400);
 assert.equal((await call('POST',{...funding,account_id:detail.data.accounts[0].id})).status,200);
 const submittedFunding=(await call('GET')).data.requests[0];
 assert.equal(submittedFunding.account_id,detail.data.accounts[0].id);assert.equal(submittedFunding.account_label,'Practice');assert.equal(submittedFunding.status,'Pending');

 const createdLive=await call('POST',{action:'account',label:'Live application',account_type:'live'});assert.equal(createdLive.status,200);
 const both=await call('GET');assert.equal(both.data.accounts.length,2);assert.equal(both.data.accounts.find(a=>a.account_type==='live').balance,0);
 assert.equal((await call('POST',{action:'review-live-account',status:'Reviewed'})).status,403);
 // A user whose role changed while the client UI was open must still submit to their own Client Portal.
 profile.role='back_office';
 assert.equal((await call('POST',{action:'account',label:'Legacy ambiguous auto request',account_type:'live'},'auto')).status,403);
 assert.equal((await call('POST',{action:'account',label:'Client workspace after promotion',account_type:'live'},'client')).status,200);
 const promoted=await call('GET',undefined,'client');assert.equal(promoted.data.workspace,'client');assert.equal(promoted.data.profile.role,'back_office');assert.ok(promoted.data.accounts.some(a=>a.label==='Client workspace after promotion'));
 profile.role='client';
 const adminDenied=await call('POST',{action:'signal',symbol:'EUR/USD',direction:'Watch',note:'Demo'});assert.equal(adminDenied.status,403);
 assert.equal(signed.data.backOffice,undefined);
 assert.equal((await call('POST',{action:'user-role',role:'admin',workspace:'admin'},'auto')).status,403);
 assert.equal((await call('POST',{action:'review-live-account',status:'Reviewed'},'auto')).status,403);
 for(const workspace of ['back-office','admin']){
  const denied=await call('GET',undefined,workspace);assert.equal(denied.status,403);assert.equal(denied.data.wrongWorkspace,true);assert.equal(denied.data.profile,undefined);
  assert.equal((await call('POST',{action:'user-role'},workspace)).status,403);
 }
 await call('POST',{action:'logout'},'auto');
 profile.role='back_office';
 const staffLogin=await call('POST',{action:'login',email:user.email,password:'Fake-test-1234!'},'auto');assert.equal(staffLogin.status,200);
 const staffAuto=await call('GET',undefined,'auto');assert.equal(staffAuto.data.profile.role,'back_office');assert.ok(staffAuto.data.backOffice);assert.equal(staffAuto.data.admin,undefined);assert.equal(staffAuto.data.notifications,undefined);assert.equal((await call('POST',{action:'notifications-read',all:true},'auto')).status,403);assert.equal(staffAuto.data.backOffice.kycDocuments.length,1);assert.equal((await call('GET',undefined,'client')).data.workspace,'client');assert.equal((await call('POST',{action:'review-kyc',id:docId,status:'Approved'},'auto')).status,200);
 assert.equal((await call('POST',{action:'user-role',role:'admin'},'auto')).status,403);
 assert.equal((await call('POST',{action:'review-live-account'},'auto')).status,200);
 assert.equal((await call('GET')).data.workspace,'client');
 const staff=await call('GET',undefined,'back-office');assert.equal(staff.status,200,JSON.stringify(staff.data));assert.ok(staff.data.backOffice);assert.equal(staff.data.admin,undefined);
 assert.equal((await call('GET',undefined,'admin')).status,403);
 assert.equal((await call('POST',{action:'user-role'},'back-office')).status,403);
 assert.equal((await call('POST',{action:'signal'},'back-office')).status,200);
 assert.equal((await call('POST',{action:'review-live-account',status:'Reviewed'},'back-office')).status,200);
 staffPermissions=['registration_review'];
 const registrations=await call('GET',undefined,'auto');assert.equal(registrations.status,200);assert.equal(registrations.data.backOffice.kycDocuments.length,0);
 assert.equal((await call('POST',{action:'verify-registration',id:'invalid'},'auto')).status,400);
 assert.equal((await call('POST',{action:'verify-registration',id:invitedId},'auto')).status,200);assert.equal(verifiedRegistration,invitedId);
 const rejection={action:'review-registration',id:invitedId,status:'Rejected',expectedStatus:'Pending',reason:' Please correct your name. '};
 assert.equal((await call('POST',{...rejection,reason:'   '},'auto')).status,400);
 assert.equal((await call('POST',{...rejection,reason:'x'.repeat(501)},'auto')).status,400);
 assert.equal((await call('POST',{...rejection,expectedStatus:'Rejected'},'auto')).status,400);
 assert.equal((await call('POST',rejection,'auto')).status,200);
 assert.deepEqual(registrationDecision,{p_target:invitedId,p_status:'Rejected',p_reason:'Please correct your name.',p_expected_status:'Pending'});
 assert.equal((await call('POST',{...rejection,status:'Approved',expectedStatus:'Rejected'},'auto')).status,200);
 assert.deepEqual(registrationDecision,{p_target:invitedId,p_status:'Approved',p_reason:null,p_expected_status:'Rejected'});
 staffPermissions=['client_view'];
 assert.equal((await call('POST',{action:'client-correction'},'auto')).status,200);
 assert.equal((await call('POST',{action:'account-rename'},'auto')).status,200);
 assert.equal((await call('POST',{action:'signal-edit'},'auto')).status,403);
 assert.equal((await call('POST',{action:'portal-options'},'auto')).status,403);
 assert.equal((await call('POST',rejection,'auto')).status,403);
 assert.equal((await call('POST',{action:'verify-registration',id:invitedId},'auto')).status,403);
 const preview=await call('GET',undefined,'auto');assert.equal(preview.status,200);assert.deepEqual(preview.data.permissions,['client_view']);assert.ok(preview.data.backOffice.accounts.length);assert.equal(preview.data.backOffice.kycDocuments.length,0);assert.equal((await fetch(base+'/api/kyc?document='+docId+'&workspace=back-office',{headers:authHeaders()})).status,403);
 assert.equal((await fetch(base+'/api/kyc?document='+docId,{headers:authHeaders()})).status,200);
 assert.equal((await call('POST',{action:'review-kyc',id:docId,status:'Approved'},'auto')).status,403);
 assert.equal((await call('POST',{action:'invite-client',name:'Invited Client',email:'invited@example.invalid',country:'Pakistan'},'auto')).status,403);
 staffPermissions=['client_create'];
 const noAccount=await call('POST',{action:'invite-client',name:'Invited Client',email:'invited@example.invalid',country:'Pakistan',initialAccount:'live'},'auto');assert.equal(noAccount.status,403);assert.equal(inviteCalls,0);
 staffPermissions=['client_create','account_create'];
 assert.equal((await call('POST',{action:'invite-client',name:'Existing Client',email:user.email,country:'Pakistan'},'auto')).status,409);assert.equal(inviteCalls,0);
 const invitation=await call('POST',{action:'invite-client',name:'Invited Client',email:'invited@example.invalid',country:'Pakistan',initialAccount:'live'},'auto');assert.equal(invitation.status,201,JSON.stringify(invitation.data));assert.equal(invitation.data.clientId,invitedId);assert.equal(inviteCalls,1);assert.match(local.messages.at(-1),/Custom client_invitation Test/i);assert.ok(accounts.some(a=>a.user_id===invitedId&&a.account_type==='live'&&a.status==='Pending'));
 assert.equal((await call('POST',{action:'template-category',operation:'create',name:'Test'},'auto')).status,403);
 assert.equal((await call('POST',{action:'template-test'},'auto')).status,403);
 assert.equal((await call('POST',{action:'smtp-save'},'auto')).status,403);
 assert.equal((await call('POST',{action:'save-integration',category:'mail'},'auto')).status,403);assert.equal((await call('POST',{action:'smtp-test'},'auto')).status,403);assert.equal((await call('POST',{action:'smtp-process'},'auto')).status,403);assert.equal((await call('POST',{action:'smtp-retry',id:'00000000-0000-4000-8000-000000000099'},'auto')).status,403);
 staffPermissions=[...allPermissions];
 await call('POST',{action:'logout'},'auto');
 profile.role='admin';
 const ownerLogin=await call('POST',{action:'login',email:user.email,password:'Fake-test-1234!'},'auto');assert.equal(ownerLogin.status,200);
 const ownerAuto=await call('GET',undefined,'auto');assert.equal(ownerAuto.data.profile.role,'admin');assert.equal(ownerAuto.data.workspace,'admin');assert.ok(ownerAuto.data.admin);assert.equal(ownerAuto.data.backOffice,undefined);assert.equal(ownerAuto.data.notifications,undefined);assert.equal((await call('POST',{action:'notifications-read',all:true},'auto')).status,403);assert.equal(ownerAuto.data.accounts,undefined);assert.equal(ownerAuto.data.kycDocuments,undefined);assert.equal(ownerAuto.data.admin.templates.length,1);assert.equal(ownerAuto.data.admin.integrations.length,1);assert.equal((await call('POST',{action:'save-email-template',code:'welcome',body:'<p>Hello</p>'},'auto')).status,200);assert.equal((await call('POST',{action:'save-integration',category:'platform'},'auto')).status,200);assert.equal((await call('POST',{action:'save-integration',category:'mail'},'auto')).status,403);assert.equal(ownerAuto.data.admin.smtp.ready,true);assert.equal(ownerAuto.data.admin.smtp.password,undefined);assert.equal((await call('POST',{action:'smtp-process'},'auto')).status,200);assert.equal((await fetch(base+'/api/kyc?document='+docId,{headers:authHeaders()})).status,200);
 assert.equal(ownerAuto.data.admin.categories[0].name,'Account');
 assert.equal(ownerAuto.data.admin.referrals.settings.enabled,false);
 assert.equal((await call('POST',{action:'ib-review',id:noticeId,status:'Approved'},'back-office')).status,200);
 assert.deepEqual(ibDecision,{p_id:noticeId,p_status:'Approved',p_reason:null});
 assert.equal((await call('POST',{action:'ib-review',id:noticeId,status:'Rejected'},'back-office')).status,400);
 assert.ok(Array.isArray((await call('GET',undefined,'back-office')).data.backOffice.ibRequests));
 for(const milestone of ['registration','kyc','live']){
   const set=await call('POST',{action:'referral-settings',enabled:true,milestone,reward:'15.25'},'admin');assert.equal(set.status,200,JSON.stringify(set.data));assert.deepEqual(referralSettings,{enabled:true,milestone,reward_cents:1525});
 }
 for(const reward of ['0','-1','2.555','100000.01'])assert.equal((await call('POST',{action:'referral-settings',enabled:true,milestone:'kyc',reward},'admin')).status,400);
 assert.equal((await call('POST',{action:'referral-review',id:noticeId,status:'Rejected'},'admin')).status,400);
 assert.equal((await call('POST',{action:'referral-review',id:noticeId,status:'Rejected',reason:'Not eligible'},'admin')).status,200);assert.deepEqual(referralDecision,{p_id:noticeId,p_status:'Rejected',p_reason:'Not eligible'});
 assert.equal((await call('POST',{action:'referral-reconcile'},'admin')).status,200);
 const grant={action:'admin-access',id:invitedId,sections:['email_templates'],permissions:['kyc_review']};
 assert.equal((await call('POST',grant,'auto')).status,200);
 assert.deepEqual(adminGrant,{p_target:invitedId,p_sections:['email_templates'],p_permissions:['kyc_review']});
 adminAccess={full:false,sections:['email_templates']};
 assert.equal((await call('POST',{action:'portal-options'},'auto')).status,403);
 assert.equal((await call('GET',undefined,'auto')).data.admin.access.full,false);
 assert.equal((await call('GET',undefined,'auto')).data.admin.referrals,null);
 assert.equal((await call('POST',{action:'referral-settings',enabled:true,milestone:'kyc',reward:'10.00'},'admin')).status,403);
 assert.equal((await call('POST',grant,'auto')).status,403);
 assert.equal((await call('POST',{action:'save-integration',category:'platform'},'auto')).status,403);
 adminAccess={full:true,sections:allSections};

 assert.equal((await call('POST',{action:'template-category',operation:'create',name:'Test'},'auto')).status,200);
 for(const operation of ['rename','delete'])assert.equal((await call('POST',{action:'template-category',operation},'auto')).status,400);
 const draft={action:'template-test',event_code:'withdrawal_received',recipient:'check@example.com',subject:'Draft {{first_name}}',body:'<b>Test {{request_amount}}</b>'};
 assert.equal((await call('POST',{...draft,recipient:'a@example.com,b@example.com'},'auto')).status,400);
 assert.equal((await call('POST',{...draft,body:'{{invalid}}'},'auto')).status,400);
 const testSent=await call('POST',draft,'auto');
 assert.equal(testSent.status,200,JSON.stringify(testSent.data));
 const received=local.messages.at(-1);
 assert.match(received,/To: check@example.com/i);assert.match(received,/Subject: .TEST. Draft Aamir/i);assert.match(received,/USD 250.00/);
 assert.deepEqual((await call('GET',undefined,'auto')).data.admin.templates,ownerAuto.data.admin.templates);
 const setup={action:'smtp-save',host:'smtp.example.com',fromEmail:'mail@example.com',fromName:'Example',user:'example-login',password:'test-private-pass',port:587,enabled:false};
 assert.equal((await call('POST',setup,'back-office')).status,403);
 assert.equal((await call('POST',setup,'auto')).status,200);
 assert.ok(smtpRow.sealed&&!smtpRow.sealed.includes(setup.password));
 const savedSmtp=(await call('GET',undefined,'auto')).data.admin.smtp;
 assert.equal(savedSmtp.ready,true);assert.equal(savedSmtp.hasLogin,true);
 assert.equal(savedSmtp.user,undefined);assert.equal(savedSmtp.password,undefined);
 const keep={...setup,version:savedSmtp.version,user:'',password:''};
 assert.equal((await call('POST',{...keep,host:'smtp.other.com'},'auto')).status,400);
 assert.equal((await call('POST',{...keep,fromName:'Example Two'},'auto')).status,200);
 assert.equal((await call('GET',undefined,'auto')).data.admin.smtp.fromName,'Example Two');

 assert.equal((await call('POST',{action:'review-live-account'},'auto')).status,403);
 assert.equal((await call('POST',{action:'user-role'},'auto')).status,200);
 assert.equal((await call('GET')).data.workspace,'client');
 switchMigration=false;
 const missing=await call('GET',undefined,'back-office');assert.equal(missing.status,503);assert.equal(missing.data.setupRequired,true);assert.ok(missing.data.error.includes('0004'));
 switchMigration=true;
 const switched=await call('GET',undefined,'back-office');assert.equal(switched.status,200,JSON.stringify(switched.data));assert.equal(switched.data.profile.id,uid);assert.equal(switched.data.profile.role,'admin');assert.equal(switched.data.workspace,'back-office');assert.ok(switched.data.backOffice);assert.equal((await fetch(base+'/api/kyc?document='+docId+'&workspace=back-office',{headers:authHeaders()})).status,200);assert.equal(switched.data.admin,undefined);
 assert.equal((await call('POST',{action:'review-live-account'},'back-office')).status,200);
 assert.equal((await call('POST',{action:'user-role'},'back-office')).status,403);
 const admin=await call('GET',undefined,'admin');assert.equal(admin.status,200,JSON.stringify(admin.data));assert.equal(admin.data.workspace,'admin');assert.equal(admin.data.profile.id,uid);assert.ok(admin.data.admin);assert.equal(admin.data.backOffice,undefined);assert.equal(admin.data.accounts,undefined);
 assert.equal((await call('POST',{action:'signal'},'admin')).status,403);
 assert.equal((await call('POST',{action:'review-live-account'},'admin')).status,403);
 assert.equal((await call('POST',{action:'user-role'},'admin')).status,200);
 const wrongLogin=await call('POST',{action:'login',email:user.email,password:'Fake-test-1234!'},'client');
 assert.equal(wrongLogin.status,200);
 const adminLogin=await call('POST',{action:'login',email:user.email,password:'Fake-test-1234!'},'admin');
 assert.equal(adminLogin.status,200,JSON.stringify(adminLogin.data));
 const logout=await call('POST',{action:'logout'},'auto');assert.equal(logout.status,200,JSON.stringify(logout.data));assert.equal((await call('GET',undefined,'auto')).data.profile,null);
 profile.role='client';profile.invite_pending=true;
 const inviteConfirm=await fetch(base+'/auth/confirm?token_hash=mock-invite&type=invite',{redirect:'manual',headers:authHeaders()});capture(inviteConfirm);assert.equal(inviteConfirm.status,307);
 const pendingInvite=await call('GET',undefined,'auto');assert.equal(pendingInvite.data.invitePending,true);assert.equal(pendingInvite.data.accounts,undefined);
 assert.equal((await call('POST',{action:'account',label:'No'},'auto')).status,403);
 const done=await call('POST',{action:'complete-invite',password:'Fake-test-1234!',confirmPassword:'Fake-test-1234!'},'auto');assert.equal(done.status,200,JSON.stringify(done.data));assert.equal((await call('GET',undefined,'auto')).data.invitePending,undefined);
 assert.equal((await call('POST',{action:'logout'},'auto')).status,200);
 console.log('PASS: Next.js HTTP routes, confirmation-required signup, token confirmation, Supabase SDK cookie sign-in, client read/RPC, same-URL role-aware sign-in, legacy redirects, role isolation, Admin in-session Back Office switching, missing migration denial, private KYC access, granular staff permissions, staff Auth invitations and linked accounts, Admin settings, invite password setup and logout (mock service).');
}catch(e){console.error(log);throw e;}finally{local.close();next.kill();await new Promise(r=>mock.close(r));}
