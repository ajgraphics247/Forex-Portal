'use client';
import React,{useEffect,useState} from 'react';
import './client-profile.css';

type Row=Record<string,any>;
type Props={client:Row,accounts:Row[],requests:Row[],tickets:Row[],kyc:string,sees:{accounts:boolean,requests:boolean,tickets:boolean},close:()=>void,actions:React.ReactNode};
const money=(cents:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const day=(v:unknown)=>String(v||'').slice(0,10)||'—';
const isLive=(r:Row)=>r.account_type==='live';
const denied=<p className="cp-note">Your role does not include access to this information.</p>;
const Facts=({items}:{items:[string,React.ReactNode][]})=><dl className="cp-facts">{items.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v||'Not provided'}</dd></div>)}</dl>;
const List=({heads,rows}:{heads:string[],rows:React.ReactNode[][]})=>rows.length?<div className="tableWrap"><table className="table"><thead><tr>{heads.map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{r.map((c,j)=><td key={j}>{c}</td>)}</tr>)}</tbody></table></div>:<p className="cp-note">No records yet.</p>;

export default function ClientProfile({client,accounts,requests,tickets,kyc,sees,close,actions}:Props){
 const [tab,setTab]=useState('Overview');
 useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')close()};addEventListener('keydown',onKey);return()=>removeEventListener('keydown',onKey)},[close]);
 const d=client.details||{};
 // Same rule as the read-only preview: unassigned approved requests adjust the demo balance.
 const demo=accounts.filter(a=>!isLive(a)).reduce((n,a)=>n+Number(a.balance),0)+requests.filter(r=>!isLive(r)&&r.status==='Approved'&&!r.account_id).reduce((n,r)=>n+(r.kind==='Deposit'?1:-1)*Number(r.amount),0);
 const live=accounts.filter(isLive);
 return <div className="modal-backdrop" onClick={close}><div className="modal cp" role="dialog" aria-modal="true" aria-label={'Client profile: '+client.name} onClick={e=>e.stopPropagation()}>
  <header className="cp-head"><div className="big-avatar">{client.name.slice(0,2).toUpperCase()}</div><div><h2>{client.name}</h2><p>{client.email}</p><p>Account: <b>{client.invite_pending?'Invitation pending':client.status}</b>, KYC: <b>{kyc}</b></p></div><button className="tiny" autoFocus onClick={close}>Close</button></header>
  <nav className="preview-nav">{['Overview','Trading','Funding','Support','Bio'].map(t=><button key={t} className={tab===t?'active':''} onClick={()=>setTab(t)}>{t}</button>)}</nav>
  {tab==='Overview'&&<>
   <Facts items={[['Demo balance (virtual)',sees.accounts?money(demo):'No access'],['Live balance',sees.accounts?money(0)+' (not funded)':'No access'],['Live accounts approved',sees.accounts?String(live.filter(a=>a.status==='Approved').length):'No access'],['Pending requests',sees.requests?String(requests.filter(r=>r.status==='Pending').length):'No access'],['Open tickets',sees.tickets?String(tickets.filter(t=>t.status==='Open').length):'No access'],['Registered',day(client.created)]]}/>
   <h3>Trading accounts</h3>{sees.accounts?<List heads={['Account','Type','Balance','Status']} rows={accounts.map(a=>[<b key="a">{a.label}</b>,isLive(a)?'Live':'Demo',money(isLive(a)?0:Number(a.balance)),a.status==='Reviewed'?'Awaiting approval':a.status||'Ready'])}/>:denied}
   {actions}
  </>}
  {tab==='Trading'&&<>
   <p className="cp-note" role="note"><b>Not real data.</b> MT4 and MT5 are not connected yet, so trades, equity, profit and loss are blank.</p>
   <Facts items={[['Open trades','—'],['Closed trades','—'],['Equity','—'],['Total profit','—'],['Total loss','—'],['Net profit / loss','—']]}/>
  </>}
  {tab==='Funding'&&(sees.requests?<List heads={['Request','Type','Amount','Status','Date']} rows={requests.map(r=>[r.kind,isLive(r)?'Live':'Demo',money(Number(r.amount)),r.status,day(r.created)])}/>:denied)}
  {tab==='Support'&&(sees.tickets?<List heads={['Subject','Status','Date','Reply']} rows={tickets.map(t=>[t.subject,t.status,day(t.created),t.reply||'—'])}/>:denied)}
  {tab==='Bio'&&<Facts items={[['Full name',client.name],['Email',client.email],['Phone',d.phone],['Country',client.country],['City',d.city],['State / province',d.state_region],['Postal code',d.postal_code],['Street address',d.address_line],['Email verified',client.email_verified?'Yes':'No'],['Registration',client.registration_status]]}/>}
 </div></div>;
}
