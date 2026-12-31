'use client';
import {useEffect,useState} from 'react';
import {RefreshCw,CalendarDays,Radio,Save,LockKeyhole} from 'lucide-react';
import './market-data.css';
type Row=Record<string,any>;
type Kind='quotes'|'calendar';
async function request(kind:string,action?:string,fields:Row={}){
 const response=await fetch('/api/market-data?kind='+kind,action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...fields,kind,action})}:{cache:'no-store'});
 const result=await response.json();
 if(!response.ok)throw Error(result.error||'Feed unavailable.');
 return result;
}
function useFeed(kind:Kind|'settings'){
 const [data,setData]=useState<Row>(),[error,setError]=useState(''),[busy,setBusy]=useState(true),[version,update]=useState(0);
 useEffect(()=>{
  let stopped=false,timer:number;
  async function load(){
   let interval=60000;
   try{
    if(!navigator.onLine)throw Error('Offline. Reconnect to refresh.');
    const next=await request(kind);
    if(stopped)return;
    setData(next);setError('');
    interval=next.external&&kind==='quotes'?20000:next.fallback?60000:300000;
   }catch(e:any){if(!stopped)setError(e.message||'Could not refresh.')}
   finally{if(!stopped){setBusy(false);if(kind!=='settings')timer=window.setTimeout(load,interval)}}
  }
  const refresh=()=>update(n=>n+1);
  const offline=()=>setError('Offline. Reconnect to refresh.');
  load();window.addEventListener('online',refresh);window.addEventListener('offline',offline);
  return ()=>{stopped=true;clearTimeout(timer);window.removeEventListener('online',refresh);window.removeEventListener('offline',offline)};
 },[kind,version]);
 return {busy,error,data,setData,refresh:()=>{setBusy(true);update(n=>n+1)}};
}
const local=(v:number|string)=>new Date(v).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
function Feed({kind,children}:{kind:Kind,children:(d:Row)=>React.ReactNode}){
 const {busy,error,data,refresh}=useFeed(kind);
 return <div className="market-feed">
 <div className="md-tools"><span className="md-tag">{!data?'Connecting':data.external?'External API':kind==='quotes'?'Daily reference rates':'US release schedule'}</span>
 <button onClick={refresh} disabled={busy}><RefreshCw size={15}/>{busy?'Loading…':'Refresh'}</button></div>
 {error&&<p role="alert">{error} {data&&'Showing the last available data.'}</p>}
 {data?.fallback&&<p role="status">External API unavailable. Showing free data.</p>}
 {data?.partial&&<p role="status">Some instruments or releases are unavailable.</p>}
 {data&&children(data)}
 {data&&<small className="md-foot">Last checked {local(data.checked)} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</small>}
 </div>
}
function Trend({points}:{points:number[]}){
 if(points.length<2)return <span>—</span>;
 const low=Math.min(...points),range=Math.max(...points)-low;
 return <svg width="92" height="30" viewBox="0 0 92 30" role="img" aria-label={'Trend over '+points.length+' observations'}>
 <polyline stroke={points.at(-1)!>=points[0]?'#07845b':'#c43652'} strokeWidth="2" fill="none" strokeLinejoin="round" points={points.map((v,i)=>[2+88*i/(points.length-1),range?27-24*(v-low)/range:15].join(',')).join(' ')}/></svg>
}
const clean=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'');
export function MarketTable({filter=''}:{filter?:string}){
 return <Feed kind="quotes">{d=>{
 const rows=d.rows.filter((r:Row)=>clean(r.symbol+' '+r.name).includes(clean(filter)));
 return <>
 <div className="md-quote md-label"><span>Instrument</span><span>Price</span><span>Change</span><span>Trend</span></div>
 {rows.map((r:Row,index:number)=>{
 const delta=r.previous?(r.price/r.previous-1)*100:null;
 const digits=/^(BTC|XAU|NAS)/.test(r.symbol)?2:r.symbol.endsWith('JPY')?3:5;
 return <div className="md-quote" key={r.symbol+index}>
 <div><strong>{r.symbol}</strong><small>{r.name}</small></div>
 <div><strong>{r.price.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits})}</strong>
 <small>{d.external?local(r.asOf):r.asOf}</small></div>
 <b className={delta===null||delta===0?'':delta>0?'positive':'negative'}>{delta===null?'—':(delta>0?'+':'')+delta.toFixed(2)+'%'}</b>
 <Trend points={r.history}/></div>
 })}
 {!rows.length&&<p>No matching instruments in this feed.</p>}
 <small className="md-foot">{d.external?'Prices are indicative. Check each timestamp.':'Change compares the last two published rates. Dates vary by instrument. Gold is quoted per troy ounce.'}</small>
 </>;
 }}</Feed>
}
export function Calendar(){
 return <Feed kind="calendar">{d=><Releases key={String(d.external)} rows={d.rows}/>}</Feed>
}
function Releases({rows}:{rows:Row[]}){
 const [period,setPeriod]=useState('Next 30 days'),[country,setCountry]=useState(''),[currency,setCurrency]=useState(''),[search,setSearch]=useState('');
 const start=new Date();start.setHours(0,0,0,0);
 if(period==='Tomorrow')start.setDate(start.getDate()+1);
 const end=new Date(start);end.setDate(end.getDate()+(period==='Next 30 days'?30:period==='Next 7 days'?7:1));
 const matches=rows.filter(r=>new Date(r.time)>=start&&new Date(r.time)<end&&(!country||r.country===country)&&(!currency||r.currency===currency)&&r.title.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>a.time.localeCompare(b.time));
 const day=(r:Row)=>new Date(r.time).toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
 return <>
 <div className="md-controls">
 <select aria-label="Date range" value={period} onChange={e=>setPeriod(e.target.value)}>{['Today','Tomorrow','Next 7 days','Next 30 days'].map(x=><option key={x}>{x}</option>)}</select>
 {['country','currency'].map(k=><select key={k} aria-label={k} value={k==='country'?country:currency} onChange={e=>(k==='country'?setCountry:setCurrency)(e.target.value)}><option value="">{k==='country'?'All countries':'All currencies'}</option>{Array.from(new Set(rows.map(r=>r[k]))).sort().map(x=><option key={x}>{x}</option>)}</select>)}
 <input type="search" placeholder="Search releases" aria-label="Search releases" value={search} onChange={e=>setSearch(e.target.value)}/>
 </div>
 <small>Local time · {Intl.DateTimeFormat().resolvedOptions().timeZone} · {matches.length} scheduled</small>
 {matches.map((r,i)=><div key={r.time+r.title+i}>
 {(!i||day(r)!==day(matches[i-1]))&&<h3 className="md-day"><CalendarDays size={16}/>{day(r)}</h3>}
 <div className="md-event"><time dateTime={r.time}>{new Date(r.time).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}</time><span>{r.country} · {r.currency}</span><strong>{r.title}</strong></div></div>)}
 {!matches.length&&<p>No releases match these filters. Try a longer date range.</p>}
 </>
}
export function MarketSettings(){
 const {data,error,refresh}=useFeed('settings');
 return <div className="market-feed">
 {error?<p role="alert">{error} <button onClick={refresh}>Retry</button></p>:!data?<p>Loading sources…</p>:<>
 {(['quotes','calendar'] as const).map(kind=><SourceForm key={kind} kind={kind} initial={data[kind]}/>)}
 <small>External feeds must match the portal JSON format in the README. Clients see labeled free data if an external feed fails.</small>
 </>}
 </div>
}
function SourceForm({kind,initial}:{kind:Kind,initial:Row}){
 const [item,setItem]=useState(initial),[url,setUrl]=useState<string>(initial.url),[auth,setAuth]=useState<string>(initial.auth);
 const [key,setKey]=useState(''),[msg,setMsg]=useState(''),[problem,setProblem]=useState(''),[busy,setBusy]=useState('');
 const keep=item.hasKey&&url.trim()===item.url&&auth===item.auth;
 const name=kind==='quotes'?'Market Watch':'Economic Calendar';
 function clear(){setProblem('');setMsg('')}
 async function change(action:string){
  if(busy)return;
  if(action==='remove'&&!confirm('Remove the saved '+name+' connection and use free data?'))return;
  setBusy(action);clear();
  try{
   const fields=['disable','remove'].includes(action)?{}:{url,auth,key:auth==='none'?'':key};
   const r=await request(kind,action,{...fields,version:item.version});
   if(r.item){
    setItem(r.item);setKey('');setAuth(r.item.auth);setUrl(r.item.url);
   }
   setMsg(r.message)
  }catch(e:any){setProblem(e.message||'Connection failed.')}finally{setBusy('')}
 }
 return <form aria-label={name} className="md-admin" autoComplete="off" onSubmit={e=>{e.preventDefault();void change('save')}}>
 <div className="md-tools"><strong>{name}</strong><span className="md-tag">{item.enabled?'External API':'Free data'}</span></div>
 <p>{kind==='quotes'?'Free data includes daily FX, gold and Bitcoin reference rates.':'Free data includes scheduled US economic releases.'}</p>
 {item.reset&&<p role="alert">Server credentials changed. Re-enter the full connection or remove it.</p>}
 {item.legacy&&<p>Legacy server settings exist. Saving here replaces them for this feed.</p>}
 <fieldset disabled={!!busy} className="md-inputs">
 <label>API URL<input type="url" required maxLength={2048} placeholder={'https://api.example.com/'+kind} value={url} onChange={e=>{setUrl(e.target.value);clear()}}/></label>
 <label>Authentication<select value={auth} onChange={e=>{setAuth(e.target.value);setKey('');clear()}}>
 <option value="bearer">Bearer token</option><option value="x-api-key">X-API-Key header</option><option value="none">No authentication</option>
 </select></label>
 {auth!=='none'&&<label>API key<input type="password" autoComplete="new-password" required={!keep} maxLength={2048} placeholder={keep?'Saved · Leave blank to keep':'Enter API key'} value={key} onChange={e=>{setKey(e.target.value);clear()}}/></label>}
 </fieldset>
 <small className="md-security"><LockKeyhole size={15}/> Keys are encrypted. Keep credentials out of the URL. Changing the URL or authentication requires a new key unless authentication is off.</small>
 <div className="md-buttons">
 <button type="button" disabled={!!busy} onClick={()=>change('test')}><Radio size={16}/>Test connection</button>
 <button type="submit" disabled={!!busy}><Save size={16}/>Save settings</button>
 {item.saved&&<button type="button" disabled={!!busy} onClick={()=>change('remove')}>Remove</button>}
 {item.enabled?<button type="button" disabled={!!busy} onClick={()=>change('disable')}>Use free data</button>:<button type="button" disabled={!!busy} onClick={()=>change('enable')}>Save &amp; enable</button>}
 </div>
 {problem&&<p role="alert">{problem}</p>}
 <div role="status">{busy?'Working…':msg}</div>
 </form>
}
