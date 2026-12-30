'use client';
import React,{useRef,useState} from 'react';
import './admin-settings.css';
import {Mail,Save,ShieldCheck,LockKeyhole,Server,Info,Plus} from 'lucide-react';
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
export const adminControls=[
 {key:'user_management',label:'User management',desc:'Suspend or reactivate client sign-in.'},
 {key:'staff_access',label:'Back Office access',desc:'Give, edit or remove Back Office staff access.'},
 {key:'email_templates',label:'Email templates',desc:'Edit and test client emails.'},
 {key:'email_outbox',label:'Email outbox',desc:'Review, process and retry queued emails.'},
 {key:'platform',label:'Platform integration',desc:'Save trading platform settings.'},
 {key:'mail_server',label:'Mail server',desc:'Change and test the SMTP connection.'},
 {key:'payments',label:'Payment integration',desc:'Manage payment methods and provider settings.'},
 {key:'analytics',label:'Analytics integration',desc:'Save analytics provider settings.'},
 {key:'audit_log',label:'Audit log',desc:'Read the record of staff and admin actions.'}
];
function ControlList({title,items,selected,busy,onChange}:{title:string,items:{key:string,label:string,desc:string}[],selected:string[],busy:boolean,onChange:(v:string[])=>void}){
 return <><h4 style={{margin:0}}>{title}</h4>
  <label className="permission-all"><input type="checkbox" disabled={busy} checked={selected.length===items.length} onChange={e=>onChange(e.target.checked?items.map(p=>p.key):[])}/><span>Select all {title}</span></label>
  <div className="permission-list" style={{maxHeight:'none',overflow:'visible'}}>{items.map(p=><label key={p.key} className={'permission-choice '+(selected.includes(p.key)?'chosen':'')}><input type="checkbox" checked={selected.includes(p.key)} disabled={busy} onChange={e=>onChange(e.target.checked?[...selected,p.key]:selected.filter(x=>x!==p.key))}/><span><b>{p.label}</b><small>{p.desc}</small></span></label>)}</div></>
}
export function StaffPermissionEditor({person,initial,limits,canAdmin,busy,onSave,onSaveAdmin,onCancel}:{person:Row,initial:string[],limits?:Row,canAdmin:boolean,busy:boolean,onSave:(permissions:string[])=>void,onSaveAdmin:(sections:string[],permissions:string[])=>void,onCancel:()=>void}){
 const everyAdmin=adminControls.map(p=>p.key),everyStaff=staffPermissions.map(p=>p.key),isAdmin=person.role==='admin';
 const [sections,setSections]=useState<string[]>(isAdmin?(limits?.sections||everyAdmin):[]);
 const [selected,setSelected]=useState<string[]>(isAdmin?(limits?.permissions||everyStaff):initial);
 const everything=sections.length===everyAdmin.length&&selected.length===everyStaff.length;
 const admin=sections.length>0;
 return <div className="permission-editor"><div className="settings-person"><strong>{person.name}</strong><span>{person.email}</span></div>
  {canAdmin&&<><label className="permission-all"><input type="checkbox" disabled={busy} checked={everything} onChange={e=>{setSections(e.target.checked?everyAdmin:[]);setSelected(e.target.checked?everyStaff:[])}}/><span><b>All access to both portals</b></span></label>
  <ControlList title="Admin controls" items={adminControls} selected={sections} busy={busy} onChange={setSections}/></>}
  <ControlList title="Back Office controls" items={staffPermissions} selected={selected} busy={busy} onChange={setSelected}/>
  <div className="settings-actions"><button className="btn outline" disabled={busy} onClick={onCancel}>Cancel</button><button className="btn blue" disabled={busy||(!admin&&!selected.length)} onClick={()=>admin?onSaveAdmin(sections,selected):onSave(selected)}><ShieldCheck size={17}/> Save permissions ({sections.length+selected.length})</button></div></div>
}
export {EmailTemplateEditor} from './EmailEditor';
export function IntegrationEditor({category,record,busy,onSave}:{category:IntegrationCategory,record?:Row,busy:boolean,onSave:(data:Row)=>void}){
 const def=integrationDefs[category];
 const [provider,setProvider]=useState(record?.provider||''),[settings,setSettings]=useState<Row>(record?.settings||{});
 return <form className="settings-form" style={{maxWidth:720}} onSubmit={e=>{e.preventDefault();onSave({category,provider,settings:Object.fromEntries(def.fields.map(f=>[f.key,String(settings[f.key]||'')]))})}}>
 <div className="integration-state"><Server size={23}/><div><b>{record?.provider?'Configuration saved':'Not configured'}</b><p>Connection not activated or tested.</p></div></div>
 <label>Provider name<input value={provider} onChange={e=>setProvider(e.target.value)} maxLength={80} placeholder={category==='platform'?'MT5, MT4, cTrader or custom':category==='payments'?'Payment provider':'Analytics provider'}/></label>
 <div className="settings-fields">{def.fields.map(f=><label key={f.key}>{f.label}<input value={settings[f.key]||''} onChange={e=>setSettings(v=>({...v,[f.key]:e.target.value}))} maxLength={200} placeholder={f.placeholder}/></label>)}</div>
 <div className="notice settings-note"><LockKeyhole size={18}/>{def.secret}</div><div className="notice settings-note"><Info size={18}/>{def.hint}</div><button type="submit" className="btn blue" disabled={busy}><Save size={17}/> Save configuration</button></form>
}


export function SmtpSettings({status:s={},busy,onSave,onTest,onProcess}:{status?:Row,busy:boolean,onSave:(v:Row)=>void,onTest:()=>void,onProcess:()=>void}){
 const initial={host:String(s.host||''),port:Number(s.port||587),fromName:String(s.fromName||'AJ Portal'),fromEmail:String(s.fromEmail||''),user:'',password:'',enabled:Boolean(s.enabled)};
 const [form,set]=useState(initial);
 const changed=JSON.stringify(form)!==JSON.stringify(initial);
 const loginRequired=!s.hasLogin||form.host!==initial.host||form.port!==initial.port||!!form.user||!!form.password;
 const field=(key:'host'|'fromName'|'fromEmail'|'user'|'password',label:string,placeholder:string,maxLength:number)=>
  <label>{label}<input type={key==='password'?'password':key==='fromEmail'?'email':'text'} value={form[key]} maxLength={maxLength} placeholder={placeholder}
   autoComplete={key==='password'?'new-password':'off'} spellCheck={false}
   required={key==='user'||key==='password'?loginRequired:true} onChange={e=>set({...form,[key]:e.target.value})}/></label>;
 return <form className="settings-form" style={{maxWidth:850}} onSubmit={e=>{e.preventDefault();onSave({...form,version:s.version})}}>
  <div className="integration-state"><Server size={25}/><div><b>{s.ready?(s.enabled?'Automatic delivery enabled':'SMTP configured — delivery paused'):'Set up your mail server'}</b>
   <p>{s.problem||'One connection for email verification, password resets, invitations and client notifications.'}</p></div></div>
  <fieldset disabled={busy||!s.editable} style={{border:0,padding:0,minWidth:0,margin:0}} className="settings-fields">
   {field('host','SMTP host','smtp.example.com',253)}
   <label>Port and encryption<select value={form.port} onChange={e=>set({...form,port:Number(e.target.value)})}><option value={587}>587 — STARTTLS</option><option value={465}>465 — TLS</option></select></label>
   {field('fromName','Sender name','AJ Portal',100)}
   {field('fromEmail','Sender email','support@example.com',254)}
   {field('user','SMTP username',loginRequired?'Provider username':'Saved username',320)}
   {field('password','SMTP password',loginRequired?'Password or app password':'••••••••••••',1024)}
  </fieldset>
  {s.hasLogin&&<small className="muted">{loginRequired?'Enter both login fields to change the connection.':'Leave both login fields blank to keep your saved credentials.'}</small>}
  <label className="settings-check" style={{alignSelf:'flex-start'}}><input type="checkbox" checked={form.enabled} disabled={busy||!s.editable} onChange={e=>set({...form,enabled:e.target.checked})}/>Automatic delivery (including account access emails)</label>
  <div className="smtp-actions">
   <button className="btn blue" type="submit" disabled={busy||!s.editable||!changed}><Save size={17}/>Save settings</button>
   <button type="button" className="btn outline" disabled={busy||changed||!s.ready} onClick={onTest}><Mail size={17}/>Send test to my email</button>
   <button type="button" className="btn outline" disabled={busy||changed||!s.ready||!s.enabled} onClick={onProcess}>Process queued emails</button>
  </div>
  <p className="muted">{changed?'Save your changes before testing.':'Tests go to your verified administrator email.'} Recovery scheduler {s.cronConfigured?'configured':'requires CRON_SECRET'}.</p>
 </form>
}

export function PaymentMethods({methods,busy,onSave,onAdd}:{methods:Row[],busy:boolean,onSave:(v:Row)=>void,onAdd:(v:Row)=>void}){
 const blank={name:'',deposit_enabled:true,withdrawal_enabled:true};
 const [adding,setAdding]=useState(false),[fresh,setFresh]=useState(blank);
 const [rows,setRows]=useState(methods);
 const directions=['deposit_enabled','withdrawal_enabled'];
 return <div className="payment-methods">
 <div className="payment-head"><h3>Deposit and withdrawal methods</h3>
  <button type="button" className="btn blue" disabled={busy||adding} onClick={()=>setAdding(true)}><Plus size={17}/>New Payment</button></div>
 {adding&&<form className="settings-form payment-new" onSubmit={e=>{e.preventDefault();onAdd(fresh)}}>
  <label>Payment name<input autoFocus required minLength={2} maxLength={40} placeholder="e.g. Easypaisa" value={fresh.name} onChange={e=>setFresh(v=>({...v,name:e.target.value}))}/></label>
  <div className="payment-row">{(['deposit_enabled','withdrawal_enabled'] as const).map(key=><label key={key} className="settings-check"><input type="checkbox" checked={fresh[key]} onChange={e=>setFresh(v=>({...v,[key]:e.target.checked}))}/>{key==='deposit_enabled'?'Deposit':'Withdrawal'}</label>)}</div>
  <div className="payment-row"><button type="submit" className="btn blue" disabled={busy}>Add payment</button><button type="button" className="btn outline" disabled={busy} onClick={()=>{setAdding(false);setFresh(blank)}}>Cancel</button></div>
 </form>}
 <form className="settings-form" onSubmit={e=>{
  e.preventDefault();
  onSave(Object.fromEntries(rows.map(m=>[m.code,{deposit_enabled:m.deposit_enabled,withdrawal_enabled:m.withdrawal_enabled}])));
 }}>
  <div className="funding-options">
   <div><span>Method</span><span>Deposit</span><span>Withdrawal</span></div>
   {rows.map(m=><div key={m.code}><span>{m.label}</span>{directions.map((key,i)=>
    <input key={key} type="checkbox" aria-label={m.label+(i?' withdrawal':' deposit')} disabled={busy} checked={m[key]}
     onChange={()=>setRows(rows.map(r=>r===m?{...m,[key]:!m[key]}:r))}/>
   )}</div>)}
  </div>
  <button className="btn blue" disabled={busy||JSON.stringify(rows)===JSON.stringify(methods)}><Save size={17}/>Save methods</button>
 </form>
 </div>
}
