import {supabaseServer,supabaseService,originFor} from '../../../lib/supabase-server.mjs';
import {external,freeFeed} from '../../../lib/market-data.mjs';
import {draft,encrypt,decrypt,publicSettings} from '../../../lib/market-settings.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const kinds=['quotes','calendar'];
async function access(req){
 const s=await supabaseServer(req);
 const {data,error}=await s.rpc('aj_market_access');
 if(error)throw Error('setup');
 return {s,data};
}
async function settings(){
 const {data,error}=await supabaseService().rpc('aj_read_market_settings');
 if(error||!data?.quotes||!data?.calendar)throw Error('settings');
 return data;
}
export async function GET(req){
 try{
  const {data}=await access(req);
  if(!data)return reply({error:'Sign in to view market data.'},403);
  const kind=new URL(req.url).searchParams.get('kind');
  if(kind==='settings'&&data.manage){
   try{return reply(publicSettings(await settings()))}
   catch{return reply({error:'Check migration 0036 and the existing Supabase server secret.'},503)}
  }
  if(!kinds.includes(kind))return reply({error:'Unavailable section.'},403);
  if(data[kind]){
   try{
    const row=(await settings())[kind];
    if(row.enabled)return reply(await external(kind,false,row.sealed?decrypt(kind,row.sealed):null,row.version));
   }catch{/* Continue with the labeled free source. */}
  }
  return reply({...await freeFeed(kind),fallback:data[kind]});
 }catch(e){return reply({error:e.message==='setup'?'Market data setup unavailable. Check migration 0035.':'Data temporarily unavailable. Please retry.'},503)}
}
export async function POST(req){
 if(req.headers.get('origin')!==originFor(req)||!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'Invalid request.'},403);
 try{
  const {s,data}=await access(req);
  if(!data?.manage)return reply({error:'Platform administrator required.'},403);
  const {data:identity,error:authError}=await s.auth.getUser();
  if(authError||!identity?.user)return reply({error:'Sign in again.'},403);
  const body=await req.json();
  const {kind,action,version}=body;
  if(!kinds.includes(kind)||!['test','save','enable','disable','remove'].includes(action))return reply({error:'Invalid request.'},400);
  const records=await settings(),old=records[kind];
  if(version!==old.version)return reply({error:'Settings changed. Reload the page before saving.'},409);
  let sealed=null;
  if(['test','save','enable'].includes(action)){
   let previous,config;
   if(old.sealed){try{previous=decrypt(kind,old.sealed)}catch{/* Require fresh credentials. */}}
   try{config=draft(body,previous)}catch(e){return reply({error:e.message},400)}
   if(action!=='save'||old.enabled){
    let feed;
    try{feed=await external(kind,true,config)}
    catch{return reply({error:'Test failed. Check the public HTTPS address, key, authentication and feed format. Saved settings are unchanged.'},400)}
    if(action==='test')return reply({message:'Connection verified. '+feed.rows.length+' records received. No changes saved.'});
   }
   sealed=encrypt(kind,config);
  }
  const {error}=await supabaseService().rpc('aj_store_market_settings',{p_actor:identity.user.id,p_kind:kind,p_version:version,p_action:action,p_sealed:sealed});
  if(error)return reply({error:'Could not save. Reload the page and check your permissions.'},409);
  const messages={save:old.enabled?'Connection tested and updated.':'Settings saved. Free data remains active.',enable:'Connection tested and enabled.',disable:'Free data enabled. Saved credentials retained.',remove:'Saved settings removed. Free data enabled.'};
  return reply({item:publicSettings(await settings())[kind],message:messages[action]});
 }catch{return reply({error:'Check migration 0036 and the Supabase server configuration.'},503)}
}
