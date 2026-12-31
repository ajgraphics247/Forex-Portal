'use client';
import React,{useEffect,useState} from 'react';
import {analyze,filterTrades,header,parseReport} from '../../lib/trade-report.mjs';
import './trade-history.css';

type Row=Record<string,any>;
const fmt=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',signDisplay:'exceptZero'});
const money=(cents:number)=>fmt.format(cents/100);
const tone=(n:number)=>n>0?'th-positive':n<0?'th-negative':'';
const stamp=(x:string)=>new Date(x).toISOString().slice(0,16).replace('T',' ');
const label=(a:Row)=>a.label+' · '+(a.account_type==='live'?'Live':'Demo')+' · '+a.id.slice(-6);
async function report(id:string,account?:string,items?:Row[]){
 const response=await fetch('/api/portal?workspace=back-office',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'client-trades',id,account,items})});
 const data=await response.json();
 if(!response.ok||!Array.isArray(data.rows))throw Error(data.error||'Unable to load trades.');
 return data;
}

function Analytics({rows}:{rows:Row[]}){
 const a=analyze(rows);
 if(!a)return <p className="cp-note">No closed trades in this selection. Open positions are excluded from realized performance.</p>;
 const peak=Math.max(0,...a.months.map(m=>m.value)),low=Math.min(0,...a.months.map(m=>m.value));
 const span=peak-low,base=span?100*peak/span:50;
 const scale=span?100/span:0;
 const metrics=[['Best Trade',a.best],['Worst Trade',a.worst],['Gross Profit',a.profit],['Gross Loss',a.loss],['Average Trade Duration',Math.floor(a.duration/60)+'h '+a.duration%60+'m'],['Net Trading Profit',a.net]] as const;
 return <div className="th-analysis">
  <div className="th-charts">
   <div><h4>Trading performance</h4>
    <div className="th-ring" style={{background:'conic-gradient(#16a34a '+a.rate+'%, #dd6063 0 '+(a.wins+a.losses)*100/a.total+'%, #ccd6e2 0)'}}>
     <div><strong>{a.rate.toFixed(1)}%</strong>Win rate</div>
    </div>
    <div className="th-legend"><span>Wins {a.wins}</span><span>Losses {a.losses}</span>{a.flat>0&&<span>Flat {a.flat}</span>}</div>
   </div>
   <div><h4>Realized monthly P/L</h4>
    <div className="th-bars">
     <div className="th-axis" style={{top:base+'%'}}/>
     {a.months.map(m=>{
      const height=Math.abs(m.value)*scale;
      const month=new Date(m.key+'-01T00:00:00Z').toLocaleString('en-US',{month:'short',timeZone:'UTC'});
      return <div className="th-column" key={m.key} tabIndex={0} aria-label={m.key+' '+money(m.value)}>
       <i style={{height:height+'%',top:(m.value>0?base-height:base)+'%',background:m.value<0?'#dd6063':'#16a34a'}}/>
       <span>{month}</span><small>{m.key} · {money(m.value)}</small>
      </div>
     })}
    </div>
    <div className="th-range">{a.months[0].key} – {a.months[5].key} · USD</div>
   </div>
  </div>
  <dl>{metrics.map(([k,v])=><div key={k}><dt>{k}</dt><dd className={typeof v==='number'?tone(v):''}>{typeof v==='number'?money(v):v}</dd></div>)}</dl>
 </div>
}
export default function TradeHistory({id,accounts}:{id:string,accounts:Row[]}){
 const [data,setData]=useState<Row|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [retry,setRetry]=useState(0),[busy,setBusy]=useState(false),[page,setPage]=useState(0);
 const [show,setShow]=useState(false),[destination,setDestination]=useState('');
 const initial=accounts.some(a=>a.account_type==='live'&&a.status==='Approved')?'live':'demo';
 const [account,setAccount]=useState(initial),[symbol,setSymbol]=useState(''),[status,setStatus]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState('');
 useEffect(()=>{
  let current=true;setError('');
  report(id).then(v=>{if(current)setData(v)}).catch(e=>{if(current)setError(e.message)});
  return ()=>{current=false};
 },[id,retry]);
 if(!data)return error?<p role="alert">{error} <button className="tiny" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>:<p role="status">Loading trades…</p>;
 const byId=new Map(accounts.map(a=>[a.id,a]));
 const ids=new Set(accounts.filter(a=>a.id===account||a.account_type===account).map(a=>a.id));
 const symbols=Array.from(new Set<string>(data.rows.filter((r:Row)=>ids.has(r.account_id)).map((r:Row)=>r.symbol))).sort();
 const rows:Row[]=filterTrades(data.rows,ids,symbol,status,from,to);
 const eligible=accounts.filter(a=>a.account_type==='live'?a.status==='Approved':a.status==='Ready');
 function reset(next:string){setAccount(next);setSymbol('');setFrom('');setTo('');setStatus('');setPage(0)}
 async function upload(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();setError('');setNotice('');setBusy(true);
  try{
   const file=new FormData(e.currentTarget).get('file') as File;
   if(file.size>200000)throw Error('CSV must be smaller than 200 KB.');
   const items=parseReport(await file.text());
   if(!confirm('Import '+items.length+' rows into '+label(byId.get(destination)!)+'? Matching tickets will be updated. Closed trades cannot be reopened.'))return;
   const next=await report(id,destination,items);setData(next);reset(destination);setShow(false);setNotice('Report imported. Account balances are unchanged.');
  }catch(err:any){setError(err.message)}finally{setBusy(false)}
 }
 return <section className="trade-history">
  <div className="th-head"><h3>Open Trades &amp; Trading History</h3>
   {data.can_import&&<button className="tiny" disabled={busy} onClick={()=>{setShow(!show);setError('');setNotice('')}}>{show?'Cancel':'Import CSV'}</button>}
  </div>
  {show&&<form className="th-import" onSubmit={upload}>
   <p>Use UTC times (YYYY-MM-DD HH:MM) and signed USD P/L. Leave the close time blank for open trades. Up to 250 rows per import. <a download="trade-template.csv" href={'data:text/csv;charset=utf-8,'+encodeURIComponent(header+'\r\n')}>Download template</a></p>
   {eligible.length?<><label>Import to<select required value={destination} onChange={e=>setDestination(e.target.value)}><option value="">Choose account</option>{eligible.map(a=><option key={a.id} value={a.id}>{label(a)}</option>)}</select></label>
   <input aria-label="CSV report" required type="file" accept=".csv" name="file"/><button className="tiny" disabled={busy}>{busy?'Importing…':'Review import'}</button></>:<p>No approved live or ready demo accounts.</p>}
  </form>}
  {error&&<p role="alert" className="error">{error}</p>}{notice&&<p role="status">{notice}</p>}
  <div className="th-filters" onChange={()=>setPage(0)}>
   <label>Trading account<select value={account} onChange={e=>{setAccount(e.target.value);setSymbol('')}}><option value="live">All live accounts</option><option value="demo">All demo accounts</option>{accounts.map(a=><option value={a.id} key={a.id}>{label(a)}</option>)}</select></label>
   <label>Symbol<select value={symbol} onChange={e=>setSymbol(e.target.value)}><option value="">All symbols</option>{symbols.map(s=><option key={s}>{s}</option>)}</select></label>
   <label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All trades</option><option>Open</option><option>Closed</option></select></label>
   <label>From<input type="date" value={from} max={to} onChange={e=>setFrom(e.target.value)}/></label>
   <label>To<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label>
  </div>
  <div className="th-head"><small>{rows.length} trades · Imported snapshots · UTC {data.rows.length>0&&'· Updated '+stamp(data.rows.reduce((v:string,r:Row)=>r.imported>v?r.imported:v,''))}</small><button className="tiny" onClick={()=>reset(initial)}>Reset</button></div>
  {from&&to&&from>to?<p role="alert">The end date must follow the start date.</p>:!rows.length?<p className="cp-note">{data.rows.length?'No trades match these filters.':'No trade reports imported for this client. MT4 and MT5 are not connected.'}</p>:
   <div className="th-scroll" tabIndex={0}><table><thead><tr>{['Ticket','Symbol','Type','Volume','Open Price','S/L','T/P','P/L'].map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.slice(page*10,page*10+10).map(r=><React.Fragment key={r.account_id+':'+r.ticket}>
     <tr><td>{r.ticket}</td><td><b>{r.symbol}</b></td><td>{r.side}</td><td>{r.volume}</td><td>{r.price}</td><td>{r.sl??'—'}</td><td>{r.tp??'—'}</td><td className={tone(r.pnl)}>{money(Math.round(r.pnl*100))}</td></tr>
     <tr><td colSpan={8}><b>{r.closed?'Closed':'Open'}</b> · {byId.get(r.account_id)?.label} · {stamp(r.opened)}{r.closed&&' → '+stamp(r.closed)}</td></tr>
    </React.Fragment>)}</tbody></table></div>}
  {rows.length>10&&<div className="th-head"><button className="tiny" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>Page {page+1} of {Math.ceil(rows.length/10)}<button className="tiny" disabled={(page+1)*10>=rows.length} onClick={()=>setPage(page+1)}>Next</button></div>}
  <p className="cp-note">Dates use the close time for completed trades and the opening time for open positions. Open P/L is the last imported value.</p>
  <h3>Trading Performance &amp; Analytics</h3>
  <Analytics rows={rows}/>
 </section>
}
