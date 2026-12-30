'use client';
import React,{useState} from 'react';
import {CheckCircle2,Mail,Save,ShieldCheck,LockKeyhole,Server,Copy,Info} from 'lucide-react';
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
type IntegrationCategory='platform'|'mail'|'payments'|'analytics';
export const integrationDefs:Record<IntegrationCategory,{title:string,description:string,fields:{key:string,label:string,placeholder:string}[],hint:string,secret:string}>={
 platform:{title:'Platform integration',description:'Store the trading platform connection configuration. No broker connection or execution is enabled.',fields:[{key:'endpoint',label:'API endpoint (HTTPS)',placeholder:'https://api.example.com'},{key:'server',label:'Trading server',placeholder:'Broker server identifier'},{key:'account_id',label:'Integration account ID',placeholder:'Nonsecret account identifier'}],hint:'Configure a supported broker/MT4/MT5/cTrader connector after selecting your platform. Test on a demo server before activation.',secret:'Trading platform credentials remain server-only; do not enter them here.'},
 mail:{title:'Mail server integration',description:'Save your intended SMTP configuration. Authentication invitations use the SMTP service configured directly in Supabase.',fields:[{key:'host',label:'SMTP host',placeholder:'smtp.example.com'},{key:'port',label:'Port',placeholder:'587'},{key:'security',label:'Security',placeholder:'STARTTLS / TLS'},{key:'sender_name',label:'Sender name',placeholder:'AJ Portal'},{key:'sender_email',label:'Sender email',placeholder:'support@example.com'},{key:'username',label:'SMTP username',placeholder:'Nonsecret username'}],hint:'Enable Auth → SMTP Settings in your Supabase project and configure the same credentials for invitation delivery. Transactional email outbox delivery requires a separate sender.',secret:'Enter your SMTP password only in Supabase Auth settings, never in this form.'},
 payments:{title:'Payment integration',description:'Save payment provider settings. Deposits and withdrawals remain inquiries or simulations.',fields:[{key:'endpoint',label:'API endpoint (HTTPS)',placeholder:'https://api.example.com'},{key:'merchant_id',label:'Merchant identifier',placeholder:'Public merchant account ID'},{key:'currency',label:'Settlement currency',placeholder:'USD'}],hint:'Choose a provider approved for your business and market. A payment adapter, webhooks, reconciliation and security testing are required before real funds can move.',secret:'Payment API keys, signing secrets and account credentials must remain server-only.'},
 analytics:{title:'Analytics integration',description:'Save your analytics provider configuration. Tracking is not activated.',fields:[{key:'endpoint',label:'Provider endpoint (HTTPS)',placeholder:'https://analytics.example.com'},{key:'measurement_id',label:'Site / measurement ID',placeholder:'Public measurement identifier'}],hint:'Connect a selected analytics SDK and consent controls before sending any analytics events. Never send client financial or KYC information.',secret:'Private analytics keys must remain server-only.'}
};
export function StaffPermissionEditor({person,initial,busy,onSave,onCancel}:{person:Row,initial:string[],busy:boolean,onSave:(permissions:string[])=>void,onCancel:()=>void}){
 const [selected,setSelected]=useState<string[]>(initial);
 return <div className="permission-editor"><div className="settings-person"><strong>{person.name}</strong><span>{person.email}</span></div><p className="muted">Select only the controls this dedicated staff member needs. No Admin permissions are included.</p><div className="permission-list">{staffPermissions.map(p=><label key={p.key} className={'permission-choice '+(selected.includes(p.key)?'chosen':'')}><input type="checkbox" checked={selected.includes(p.key)} disabled={busy} onChange={e=>setSelected(v=>e.target.checked?[...v,p.key]:v.filter(x=>x!==p.key))}/><span><b>{p.label}</b><small>{p.desc}</small></span></label>)}</div><div className="settings-actions"><button className="btn outline" disabled={busy} onClick={onCancel}>Cancel</button><button className="btn blue" disabled={!selected.length||busy} onClick={()=>onSave(selected)}><ShieldCheck size={17}/> Save permissions ({selected.length})</button></div></div>
}
export function EmailTemplateEditor({templates,busy,onSave}:{templates:Row[],busy:boolean,onSave:(data:Row)=>void}){
 const [selected,setSelected]=useState(templates[0]?.code||'');
 const active=templates.find(t=>t.code===selected)||templates[0];
 if(!active)return <div className="notice">No templates found. Apply the new database migration.</div>;
 return <div className="settings-split"><div className="settings-list">{templates.map(t=><button key={t.code} className={t.code===active.code?'selected-template':''} onClick={()=>setSelected(t.code)}><Mail size={17}/><span><b>{t.title}</b><small>{t.enabled?'Enabled':'Disabled'}</small></span></button>)}</div><TemplateForm key={active.code+'-'+active.updated} template={active} busy={busy} onSave={onSave}/></div>
}
function TemplateForm({template,busy,onSave}:{template:Row,busy:boolean,onSave:(data:Row)=>void}){
 const [subject,setSubject]=useState<string>(template.subject),[body,setBody]=useState<string>(template.body),[enabled,setEnabled]=useState(Boolean(template.enabled));
 const preview=(v:string)=>v.replaceAll('{{portal_name}}','AJ Portal').replaceAll('{{client_name}}','Sample Client').replaceAll('{{account_name}}','Live USD account').replaceAll('{{account_type}}','live');
 return <form className="settings-form" onSubmit={e=>{e.preventDefault();onSave({code:template.code,subject,body,enabled})}}><div className="row-between"><h3>{template.title}</h3><label className="settings-check"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/> Enabled</label></div><label>Subject<input value={subject} onChange={e=>setSubject(e.target.value)} maxLength={180} required/></label><label>Email message<textarea value={body} onChange={e=>setBody(e.target.value)} rows={8} maxLength={6000} required/></label><div className="settings-vars">{['{{client_name}}','{{account_name}}','{{account_type}}','{{portal_name}}'].map(v=><button key={v} type="button" onClick={()=>setBody(b=>b+v)}>{v}</button>)}</div><div className="email-preview"><span>Sample preview</span><h4>{preview(subject)}</h4><p>{preview(body)}</p></div><button className="btn blue" type="submit" disabled={busy}><Save size={17}/> Save template</button></form>
}
export function IntegrationEditor({category,record,busy,onSave}:{category:IntegrationCategory,record?:Row,busy:boolean,onSave:(data:Row)=>void}){
 const def=integrationDefs[category];
 const [provider,setProvider]=useState(record?.provider||''),[settings,setSettings]=useState<Row>(record?.settings||{});
 return <form className="settings-form" style={{maxWidth:720}} onSubmit={e=>{e.preventDefault();onSave({category,provider,settings:Object.fromEntries(def.fields.map(f=>[f.key,String(settings[f.key]||'')]))})}}>
 <div className="integration-state"><Server size={23}/><div><b>{record?.provider?'Configuration saved':'Not configured'}</b><p>Connection not activated or tested.</p></div></div>
 <label>Provider name<input value={provider} onChange={e=>setProvider(e.target.value)} maxLength={80} placeholder={category==='platform'?'MT5, MT4, cTrader or custom':category==='mail'?'SMTP provider':category==='payments'?'Payment provider':'Analytics provider'}/></label>
 <div className="settings-fields">{def.fields.map(f=><label key={f.key}>{f.label}<input value={settings[f.key]||''} onChange={e=>setSettings(v=>({...v,[f.key]:e.target.value}))} maxLength={200} placeholder={f.placeholder}/></label>)}</div>
 <div className="notice settings-note"><LockKeyhole size={18}/>{def.secret}</div><div className="notice settings-note"><Info size={18}/>{def.hint}</div><button type="submit" className="btn blue" disabled={busy}><Save size={17}/> Save configuration</button></form>
}
