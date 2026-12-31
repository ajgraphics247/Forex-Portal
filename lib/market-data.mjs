import {readProvider} from './market-settings.mjs';
const pairs=[
 ['EUR','Euro / US Dollar',true],['GBP','British Pound / US Dollar',true],
 ['JPY','US Dollar / Japanese Yen'],['XAU','Gold / US Dollar',true],
 ['BTC','Bitcoin / US Dollar',true],['CHF','US Dollar / Swiss Franc'],
 ['CAD','US Dollar / Canadian Dollar'],['AUD','Australian Dollar / US Dollar',true],
 ['NZD','New Zealand Dollar / US Dollar',true]
];
const positive=n=>Number.isFinite(n)&&n>0;
const day=86400000;
export function rates(data,now=Date.now()){
 if(!Array.isArray(data))throw Error('Invalid rates');
 return pairs.flatMap(([code,name,invert])=>{
  const points=new Map();
  for(const r of data){
   if(r?.base!=='USD'||r.quote!==code||!positive(r.rate)||!/^\d{4}-\d\d-\d\d$/.test(r.date))continue;
   const age=now-Date.parse(r.date);
   if(age>=0&&age<21*day)points.set(r.date,invert?1/r.rate:r.rate);
  }
  const dates=[...points.keys()].sort();
  if(!dates.length)return [];
  const history=dates.map(d=>points.get(d));
  return [{symbol:invert?code+'/USD':'USD/'+code,name,price:history.at(-1),previous:history.at(-2),asOf:dates.at(-1),history}];
 });
}

const eastern=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',hourCycle:'h23',minute:'2-digit'});
function releaseTime(line){
 const match=line.match(/^DTSTART([^:]*):(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/);
 if(!match)return;
 const [,zone,y,m,d,h,i,s,utc]=match;
 let t=Date.UTC(+y,+m-1,+d,+h,+i,+s);
 if(!utc){
  if(!/TZID=(US-Eastern|America\/New_York|US\/Eastern)/.test(zone))return;
  // BLS daytime releases are in Eastern wall time. Resolve the offset on that date.
  const hour=Number(eastern.format(t+5*3600000).split(':')[0]);
  t+=(hour===+h?5:4)*3600000;
 }
 return new Date(t).toISOString();
}
export function schedule(text,now=Date.now()){
 const events=[];
 for(const part of text.replace(/\r/g,'').replace(/\n[ \t]/g,'').split('BEGIN:VEVENT').slice(1)){
  const lines=part.split('END:VEVENT')[0].split('\n');
  if(lines.includes('STATUS:CANCELLED'))continue;
  const time=releaseTime(lines.find(l=>l.startsWith('DTSTART'))||'');
  const title=lines.find(l=>l.startsWith('SUMMARY:'))?.slice(8).replace(/\\([,;])/g,'$1').trim();
  if(time&&title&&Date.parse(time)>=now-8*day&&Date.parse(time)<=now+65*day)
   events.push({time,title,country:'US',currency:'USD'});
 }
 return events;
}
const stamp=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(v)&&Number.isFinite(Date.parse(v));
const str=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
export function validateFeed(kind,data,now=Date.now()){
 const list=data?.[kind];
 if(!Array.isArray(list)||!list.length||list.length>2000)throw Error('Invalid feed');
 const rows=list.map(r=>{
  if(kind==='quotes'){
   if(!/^[A-Z0-9./_-]{2,18}$/.test(str(r.symbol,30))||!positive(r.price)||!stamp(r.asOf)||Date.parse(r.asOf)>now+60000||now-Date.parse(r.asOf)>5*day)throw Error('Invalid quote');
   return {symbol:r.symbol,name:str(r.name,70),price:r.price,previous:positive(r.previous)?r.previous:null,asOf:r.asOf,history:Array.isArray(r.history)?r.history.filter(positive).slice(-40):[]};
  }
  if(!stamp(r.time)||!str(r.title,180)||!/^[A-Z]{2}$/.test(str(r.country,4))||!/^[A-Z]{3}$/.test(str(r.currency,5)))throw Error('Invalid release');
  return {time:new Date(r.time).toISOString(),title:str(r.title,180),country:r.country,currency:r.currency};
 });
 if(kind==='calendar'&&!rows.some(r=>Date.parse(r.time)>=now))throw Error('Outdated schedule');
 return rows;
}
const cache=new Map();
async function cached(key,seconds,run){
 for(const [k,v] of cache)if(v.expires<=Date.now())cache.delete(k);
 const old=cache.get(key);
 if(old?.expires>Date.now())return old.result;
 const result=run();
 cache.set(key,{expires:Date.now()+seconds*1000,result});
 try{return await result}catch(e){cache.delete(key);throw e}
}
async function read(url,key){
 const res=await fetch(url,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8500),headers:key?{Authorization:'Bearer '+key}:{}});
 if(!res.ok||!res.body)throw Error('Feed unavailable');
 const chunks=[];let size=0;
 for await(const chunk of res.body){
  size+=chunk.length;
  if(size>3000000)throw Error('Response too large');
  chunks.push(Buffer.from(chunk));
 }
 return Buffer.concat(chunks).toString('utf8');
}
export function endpoint(kind){
 const prefix=kind==='quotes'?'MARKET_QUOTES':'MARKET_CALENDAR';
 const url=new URL(process.env[prefix+'_URL']||'');
 if(url.protocol!=='https:'||url.username||url.password||url.hash)throw Error('Invalid endpoint');
 return {url,key:process.env[prefix+'_KEY']};
}
export async function external(kind,test=false,config=null,version="legacy"){
 const run=async()=>{
  const text=config?await readProvider(config):await (async()=>{const {url,key}=endpoint(kind);return read(url,key)})();
  const rows=validateFeed(kind,JSON.parse(text));
  return {rows,external:true,checked:Date.now()};
 };
 return test?run():cached('external-'+kind+'-'+version,kind==='quotes'?15:300,run);
}
export async function freeFeed(kind){
 return cached(kind,900,async()=>{
  let rows,partial=false;
  if(kind==='quotes'){
   const from=new Date(Date.now()-14*day).toISOString().slice(0,10);
   const url='https://api.frankfurter.dev/v2/rates?base=USD&quotes='+pairs.map(p=>p[0]).join(',')+'&from='+from;
   rows=rates(JSON.parse(await read(url)));
   partial=rows.length<pairs.length;
  }else{
   const urls=['https://www.bls.gov/schedule/news_release/bls.ics','https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics'];
   const results=await Promise.allSettled(urls.map(async url=>schedule(await read(url))));
   partial=results.some(r=>r.status==='rejected'||!r.value.length);
   const all=results.flatMap(r=>r.status==='fulfilled'?r.value:[]);
   rows=[...new Map(all.map(r=>[r.time+r.title,r])).values()];
  }
  if(!rows.length)throw Error('No recent records');
  return {rows,partial,external:false,checked:Date.now()};
 });
}
