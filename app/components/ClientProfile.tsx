'use client';
import React,{useEffect,useState} from 'react';
import './client-profile.css';
import TradeHistory from './TradeHistory';
const historyTitle='Trading History';

type Row=Record<string,any>;
type Props={access:boolean,reload:()=>Promise<boolean>,broker?:boolean,client:Row,accounts:Row[],requests:Row[],tickets:Row[],kyc:string,sees:{accounts:boolean,requests:boolean,tickets:boolean},close:()=>void,actions?:React.ReactNode};
const money=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const day=(v:unknown)=>String(v||'').slice(0,10)||'—';
const isLive=(r:Row)=>r.account_type==='live';
const denied=<p className="cp-note">Your role does not include access to this information.</p>;
const Facts=({items}:{items:[string,React.ReactNode][]})=><dl className="cp-facts">{items.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v||'Not provided'}</dd></div>)}</dl>;
const List=({heads,rows}:{heads:string[],rows:React.ReactNode[][]})=>rows.length?<div className="tableWrap"><table className="table"><thead><tr>{heads.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{r.map((c,j)=><td key={j}>{c}</td>)}</tr>)}</tbody></table></div>:<p className="cp-note">No records yet.</p>;

const bioTitle='Personal Information & Bio';
const titleCase=(s:string)=>s.charAt(0).toUpperCase()+s.slice(1);
async function requestBio(id:string,changes?:Row){
 const res=await fetch('/api/portal?workspace=back-office',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'client-bio',id,changes})});
 const data=await res.json();
 if(!res.ok||!data.bio)throw Error(data.error||'Unable to load client information.');
 return data.bio;
}

function PersonalBio({client,reload}:{client:Row,reload:Props['reload']}){
 const [bio,setBio]=useState<Row|null>(null),[mode,setMode]=useState(''),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[retry,setRetry]=useState(0);
 useEffect(()=>{
  let active=true;
  setError('');
  requestBio(client.id).then(v=>{if(active)setBio(v)}).catch(e=>{if(active)setError(e.message)});
  return ()=>{active=false};
 },[client.id,retry]);
 const d=client.details||{};
 function changeMode(next:string){setMode(next);setNotice('');setError('')}
 if(!bio)return error?<p role="alert">{error} <button className="tiny" onClick={()=>setRetry(n=>n+1)}>Retry</button></p>:<p role="status">Loading personal information…</p>;
 const b=bio;
 async function save(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  const edits=Object.fromEntries(new FormData(e.currentTarget));
  if(edits.status&&edits.status!==b.status&&!confirm('Change client status to '+edits.status+'? '+(edits.status==='active'?'Portal access will be restored.':'This will prevent portal access.')))return;
  setBusy(true);setError('');
  try{
   const result=await requestBio(client.id,{...edits,previous:b.status,version:b.version});
   setBio(result);changeMode('');setNotice(mode==='manager'?'Account manager updated.':'Personal information saved.');
   if(result.status!==client.status)await reload();
  }catch(err:any){setError(err.message)}finally{setBusy(false)}
 }
 const options=(name:string,label:string,choices:string[])=><label>{label}<select name={name} defaultValue={b[name]||''}>
  {name!=='status'&&<option value="">Not set</option>}
  {choices.map(x=><option key={x} value={x}>{titleCase(x)}</option>)}
 </select></label>;
 const manager=<div className="bio-manager"><span>{b.manager_name||'Not assigned'}</span>
  <button className="tiny" onClick={()=>changeMode('manager')}>{b.manager_name?'Change manager':'Assign'}</button></div>;
 return <section className="personal-bio">
  {error&&<p className="error" role="alert">{error}</p>}
  {notice&&<p role="status" className="notice">{notice}</p>}
  {mode?<form onSubmit={save} className="bio-editor">
   {mode==='manager'?<label>Account Manager
    <select name="manager" required={!b.manager} defaultValue={b.manager_name?b.manager:''}>
     <option value="">{b.manager?'Remove assignment':'Choose a staff member'}</option>
     {b.staff.map((s:Row)=><option key={s.id} value={s.id}>{s.name} · {s.email}</option>)}
    </select>
    {!b.staff.length&&<small>No active staff members available.</small>}
   </label>:<>
    <label>Date of Birth<input type="date" min="1900-01-01" max={new Date().toISOString().slice(0,10)} name="dob" defaultValue={b.dob||''}/></label>
    <label>Gender (optional)<input name="gender" maxLength={50} defaultValue={b.gender||''}/></label>
    <label>Nationality<input name="nationality" maxLength={80} defaultValue={b.nationality||''}/></label>
    <label>Occupation<input name="occupation" maxLength={120} defaultValue={b.occupation||''}/></label>
    {options('experience','Trading Experience',['Beginner','Intermediate','Professional'])}
    {options('risk','Risk Classification',['Low','Medium','High'])}
    {b.can_status&&options('status','Client Status',['active','inactive','suspended','blocked'])}
   </>}
   <div><button className="btn blue" disabled={busy}>{busy?'Saving…':mode==='manager'?'Save assignment':'Save bio'}</button>
   <button type="button" className="btn outline" disabled={busy} onClick={()=>changeMode('')}>Cancel</button></div>
  </form>:<>
   <Facts items={[
    ['Full Name',client.name],['Email Address',client.email],['Phone Number',d.phone],
    ['Date of Birth',b.dob&&new Date(b.dob+'T00:00:00Z').toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'})],
    ['Gender (optional)',b.gender],['Nationality',b.nationality],
    ['Country & City',[client.country,d.city].filter(Boolean).join(', ')],
    ['Residential Address',[d.address_line,d.state_region,d.postal_code].filter(Boolean).join(', ')],
    ['Occupation',b.occupation],['Trading Experience',b.experience],
    ['Last Login',b.last_login?new Date(b.last_login).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'})+' (local)':'No sign-in recorded'],
    ['Account Manager',manager],['Client Status',titleCase(b.status)],['Risk Classification',b.risk||'Not classified']
   ]}/>
   <button className="tiny" onClick={()=>changeMode('bio')}>Edit bio</button>
  </>}
 </section>;
}

export default function ClientProfile({access,reload,broker,client,accounts,requests,tickets,kyc,sees,close,actions}:Props){
 const [tab,setTab]=useState('Overview');
 useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')close()};addEventListener('keydown',onKey);return()=>removeEventListener('keydown',onKey)},[close]);
 const d=client.details||{};
 const [live,setLive]=useState(()=>accounts.some(isLive)||!accounts.length);
 const approved=requests.filter(r=>isLive(r)===live&&r.status==='Approved');
 const total=(kind:string)=>approved.filter(r=>r.kind===kind).reduce((n,r)=>n+Number(r.amount),0);
 // Account-linked approvals already update the balance. Legacy demo adjustments do not.
 const adjustment=live?0:approved.filter(r=>!r.account_id).reduce((n,r)=>n+(r.kind==='Deposit'?1:-1)*Number(r.amount),0);
 const balance=accounts.filter(a=>isLive(a)===live).reduce((n,a)=>n+Number(a.balance),adjustment);
 const scopedAccounts=accounts.filter(a=>isLive(a)===live);
 const scopedRequests=requests.filter(r=>isLive(r)===live);
 const stats=[
  ['Total Balance',sees.accounts?money(balance):'Restricted'],['Total Equity','—'],['Floating P/L','—'],
  ['Total Deposits',sees.requests?money(total('Deposit')):'Restricted'],['Total Withdrawals',sees.requests?money(total('Withdrawal')):'Restricted'],['Realized P/L','—'],
  ['Used Margin','—'],['Free Margin','—'],['Margin Level','—'],
  ['Net Funding',sees.requests?money(total('Deposit')-total('Withdrawal')):'Restricted'],
  ['Approved Deposits',sees.requests?String(approved.filter(r=>r.kind==='Deposit').length):'Restricted'],
  ['Approved Withdrawals',sees.requests?String(approved.filter(r=>r.kind==='Withdrawal').length):'Restricted'],
  ['Total Trading Accounts',sees.accounts?String(scopedAccounts.length):'Restricted'],
  ['Approved / Ready Accounts',sees.accounts?String(scopedAccounts.filter(a=>a.status==='Approved'||a.status==='Ready').length):'Restricted'],
  ['Rejected Accounts',sees.accounts?String(scopedAccounts.filter(a=>a.status==='Rejected').length):'Restricted'],
  ['Funding Requests',sees.requests?String(scopedRequests.length):'Restricted'],
  ['Rejected Funding Requests',sees.requests?String(scopedRequests.filter(r=>r.status==='Rejected').length):'Restricted'],
  ['Support Tickets',sees.tickets?String(tickets.length):'Restricted']
 ];
 const member=new Date(client.created);
 const role=client.role!=='client'?(client.role==='admin'?'Admin':'Back Office'):broker?'Introducing Broker':broker===false?'Retail Trader':'Client';
 const table=sees.accounts?<List heads={['Account','Type','Balance','Status']} rows={accounts.map(a=>[<b key="a">{a.label}</b>,isLive(a)?'Live':'Demo',money(Number(a.balance)),a.status==='Reviewed'?'Awaiting approval':a.status||'Ready'])}/>:denied;
 return <div className="modal-backdrop cp-overlay" onClick={close}><div className="modal cp" role="dialog" aria-modal="true" aria-label={'Client profile: '+client.name} onClick={e=>e.stopPropagation()}>
  <header className="cp-head">
   <div className="big-avatar" aria-hidden="true">{Array.from(String(client.name||client.email)).slice(0,2).join('').toUpperCase()}</div>
   <div><h2>{client.name}</h2><p>{client.email}</p>
    <div className="cp-badges">
     <span className={client.status==='active'&&!client.invite_pending?'good':''}>{client.invite_pending?'Invitation pending':client.status}</span>
     <span className={kyc==='Verified'?'good':kyc==='Rejected'?'bad':''}>KYC {kyc}</span>
     <span>{role}</span>
    </div>
    <small>Member since: {Number.isFinite(member.valueOf())?member.toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'—'}</small>
   </div>
   <div className="cp-controls">{actions}<button className="tiny" autoFocus onClick={close}>Close</button></div>
  </header>
  <div className="cp-toolbar">
   <nav className="preview-nav" aria-label="Client details">{['Overview','Trading','Funding','Support',bioTitle,historyTitle].map(t=><button key={t} aria-pressed={tab===t} className={tab===t?'active':''} onClick={()=>setTab(t)}>{t}</button>)}</nav>
   {tab==='Overview'&&(sees.accounts||sees.requests)&&<select aria-label="Balance and funding scope" value={live?'live':'demo'} onChange={e=>setLive(e.target.value==='live')}><option value="live">Live totals</option><option value="demo">Demo totals</option></select>}
  </div>
  {tab==='Overview'&&<>
   <dl className="cp-stats">{stats.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
   <p className="cp-note">{!live&&'Demo funds are virtual. '}Totals include approved funding only. A dash means trading data is unavailable.</p>
  </>}
  {tab==='Trading'&&<>
   <h3>Trading accounts</h3>{table}
   <p className="cp-note">MT4 and MT5 are not connected. See Trading History for imported reports.</p>
  </>}
  {tab===historyTitle&&(access&&client.role==='client'?<TradeHistory id={client.id} accounts={accounts}/>:denied)}
  {tab==='Funding'&&(sees.requests?<List heads={['Request','Type','Amount','Status','Date']} rows={requests.map(r=>[r.kind,isLive(r)?'Live':'Demo',money(Number(r.amount)),r.status,day(r.created)])}/>:denied)}
  {tab==='Support'&&(sees.tickets?<List heads={['Subject','Status','Date','Reply']} rows={tickets.map(t=>[t.subject,t.status,day(t.created),t.reply||'—'])}/>:denied)}
  {tab===bioTitle&&(client.role==='client'?(access?<PersonalBio client={client} reload={reload}/>:denied):<Facts items={[['Full Name',client.name],['Email Address',client.email],['Country & City',[client.country,d.city].filter(Boolean).join(', ')],['Status',client.status]]}/>)}
 </div></div>;
}
