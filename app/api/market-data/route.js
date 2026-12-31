import {supabaseServer,originFor} from '../../../lib/supabase-server.mjs';
import {endpoint,external,freeFeed} from '../../../lib/market-data.mjs';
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
function config(data){
 return Object.fromEntries(kinds.map(kind=>{
  let host='';
  try{host=endpoint(kind).url.hostname}catch{}
  return [kind,{enabled:data[kind],host}];
 }));
}
export async function GET(req){
 try{
  const {data}=await access(req);
  if(!data)return reply({error:'Sign in to view market data.'},403);
  const kind=new URL(req.url).searchParams.get('kind');
  if(kind==='settings'&&data.manage)return reply(config(data));
  if(!kinds.includes(kind))return reply({error:'Unavailable section.'},403);
  if(data[kind]){
   try{return reply(await external(kind))}catch{/* Clearly identify fallback in the response. */}
  }
  return reply({...await freeFeed(kind),fallback:data[kind]});
 }catch(e){return reply({error:e.message==='setup'?'Market data setup unavailable. Check migration 0035.':'Data temporarily unavailable. Please retry.'},503)}
}
export async function POST(req){
 if(req.headers.get('origin')!==originFor(req)||!req.headers.get('content-type')?.startsWith('application/json'))return reply({error:'Invalid request.'},403);
 try{
  const {s,data}=await access(req);
  if(!data?.manage)return reply({error:'Platform administrator required.'},403);
  const {kind,action}=await req.json();
  if(!kinds.includes(kind)||!['test','enable','disable'].includes(action))return reply({error:'Invalid request.'},400);
  if(action!=='disable'){
   let feed;
   try{feed=await external(kind,true)}catch{return reply({error:'Connection failed. Check the server URL, credentials, timestamps and JSON format. Settings unchanged.'},400)}
   if(action==='test')return reply({message:'Connection verified. '+feed.rows.length+' records received.'});
  }
  const {error}=await s.rpc('aj_set_market_source',{p_kind:kind,p_enabled:action==='enable'});
  if(error)throw Error('save');
  return reply({settings:config({...data,[kind]:action==='enable'}),message:'Source saved. Clients will see it on refresh.'});
 }catch{return reply({error:'Could not update the source. Check access and migration 0035.'},503)}
}
