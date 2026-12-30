// Integration smoke test against a local mock of Auth/Data API, not live Supabase.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
const uid='00000000-0000-4000-8000-000000000001';
const user={id:uid,email:'test@example.invalid',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},user_metadata:{name:'Test Client',country:'Pakistan'},created_at:'2026-12-30T00:00:00Z',email_confirmed_at:'2026-12-30T00:00:00Z'};
const profile={id:uid,email:user.email,name:'Test Client',country:'Pakistan',role:'client',status:'active',created:user.created_at};
const b64=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const jwt=b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub:uid,exp:Math.floor(Date.now()/1000)+3600,aud:'authenticated',role:'authenticated'})+'.mock_signature';
const accounts=[];
const res=(r,body,status=200)=>{r.writeHead(status,{'Content-Type':'application/json'});r.end(JSON.stringify(body))};
const mock=createServer(async(req,r)=>{
 try{
 const u=new URL(req.url,'http://localhost');let raw='';for await(const chunk of req)raw+=chunk;const body=raw?JSON.parse(raw):{};
 if(u.pathname==='/auth/v1/token'||u.pathname==='/auth/v1/verify')return res(r,{access_token:jwt,refresh_token:'test-refresh-token',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user});
 if(u.pathname==='/auth/v1/signup')return res(r,user,200);
 if(u.pathname==='/auth/v1/user')return req.headers.authorization==='Bearer '+jwt?res(r,user):res(r,{msg:'No user',code:'session_not_found'},401);
 if(u.pathname==='/auth/v1/logout')return res(r,{});
 if(u.pathname.startsWith('/rest/v1/')){
  if(req.headers.authorization!=='Bearer '+jwt)return res(r,{code:'42501',message:'Not authenticated'},403);
  if(u.pathname==='/rest/v1/aj_profiles')return res(r,[profile]);
  if(u.pathname==='/rest/v1/aj_accounts')return res(r,accounts);
  if(['/rest/v1/aj_requests','/rest/v1/aj_tickets','/rest/v1/aj_signals','/rest/v1/aj_audit_log'].includes(u.pathname))return res(r,[]);
  if(u.pathname==='/rest/v1/rpc/aj_portal_action'){if(body.p_action==='account')accounts.push({id:'mock-account',user_id:uid,label:body.p_payload.label,account_type:body.p_payload.account_type||'demo',status:body.p_payload.account_type==='live'?'Pending':'Ready',balance:body.p_payload.account_type==='live'?0:1000000,currency:'USD',created:user.created_at});return res(r,null);}
 }
 res(r,{msg:'Unhandled mock endpoint'},404);
 }catch(e){res(r,{msg:e.message},500)}
});
mock.listen(0,'127.0.0.1');await once(mock,'listening');
const mockUrl='http://127.0.0.1:'+mock.address().port;
const reserv=createServer();reserv.listen(0,'127.0.0.1');await once(reserv,'listening');const port=reserv.address().port;await new Promise(r=>reserv.close(r));
const base='http://127.0.0.1:'+port;
const next=spawn(process.execPath,['node_modules/next/dist/bin/next','start','--hostname','127.0.0.1','--port',String(port)],{env:{...process.env,NEXT_TELEMETRY_DISABLED:'1',NEXT_PUBLIC_SUPABASE_URL:mockUrl,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_mock_only',AJ_PORTAL_ORIGIN:base},stdio:['ignore','pipe','pipe']});
let log='';next.stdout.on('data',b=>log+=b);next.stderr.on('data',b=>log+=b);
let cookies=new Map();
function capture(response){for(const c of response.headers.getSetCookie()){const pair=c.split(';')[0];const i=pair.indexOf('=');const k=pair.slice(0,i),v=pair.slice(i+1);if(v)cookies.set(k,v);else cookies.delete(k);}}
async function call(method,body,workspace='client'){const r=await fetch(base+'/api/portal?workspace='+workspace,{method,headers:{Origin:base,'Content-Type':'application/json',Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')},body:body?JSON.stringify(body):undefined});capture(r);return {status:r.status,data:await r.json(),headers:r.headers}}
try{
 let ready=false;
 for(let i=0;i<30;i++){try{await fetch(base+'/');ready=true;break}catch{await sleep(500)}}
 if(!ready)throw Error('Next server did not start: '+log);
 for(const route of ['/','/back-office','/admin'])assert.equal((await fetch(base+route)).status,200);
 for(const workspace of ['back-office','admin']){
  assert.equal((await call('GET',undefined,workspace)).data.profile,null);
  assert.equal((await call('POST',{action:'register'},workspace)).status,403);
 }
 const anon=await call('GET');assert.equal(anon.status,200);assert.equal(anon.data.profile,null);
 const blocked=await call('POST',{action:'account',label:'No'});assert.equal(blocked.status,401);
 const registration=await call('POST',{action:'register',name:'Test Client',email:user.email,password:'Fake-test-1234!',confirmPassword:'Fake-test-1234!',country:'Pakistan',agree:true});
 assert.equal(registration.status,201,JSON.stringify(registration.data));assert.equal(registration.data.needsConfirmation,true);
 const confirmation=await fetch(base+'/auth/confirm?token_hash=mock-token&type=email',{redirect:'manual',headers:{Cookie:[...cookies].map(([k,v])=>k+'='+v).join('; ')}});
 capture(confirmation);assert.equal(confirmation.status,307);assert.ok(confirmation.headers.get('location').endsWith('?auth=confirmed'));
 assert.equal((await call('GET')).data.profile.id,uid);
 assert.equal((await call('POST',{action:'logout'})).status,200);
 const login=await call('POST',{action:'login',email:user.email,password:'Fake-test-1234!'});
 assert.equal(login.status,200,JSON.stringify(login.data));assert.ok(login.headers.getSetCookie().some(c=>c.toLowerCase().includes('httponly')),'Session must use HttpOnly cookies');
 const signed=await call('GET');assert.equal(signed.status,200,JSON.stringify(signed.data));assert.equal(signed.data.profile.role,'client');assert.equal(signed.data.admin,undefined);
 const created=await call('POST',{action:'account',label:'Practice'});assert.equal(created.status,200,JSON.stringify(created.data));
 const detail=await call('GET');assert.equal(detail.data.accounts[0].balance,1000000);
 const createdLive=await call('POST',{action:'account',label:'Live application',account_type:'live'});assert.equal(createdLive.status,200);
 const both=await call('GET');assert.equal(both.data.accounts.length,2);assert.equal(both.data.accounts.find(a=>a.account_type==='live').balance,0);
 assert.equal((await call('POST',{action:'review-live-account',status:'Reviewed'})).status,403);
 const adminDenied=await call('POST',{action:'signal',symbol:'EUR/USD',direction:'Watch',note:'Demo'});assert.equal(adminDenied.status,403);
 assert.equal(signed.data.backOffice,undefined);
 for(const workspace of ['back-office','admin']){
  const denied=await call('GET',undefined,workspace);assert.equal(denied.status,403);assert.equal(denied.data.wrongWorkspace,true);assert.equal(denied.data.profile,undefined);
  assert.equal((await call('POST',{action:'user-role'},workspace)).status,403);
 }
 profile.role='back_office';
 assert.equal((await call('GET')).status,403);
 const staff=await call('GET',undefined,'back-office');assert.equal(staff.status,200,JSON.stringify(staff.data));assert.ok(staff.data.backOffice);assert.equal(staff.data.admin,undefined);
 assert.equal((await call('GET',undefined,'admin')).status,403);
 assert.equal((await call('POST',{action:'user-role'},'back-office')).status,403);
 assert.equal((await call('POST',{action:'signal'},'back-office')).status,200);
 assert.equal((await call('POST',{action:'review-live-account',status:'Reviewed'},'back-office')).status,200);
 profile.role='admin';
 assert.equal((await call('GET')).status,403);
 assert.equal((await call('GET',undefined,'back-office')).status,403);
 const admin=await call('GET',undefined,'admin');assert.equal(admin.status,200,JSON.stringify(admin.data));assert.ok(admin.data.admin);assert.equal(admin.data.backOffice,undefined);assert.equal(admin.data.accounts,undefined);
 assert.equal((await call('POST',{action:'signal'},'admin')).status,403);
 assert.equal((await call('POST',{action:'review-live-account'},'admin')).status,403);
 assert.equal((await call('POST',{action:'user-role'},'admin')).status,200);
 const wrongLogin=await call('POST',{action:'login',email:user.email,password:'Fake-test-1234!'},'client');
 assert.equal(wrongLogin.status,403);assert.equal(wrongLogin.data.wrongWorkspace,true);
 const adminLogin=await call('POST',{action:'login',email:user.email,password:'Fake-test-1234!'},'admin');
 assert.equal(adminLogin.status,200,JSON.stringify(adminLogin.data));
 const logout=await call('POST',{action:'logout'},'admin');assert.equal(logout.status,200,JSON.stringify(logout.data));assert.equal((await call('GET')).data.profile,null);
 console.log('PASS: Next.js HTTP routes, confirmation-required signup, token confirmation, Supabase SDK cookie sign-in, client read/RPC, three-workspace role isolation, wrong-workspace sign-in denial and sign-out (mock service).');
}catch(e){console.error(log);throw e;}finally{next.kill();await new Promise(r=>mock.close(r));}
