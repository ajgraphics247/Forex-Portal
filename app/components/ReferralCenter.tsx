'use client';
import React,{useEffect,useState} from 'react';
import {Users,Copy,CheckCircle2,Search,Wallet,Clock,Gift,Link2,ChevronLeft,ChevronRight} from 'lucide-react';
import './referral-center.css';
type Row=Record<string,any>;
export const milestoneLabel=(v:string)=>({registration:'Registration approved',kyc:'Registration + KYC approved',live:'KYC + first Live Account approved'} as Row)[v]||'—';
const usd=(c:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(c||0)/100);
const sourceLabel=(s:string)=>({link:'Referral link',profile:'Profile code',legacy:'Existing code',historical:'Historical'} as Row)[s]||s;
const fallback={settings:{enabled:false,milestone:'live',reward_cents:0},total:0,pending:0,approved:0,rejected:0,rows:[]};
const Badge=({value}:{value:string})=><span className={'pill '+(['Approved','Verified','Ready'].includes(value)?'green':value==='Rejected'?'red':'amber')}>{value}</span>;
const Panel=({title,sub,action,children}:{title:string,sub?:string,action?:React.ReactNode,children:React.ReactNode})=><section className="panel referral-panel"><div className="panel-head"><div><h2>{title}</h2>{sub&&<p>{sub}</p>}</div>{action}</div>{children}</section>;
function Summary({data}:{data:Row}){
 const items=[{label:'Total referrals',value:data.total||0,Icon:Users,sub:'Direct referred clients'},{label:'Pending commission',value:usd(data.pending),Icon:Clock,sub:'Awaiting decision'},{label:'Approved commission',value:usd(data.approved),Icon:Wallet,sub:'Recorded, not paid'},{label:'Rejected commission',value:usd(data.rejected),Icon:Gift,sub:'Not payable'}];
 return <div className="ref-summary">{items.map(({label,value,Icon,sub})=><div className="stat ref-stat" key={label}><div className="row-between"><span>{label}</span><div className="stat-icon"><Icon size={20}/></div></div><strong>{value}</strong><small>{sub}</small></div>)}</div>
}
function ReferralTable({rows,admin,busy,onReview}:{rows:Row[],admin:boolean,busy?:boolean,onReview?:(row:Row,status:'Approved'|'Rejected')=>void}){
 const [filter,setFilter]=useState('All'),[search,setSearch]=useState(''),[page,setPage]=useState(0);
 const filtered=rows.filter(r=>(filter==='All'||r.commission_status===filter)&&[r.reference,r.client_name,r.client_email,r.referrer_name,r.referrer_email].filter(Boolean).join(' ').toLowerCase().includes(search.toLowerCase()));
 const size=20,pages=Math.max(1,Math.ceil(filtered.length/size)),current=Math.min(page,pages-1);
 useEffect(()=>{setPage(0)},[filter,search]);
 return <><div className="ref-controls"><div className="search"><Search size={17}/><input aria-label="Search referrals" placeholder={admin?'Search referrer, client or reference':'Search referred clients'} value={search} onChange={e=>setSearch(e.target.value)}/></div><select aria-label="Commission status" className="queue-filter" value={filter} onChange={e=>setFilter(e.target.value)}>{['All','Not earned','Pending','Approved','Rejected'].map(s=><option key={s} value={s}>{s==='All'?'All commissions':s}</option>)}</select></div>
 {!filtered.length?<div className="empty"><div className="empty-icon"><Users size={26}/></div><b>{rows.length?'No matching referrals':'No referrals yet'}</b><p>{rows.length?'Try changing your filters.':admin?'New referred clients will appear here.':'Share your referral link to invite a new client.'}</p></div>:<><div className="tableWrap ref-table-wrap"><table className="table ref-table"><thead><tr>{admin&&<th>Referrer</th>}<th>Referred client</th><th>Source / date</th><th>Registration</th><th>KYC</th><th>Live account</th><th>Commission</th>{admin&&<th>Actions</th>}</tr></thead><tbody>{filtered.slice(current*size,(current+1)*size).map((r,i)=><tr key={r.reference+':'+i}>
 {admin&&<td><b>{r.referrer_name||'Unavailable'}</b><small className="block muted">{r.referrer_email}</small></td>}
 <td><b>{r.client_name||'Unavailable'}</b><small className="block muted">#{r.reference}</small>{admin&&<small className="block muted">{r.client_email}</small>}</td>
 <td><span>{sourceLabel(r.source)}</span><small className="block muted">{String(r.created||'').slice(0,10)}</small></td>
 <td><Badge value={r.registration_status}/></td><td><Badge value={r.kyc_status}/></td><td><Badge value={r.live_status}/></td>
 <td><div className="ref-commission-cell"><b>{r.amount_cents?usd(r.amount_cents):'—'}</b><Badge value={r.commission_status}/>{r.milestone&&<small>{milestoneLabel(r.milestone)}</small>}{r.reason&&<small className="ref-reason">Reason: {r.reason}</small>}</div></td>
 {admin&&<td>{r.commission_status==='Pending'&&r.commission_id?<div className="ref-decisions"><button type="button" className="tiny approve" disabled={busy||!r.eligible} title={r.eligible?'Approve commission':'The recorded eligibility rule is not currently met'} onClick={()=>onReview?.(r,'Approved')}>Approve</button><button type="button" className="tiny reject" disabled={busy} onClick={()=>onReview?.(r,'Rejected')}>Reject</button></div>:'—'}</td>}
 </tr>)}</tbody></table></div><div className="ref-table-footer"><small>{current*size+1}–{Math.min((current+1)*size,filtered.length)} of {filtered.length} records</small><div><button aria-label="Previous page" type="button" className="btn outline" disabled={current===0} onClick={()=>setPage(current-1)}><ChevronLeft size={16}/></button><span>{current+1} / {pages}</span><button aria-label="Next page" type="button" className="btn outline" disabled={current===pages-1} onClick={()=>setPage(current+1)}><ChevronRight size={16}/></button></div></div></>}
 {rows.length>=5000&&<p className="muted">Showing the latest 5,000 available records. Totals include all records.</p>}</>
}
function CopyValue({value,label}:{value:string,label:string}){
 const [copied,setCopied]=useState(false);
 return <label className="ref-copy-label">{label}<div className="ref-copy"><input readOnly aria-label={label} value={value} onFocus={e=>e.target.select()}/><button className="btn blue" type="button" disabled={!value} onClick={async()=>{try{await navigator.clipboard.writeText(value);setCopied(true)}catch{setCopied(false)}}}>{copied?<><CheckCircle2 size={16}/> Copied</>:<><Copy size={16}/> Copy</>}</button></div></label>
}
export function ClientReferrals({data,link,code,referredBy}:{data?:Row,link?:string|null,code:string,referredBy?:string|null}){
 const d=data||fallback,s=d.settings||fallback.settings;
 return <div className="ref-page"><Panel title="Your IB referral link" sub="Approved Introducing Broker · Invite new clients using your unique registration link."><div className="ref-invite-content"><div className="ref-invite-icon"><Link2 size={27}/></div><div className="ref-invite-fields">{link?<CopyValue label="Your referral link" value={link}/>:<p className="muted">A referral link is available to active, email-confirmed client accounts.</p>}<div className="ref-inline-fields"><CopyValue label="Your referral code" value={code}/><div className="ref-referred"><small>IB status</small><b><Badge value="Approved"/></b></div></div></div></div>
 <div className="ref-program-note"><span className={'pill '+(s.enabled?'green':'amber')}>{s.enabled?'Commission program enabled':'Commission program paused'}</span>{s.enabled&&<div><b>{usd(s.reward_cents)} per qualifying referral</b><span>{milestoneLabel(s.milestone)}</span></div>}<p>Commission rewards require review. No automatic payments or trading-balance credits.</p></div></Panel>
 <Summary data={d}/><Panel title="Referred clients" sub="Track your direct referrals and their registration, KYC and live-account progress."><ReferralTable rows={d.rows||[]} admin={false}/></Panel></div>
}
function SettingsForm({settings,busy,onSave}:{settings:Row,busy:boolean,onSave:(data:Row)=>void}){
 const [enabled,setEnabled]=useState(Boolean(settings.enabled)),[milestone,setMilestone]=useState(settings.milestone||'live'),[reward,setReward]=useState((Number(settings.reward_cents||0)/100).toFixed(2));
 return <form className="form ref-settings-form" onSubmit={e=>{e.preventDefault();onSave({enabled,milestone,reward})}}>
 <label className="ref-enable"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/><span><b>Enable referral commissions</b><small>Attribution and sharing still work when rewards are paused.</small></span></label>
 <div className="ref-settings-grid"><label>Qualification milestone<select value={milestone} onChange={e=>setMilestone(e.target.value)}>{['registration','kyc','live'].map(m=><option key={m} value={m}>{milestoneLabel(m)}</option>)}</select></label><label>Fixed reward per qualified client (USD)<input required type="number" min={enabled?'0.01':'0'} max="100000" step="0.01" value={reward} onChange={e=>setReward(e.target.value)}/></label></div>
 <p className="muted ref-settings-help">One commission per referred client. Changes affect newly qualified rewards; amounts already in the ledger remain unchanged.</p><button className="btn blue ref-save" type="submit" disabled={busy}>Save commission settings</button></form>
}
export function AdminReferrals({data,busy,onSave,onReview,onReconcile}:{data?:Row,busy:boolean,onSave:(data:Row)=>void,onReview:(row:Row,status:'Approved'|'Rejected')=>void,onReconcile:()=>void}){
 const d=data||fallback,s=d.settings||fallback.settings;
 return <div className="ref-page"><Panel title="Commission settings" sub="Configure when a referred client qualifies and the USD reward. No real payouts are connected." action={<span className={'pill '+(s.enabled?'green':'amber')}>{s.enabled?'Enabled':'Paused'}</span>}>
 <SettingsForm key={JSON.stringify(s)} settings={s} busy={busy} onSave={onSave}/></Panel><Summary data={d}/>
 <Panel title="Referral and commission ledger" sub="Review referral relationships, qualification and commission decisions." action={<button className="btn outline" disabled={busy||!s.enabled} onClick={onReconcile}>Generate eligible commissions</button>}><ReferralTable rows={d.rows||[]} admin busy={busy} onReview={onReview}/></Panel></div>
}

export function IBApplication({data,busy,onApply}:{data?:Row,busy:boolean,onApply:(plan:string)=>void}){
 const [plan,setPlan]=useState(''),status=data?.status||'Not applied';
 return <div className="ref-page"><Panel title="Introducing Broker program" sub="Apply for IB approval to invite clients and participate in the referral commission program." action={<Badge value={status}/>}>
 <div className="ib-intro"><div className="ref-invite-icon"><Users size={27}/></div><div><h3>Become an Introducing Broker</h3><p>Once approved, you'll receive a personal link to invite new clients, track their qualification and view your commission ledger.</p></div></div>
 {status==='Pending'?<div className="notice">Your application is waiting for review. You'll receive a notification when a decision is made.</div>:status==='Approved'?<div className="notice">Your IB account is currently unavailable. Please verify your account status or contact support.</div>:<>
 {status==='Rejected'&&<div className="ref-ib-rejection"><b>Application rejected</b><p>{data?.reason||'Please contact support for details.'}</p></div>}
 {data?.can_apply?<form className="form ref-settings-form" onSubmit={e=>{e.preventDefault();onApply(plan);}}><label>How do you plan to introduce new clients?<textarea required minLength={10} maxLength={1000} rows={5} placeholder="Tell us about your audience, promotional channels and approach." value={plan} onChange={e=>setPlan(e.target.value)}/></label><small className="muted">{plan.length}/1000 · Share only business information. Do not include sensitive personal data.</small><button type="submit" className="btn blue ref-save" disabled={busy||plan.trim().length<10}>{status==='Rejected'?'Submit new IB application':'Apply to become an IB'}</button></form>:<div className="notice">Complete email and registration verification before submitting an IB application.</div>}
 </>}
 </Panel></div>
}

export function IBQueue({rows,busy,onReview,clientName}:{clientName:(id:string,name:string)=>React.ReactNode,rows:Row[],busy:boolean,onReview:(r:Row,status:'Approved'|'Rejected')=>void}){
 const [filter,setFilter]=useState('Pending'),[search,setSearch]=useState(''),[page,setPage]=useState(0),[openId,setOpenId]=useState('');
 const opened=rows.find(r=>r.id===openId);
 useEffect(()=>{if(!openId)return;const onKey=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpenId('')};addEventListener('keydown',onKey);return()=>removeEventListener('keydown',onKey)},[openId]);
 const matches=rows.filter(r=>(filter==='All'||r.status===filter)&&[r.name,r.email,r.referral_code].filter(Boolean).join(' ').toLowerCase().includes(search.toLowerCase()));
 const pages=Math.max(1,Math.ceil(matches.length/20)),current=Math.min(page,pages-1);
 useEffect(()=>{setPage(0)},[filter,search]);
 return <div className="ref-page"><div className="ref-summary ib-summary">{['Pending','Approved','Rejected'].map(status=><button key={status} type="button" className={'stat ib-stat '+(filter===status?'ib-active':'')} onClick={()=>setFilter(status)}><span>{status} IB requests</span><strong>{rows.filter(r=>r.status===status).length}</strong></button>)}</div>
 <Panel title="IB applications" sub="Review applicant details and approve eligible clients to issue a unique referral code."><div className="ref-controls"><div className="search"><Search size={17}/><input aria-label="Search IB applications" placeholder="Search name, email or code" value={search} onChange={e=>setSearch(e.target.value)}/></div><select aria-label="IB application status" className="queue-filter" value={filter} onChange={e=>setFilter(e.target.value)}>{['Pending','Approved','Rejected','All'].map(v=><option key={v}>{v}</option>)}</select></div>
 {!matches.length?<div className="empty"><div className="empty-icon"><Users size={26}/></div><b>No matching IB applications</b><p>Applications appear here once clients submit a request.</p></div>:<><div className="tableWrap ref-table-wrap"><table className="table ref-table"><thead><tr><th>Client</th><th>Application</th><th>Submitted</th><th>Status</th><th>Referral code</th><th>Actions</th></tr></thead><tbody>{matches.slice(current*20,(current+1)*20).map(r=><tr key={r.id}><td>{clientName(r.user_id,r.name)}<small className="block muted">{r.email}</small><small className="block muted">{r.country}</small></td><td><button type="button" className="tiny" aria-haspopup="dialog" onClick={()=>setOpenId(r.id)}>View application</button></td><td>{String(r.created||'').slice(0,10)}</td><td><Badge value={r.status}/>{r.reason&&<small className="block ref-reason">Reason: {r.reason}</small>}</td><td>{r.referral_code?<b className="ib-code">{r.referral_code}</b>:'—'}</td><td>{r.status==='Pending'?<div className="ref-decisions"><button type="button" className="tiny approve" disabled={busy||!r.eligible} onClick={()=>onReview(r,'Approved')}>Approve</button><button type="button" className="tiny reject" disabled={busy} onClick={()=>onReview(r,'Rejected')}>Reject</button></div>:'—'}</td></tr>)}</tbody></table></div><div className="ref-table-footer"><small>{current*20+1}–{Math.min((current+1)*20,matches.length)} of {matches.length} applications</small><div><button type="button" className="btn outline" disabled={current===0} aria-label="Previous page" onClick={()=>setPage(current-1)}><ChevronLeft size={16}/></button><span>{current+1} / {pages}</span><button type="button" className="btn outline" disabled={current===pages-1} aria-label="Next page" onClick={()=>setPage(current+1)}><ChevronRight size={16}/></button></div></div></>}
 </Panel>
 {opened&&<div className="modal-backdrop" onClick={()=>setOpenId('')}><div className="modal" role="dialog" aria-modal="true" aria-label={'IB application from '+opened.name} onClick={e=>e.stopPropagation()}>
  <div className="panel-head"><h2>IB application</h2><button type="button" className="tiny" autoFocus onClick={()=>setOpenId('')}>Close</button></div>
  <p><b>{opened.name}</b><small className="block muted">{opened.email}</small><small className="block muted">{opened.country}</small></p>
  <p className="muted">Submitted {String(opened.created||'').slice(0,10)} <Badge value={opened.status}/></p>
  <p style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{opened.plan}</p>
  {opened.reason&&<p className="ref-reason">Rejection reason: {opened.reason}</p>}
 </div></div>}
 </div>
}
