'use client';
import React,{useRef,useState} from 'react';
import './admin-settings.css';
import {Mail,Save,ShieldCheck,LockKeyhole,Server,Info} from 'lucide-react';
type Row=Record<string,any>;
export const staffPermissions=[
 {key:'client_view',label:'Client directory & preview',desc:'Read client profiles, accounts, wallets, tickets and KYC status (no document files).'},
 {key:'client_create',label:'Create clients',desc:'Invite a new client with their own email and password setup.'},
 {key:'account_create',label:'Create trading accounts',desc:'Link new Live applications or Demo accounts to an existing client.'},
 {key:'account_review',label:'Live account approvals',desc:'Approve or reject Live applications after KYC verification.'},
 {key:'kyc_review',label:'KYC verification',desc:'Access private submitted documents and approve or reject them.'},
 {key:'funding_review',label:'Funding requests',desc:'Review demo requests and live inquiries; no actual payments.'},
 {key:'support_manage',label:'Support management',desc:'Read and reply to client support tickets.'},
 {key:'signals_manage',label:'Manage demo signals',desc:'Create or remove educational signals.'}
] as const;
export const permissionLabel=(key:string)=>staffPermissions.find(p=>p.key===key)?.label||key;
type IntegrationCategory='platform'|'payments'|'analytics';
export const integrationDefs:Record<IntegrationCategory,{title:string,description:string,fields:{key:string,label:string,placeholder:string}[],hint:string,secret:string}>={
 platform:{title:'Platform integration',description:'Store the trading platform connection configuration. No broker connection or execution is enabled.',fields:[{key:'endpoint',label:'API endpoint (HTTPS)',placeholder:'https://api.example.com'},{key:'server',label:'Trading server',placeholder:'Broker server identifier'},{key:'account_id',label:'Integration account ID',placeholder:'Nonsecret account identifier'}],hint:'Configure a supported broker/MT4/MT5/cTrader connector after selecting your platform. Test on a demo server before activation.',secret:'Trading platform credentials remain server-only; do not enter them here.'},
 payments:{title:'Payment integration',description:'Save payment provider settings. Deposits and withdrawals remain inquiries or simulations.',fields:[{key:'endpoint',label:'API endpoint (HTTPS)',placeholder:'https://api.example.com'},{key:'merchant_id',label:'Merchant identifier',placeholder:'Public merchant account ID'},{key:'currency',label:'Settlement currency',placeholder:'USD'}],hint:'Choose a provider approved for your business and market. A payment adapter, webhooks, reconciliation and security testing are required before real funds can move.',secret:'Payment API keys, signing secrets and account credentials must remain server-only.'},
 analytics:{title:'Analytics integration',description:'Save your analytics provider configuration. Tracking is not activated.',fields:[{key:'endpoint',label:'Provider endpoint (HTTPS)',placeholder:'https://analytics.example.com'},{key:'measurement_id',label:'Site / measurement ID',placeholder:'Public measurement identifier'}],hint:'Connect a selected analytics SDK and consent controls before sending any analytics events. Never send client financial or KYC information.',secret:'Private analytics keys must remain server-only.'}
};
export function StaffPermissionEditor({person,initial,busy,onSave,onCancel}:{person:Row,initial:string[],busy:boolean,onSave:(permissions:string[])=>void,onCancel:()=>void}){
 const [selected,setSelected]=useState<string[]>(initial);
 return <div className="permission-editor"><div className="settings-person"><strong>{person.name}</strong><span>{person.email}</span></div><p className="muted">Select only the controls this dedicated staff member needs. No Admin permissions are included.</p><div className="permission-list">{staffPermissions.map(p=><label key={p.key} className={'permission-choice '+(selected.includes(p.key)?'chosen':'')}><input type="checkbox" checked={selected.includes(p.key)} disabled={busy} onChange={e=>setSelected(v=>e.target.checked?[...v,p.key]:v.filter(x=>x!==p.key))}/><span><b>{p.label}</b><small>{p.desc}</small></span></label>)}</div><div className="settings-actions"><button className="btn outline" disabled={busy} onClick={onCancel}>Cancel</button><button className="btn blue" disabled={!selected.length||busy} onClick={()=>onSave(selected)}><ShieldCheck size={17}/> Save permissions ({selected.length})</button></div></div>
}
const templateOrder=['welcome','live_created','demo_created','live_approved','live_rejected','kyc_verified','kyc_rejected'];
const variables=['{{client_name}}','{{account_name}}','{{account_type}}','{{portal_name}}'];
export function EmailTemplateEditor({templates,busy,onSave}:{templates:Row[],busy:boolean,onSave:(data:Row)=>void}){
 const sorted=[...templates].sort((a,b)=>{
  const rank=(code:string)=>templateOrder.includes(code)?templateOrder.indexOf(code):templateOrder.length;
  return rank(a.code)-rank(b.code)||String(a.title).localeCompare(String(b.title));
 });
 const [selected,setSelected]=useState(sorted[0]?.code||'');
 const active=sorted.find(t=>t.code===selected)||sorted[0];
 if(!active)return <div className="notice">No templates found. Apply the new database migration.</div>;
 return <div className="settings-split">
  <nav className="settings-list" aria-label="Email templates">
   {sorted.map(t=><button key={t.code} type="button" disabled={busy} aria-current={t.code===active.code?'true':undefined} className={t.code===active.code?'selected-template':''} onClick={()=>setSelected(t.code)}>
    <Mail size={18}/><span><b>{t.title}</b><small className={t.enabled?'template-enabled':''}>{t.enabled?'Enabled':'Disabled'}</small></span>
   </button>)}
  </nav>
  <TemplateForm key={active.code+'-'+active.updated} template={active} busy={busy} onSave={onSave}/>
 </div>
}
function TemplateForm({template,busy,onSave}:{template:Row,busy:boolean,onSave:(data:Row)=>void}){
 const [subject,setSubject]=useState<string>(template.subject),[body,setBody]=useState<string>(template.body),[enabled,setEnabled]=useState(Boolean(template.enabled));
 const subjectRef=useRef<HTMLInputElement>(null),bodyRef=useRef<HTMLTextAreaElement>(null);
 const lastField=useRef<'subject'|'body'>('body');
 const accountType=template.code==='demo_created'?'demo':'live';
 const preview=(v:string)=>v.replaceAll('{{portal_name}}','AJ Portal').replaceAll('{{client_name}}','Sample Client').replaceAll('{{account_name}}',accountType==='demo'?'Practice USD account':'Live USD account').replaceAll('{{account_type}}',accountType);
 function insertVariable(variable:string){
  const isSubject=lastField.current==='subject',field=isSubject?subjectRef.current:bodyRef.current;
  const current=isSubject?subject:body;
  const start=field?.selectionStart??current.length,end=field?.selectionEnd??start;
  const next=current.slice(0,start)+variable+current.slice(end);
  if(next.length>(isSubject?180:6000))return;
  (isSubject?setSubject:setBody)(next);
  requestAnimationFrame(()=>{field?.focus();field?.setSelectionRange(start+variable.length,start+variable.length)});
 }
 const changed=subject!==template.subject||body!==template.body||enabled!==Boolean(template.enabled);
 return <form className="settings-form" onSubmit={e=>{e.preventDefault();onSave({code:template.code,subject,body,enabled})}}>
  <div className="settings-form-head"><h3>{template.title}</h3><label className="settings-check"><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>setEnabled(e.target.checked)}/> Enabled</label></div>
  <label>Subject<input ref={subjectRef} value={subject} onFocus={()=>{lastField.current='subject'}} onChange={e=>setSubject(e.target.value)} maxLength={180} required disabled={busy}/></label>
  <label>Email message<textarea ref={bodyRef} value={body} onFocus={()=>{lastField.current='body'}} onChange={e=>setBody(e.target.value)} rows={7} maxLength={6000} required disabled={busy}/></label>
  <div><p className="settings-vars-caption">Insert a variable into the last selected field</p><div className="settings-vars">{variables.map(v=><button key={v} type="button" disabled={busy} onClick={()=>insertVariable(v)}>{v}</button>)}</div></div>
  <div className="email-preview"><span>Sample preview</span><h4>{preview(subject)}</h4><p>{preview(body)}</p></div>
  <div className="settings-footer">{changed&&<button type="button" className="btn outline" disabled={busy} onClick={()=>{setSubject(template.subject);setBody(template.body);setEnabled(Boolean(template.enabled))}}>Reset changes</button>}<button className="btn blue" type="submit" disabled={busy||!changed||!subject.trim()||!body.trim()}><Save size={17}/> {busy?'Saving…':'Save template'}</button></div>
 </form>
}
export function IntegrationEditor({category,record,busy,onSave}:{category:IntegrationCategory,record?:Row,busy:boolean,onSave:(data:Row)=>void}){
 const def=integrationDefs[category];
 const [provider,setProvider]=useState(record?.provider||''),[settings,setSettings]=useState<Row>(record?.settings||{});
 return <form className="settings-form" style={{maxWidth:720}} onSubmit={e=>{e.preventDefault();onSave({category,provider,settings:Object.fromEntries(def.fields.map(f=>[f.key,String(settings[f.key]||'')]))})}}>
 <div className="integration-state"><Server size={23}/><div><b>{record?.provider?'Configuration saved':'Not configured'}</b><p>Connection not activated or tested.</p></div></div>
 <label>Provider name<input value={provider} onChange={e=>setProvider(e.target.value)} maxLength={80} placeholder={category==='platform'?'MT5, MT4, cTrader or custom':category==='payments'?'Payment provider':'Analytics provider'}/></label>
 <div className="settings-fields">{def.fields.map(f=><label key={f.key}>{f.label}<input value={settings[f.key]||''} onChange={e=>setSettings(v=>({...v,[f.key]:e.target.value}))} maxLength={200} placeholder={f.placeholder}/></label>)}</div>
 <div className="notice settings-note"><LockKeyhole size={18}/>{def.secret}</div><div className="notice settings-note"><Info size={18}/>{def.hint}</div><button type="submit" className="btn blue" disabled={busy}><Save size={17}/> Save configuration</button></form>
}


export function SmtpSettings({status,busy,onTest,onProcess}:{status?:Row,busy:boolean,onTest:()=>void,onProcess:()=>void}){
 const configured=Boolean(status?.ready),enabled=Boolean(status?.enabled);
 return <div className="settings-form" style={{maxWidth:850}}>
  <div className="integration-state"><Server size={25}/><div><b>{configured?(enabled?'Automatic delivery enabled':'SMTP configured — delivery paused'):'SMTP not configured'}</b><p>{configured?'Send a test email to verify the connection. SMTP acceptance does not guarantee inbox delivery.':'Add the missing server-side environment variables in Vercel and redeploy.'}</p></div></div>
  <div className="settings-fields">
   <label>SMTP host<input readOnly value={status?.host||'Not set'}/></label>
   <label>SMTP port<input readOnly value={status?.port||587}/></label>
   <label>Encryption<input readOnly value={status?.port===465?'TLS (465)':'STARTTLS (587)'}/></label>
   <label>Sender name<input readOnly value={status?.fromName||'AJ Portal'}/></label>
   <label>Sender email<input readOnly value={status?.fromEmail||'Not set'}/></label>
   <label>Recovery scheduler<input readOnly value={status?.cronConfigured?'Secret configured':'CRON_SECRET missing'}/></label>
  </div>
  {!configured&&<div className="notice settings-note"><Info size={18}/><span>Missing or invalid: {(status?.missing||['SMTP configuration']).join(', ')}</span></div>}
  <div className="notice settings-note"><LockKeyhole size={18}/><span>SMTP username and password are configured only in Vercel → Settings → Environment Variables. They are never returned to this interface.</span></div>
  <div className="notice settings-note"><Info size={18}/><span>Welcome, trading account and KYC notifications use this SMTP connection. Email verification and invitations still use Supabase Auth SMTP. New client notifications wait until email confirmation and invitation setup are complete.</span></div>
  <div className="smtp-actions"><button type="button" className="btn blue" disabled={busy||!configured} onClick={onTest}><Mail size={17}/> Send test to my email</button><button type="button" className="btn outline" disabled={busy||!configured||!enabled} onClick={onProcess}>Process queued emails</button></div>
  <p className="muted">The test is sent to your verified administrator email. Automatic delivery starts after setting SMTP_ENABLED=true and redeploying.</p>
 </div>
}
