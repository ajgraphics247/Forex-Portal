'use client';
import {brandedEmail} from '../../lib/brand-emails.mjs';
import React,{useRef,useState,useEffect} from 'react';
import {groups,extraEvents,examplesFor,testOnly,fieldFor,accessEvents,directFields,eventFields} from '../../lib/template-fields.mjs';
import DOMPurify from 'dompurify';
import {FolderPlus,FolderInput,Pencil,Trash2,ChevronDown,Search,Send,Braces,X,Save,Plus,Bold,Italic,Underline,List,ListOrdered,Link2,Unlink,AlignLeft,AlignCenter,AlignRight,RemoveFormatting} from 'lucide-react';

type Row=Record<string,any>;
type Category={id:string,name:string};
type Props={adminEmail:string,busy:boolean,onSave:(data:Row)=>void};
const events:Record<string,string>={...extraEvents,email_verification:'Email Verification',password_reset:'Password Reset',client_invitation:'Client Invitation',password_changed:'Password Changed',ticket_received:'Support Ticket Received',ticket_reply:'Support Reply',funding_received:'Funding Request Received',funding_status:'Funding Status Update',welcome:'Welcome email',live_created:'Live account created',demo_created:'Demo account created',live_approved:'Live application approved',live_rejected:'Live application rejected',kyc_verified:'KYC verified',kyc_rejected:'KYC document rejected'};
const order=Object.values(groups).flat();
const shell=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>body{font:14px/1.6 Arial,sans-serif;color:#162d4b;margin:0;padding:14px;min-height:100vh;box-sizing:border-box;overflow-wrap:anywhere;outline:0}p:first-child{margin-top:0}img{max-width:100%}</style><body>`;
function safe(html:string){
 return DOMPurify.sanitize(html,{USE_PROFILES:{html:true},FORBID_TAGS:['style','form','input','button','video','audio','select','textarea','base','meta','link'],FORBID_ATTR:['autofocus','contenteditable','id','name']});
}
export function MailPreview({html}:{html:string}){
 const [content,setContent]=useState('');
 useEffect(()=>{const timer=setTimeout(()=>setContent(shell+safe(html)),180);return ()=>clearTimeout(timer)},[html]);
 return <iframe title="Rendered email" className="mail-preview-frame" sandbox="" srcDoc={content}/>;
}
function asHtml(t:Row):string{
 return t.is_html?t.body:t.body.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/\r?\n/g,'<br>');
}
export function EmailTemplateEditor({templates,categories,reload,busy,onSave,adminEmail}:Props&{templates:Row[],categories?:Category[]|null,reload:()=>Promise<boolean>}){
 const rank=(s:string)=>order.includes(s)?order.indexOf(s):order.length;
 const list=[...templates].sort((a,b)=>rank(a.code)-rank(b.code));
 const [selected,select]=useState(''),[draft,setDraft]=useState<Row>();
 const active=list.find(t=>t.code===selected)||draft||list[0];
 const [query,setQuery]=useState('');
 const [open,setOpen]=useState<string|null>(null);
 const [matchOpen,setMatchOpen]=useState<string|null>(null);
 const searchBox=useRef<HTMLInputElement>(null),panel=useRef<HTMLDivElement>(null);
 const prefix=React.useId();
 const term=query.trim().toLowerCase();
 const choices:Category[]=[...(categories||[]),{id:'',name:'Uncategorized'}];
 const legacy=Object.entries({...groups,'Custom templates':[] as string[]}).map(([name,keys])=>({name,id:name,rows:list.filter(t=>keys.length?keys.includes(t.code):!order.includes(t.code))})).filter(g=>g.rows.length);
 const all=categories?choices.map(c=>({...c,rows:list.filter(t=>(t.category_id||'')===c.id)})).filter(g=>g.id||g.rows.length):legacy;
 const sections=all.map(({name,rows,id:categoryId},index)=>({
  name,categoryId,id:prefix+'-'+index,total:rows.length,
  rows:rows.filter(t=>!term||[name,t.title,t.subject].some(value=>String(value||'').toLowerCase().includes(term)))
 })).filter(g=>!term||g.rows.length||g.name.toLowerCase().includes(term));
 const dialog=useRef<HTMLDialogElement>(null);
 const [edit,setEdit]=useState<Row>({}),[saving,setSaving]=useState(false),[issue,setIssue]=useState('');
 const [draftCategory,setDraftCategory]=useState('');
 const categoryName=(id:string)=>choices.find(c=>c.id===id)?.name||'Uncategorized';
 function manage(operation:string,id:string,name:string,count=0){
  setEdit({operation,id,previous:name,name:operation==='rename'?name:'',count,destination:id?'':categories?.[0]?.id||'',code:active?.code});
  setIssue('');dialog.current?.showModal();
 }
 async function commitCategory(e:React.FormEvent){
  e.preventDefault();if(saving)return;
  setSaving(true);setIssue('');
  try{
   const response=await fetch('/api/portal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'template-category',...edit,name:edit.name.trim()})});
   const result=await response.json();
   if(!response.ok)throw Error(result.error);
   if(!await reload())throw Error('Saved. Refresh the page to see the new categories.');
   if(edit.operation==='delete'&&draftCategory===edit.id)setDraftCategory(edit.destination);
   search('');
   setOpen(['move','delete'].includes(edit.operation)?categoryName(edit.destination):edit.name.trim());
   dialog.current?.close();
  }catch(error:any){setIssue(error.message||'Unable to update categories.')}
  finally{setSaving(false)}
 }
 const current=sections.find(section=>section.rows.includes(active));
 const expanded=term?(matchOpen??sections[0]?.name):(open??current?.name??sections[0]?.name);
 useEffect(()=>{
  const listPanel=panel.current;
  const heading=listPanel?.querySelector<HTMLElement>('.mail-category[aria-expanded="true"]');
  if(!listPanel||!heading)return;
  const top=heading.getBoundingClientRect().top-listPanel.getBoundingClientRect().top;
  const height=heading.closest('section')?.getBoundingClientRect().height??0;
  if(top<0||top+height>listPanel.clientHeight)listPanel.scrollTop+=top-2;
 },[expanded,term,templates]);
 const count=sections.reduce((total,section)=>total+section.rows.length,0);
 function search(value:string){
  setQuery(value);setMatchOpen(null);
  if(panel.current)panel.current.scrollTop=0;
 }
 function toggle(name:string){
  (term?setMatchOpen:setOpen)(expanded===name?'':name);
 }
 function add(){
  const code='custom_'+crypto.randomUUID();
  setDraftCategory(choices.find(c=>c.name===expanded)?.id||'');search('');
  setDraft({code,title:'',enabled:false,event_code:'',subject:'',body:'',is_html:true,create:true});select(code);
 }
 return <div className="settings-split mail-layout">
  <dialog ref={dialog} className="variable-picker draft-test" aria-labelledby="category-heading" onCancel={e=>{if(saving)e.preventDefault()}}>
   <form key={edit.operation+edit.id} className="settings-form variable-content" onSubmit={commitCategory}>
    <div className="settings-form-head"><h3 id="category-heading">{edit.operation==='move'?'Move template':edit.operation==='delete'?'Delete category':edit.operation==='rename'?'Edit category':'Add category'}</h3>
     <button type="button" aria-label="Close category dialog" disabled={saving} onClick={()=>dialog.current?.close()}><X size={18}/></button>
    </div>
    {edit.operation==='delete'&&<p className="category-info">Delete <strong>{edit.previous}</strong>? {edit.count?('All '+edit.count+' templates will be moved. No templates will be deleted.'):'This category is empty.'}</p>}
    {edit.operation==='move'&&<p className="category-info">Move <strong>{active?.title}</strong> from {edit.previous}. The email and delivery event will stay the same.</p>}
    {['create','rename'].includes(edit.operation)?<label>Category name<input autoComplete="off" disabled={saving} required maxLength={60} value={edit.name} onChange={e=>setEdit({...edit,name:e.target.value})}/></label>:
     (edit.operation==='move'||edit.count>0)&&<label>Move to<select disabled={saving} value={edit.destination} onChange={e=>setEdit({...edit,destination:e.target.value})}>
      {choices.filter(c=>c.id!==edit.id).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
     </select></label>}
    {issue&&<p className="error" role="alert">{issue}</p>}
    <div className="settings-footer"><button className="btn outline" type="button" disabled={saving} onClick={()=>dialog.current?.close()}>Cancel</button>
     <button type="submit" className={'btn '+(edit.operation==='delete'?'category-danger':'blue')} disabled={saving||(['create','rename'].includes(edit.operation)&&!edit.name?.trim())}>{saving?'Saving…':edit.operation==='delete'?'Delete category':edit.operation==='move'?'Move template':edit.operation==='rename'?'Save name':'Create category'}</button></div>
   </form>
  </dialog>
  <nav className="settings-list mail-list" aria-label="Email templates">
   <div className="mail-search">
    <Search size={16} aria-hidden="true"/>
    <input type="search" ref={searchBox} aria-label="Search email templates" placeholder="Search templates…" value={query}
     onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();search('')}}}/>
    {query&&<button type="button" aria-label="Clear template search" onClick={()=>{search('');searchBox.current?.focus()}}><X size={15}/></button>}
   </div>
   <button type="button" className="mail-add" disabled={busy||active?.create} onClick={add}><Plus size={17}/>Add new template</button>
   {categories?<button type="button" className="category-add" disabled={busy} onClick={()=>manage('create','','')}><FolderPlus size={16}/>Add category</button>:<small className="mail-count">Apply migration 0014 to manage categories.</small>}
   {term&&<div className="mail-count" role="status">{count?count+' matching template'+(count===1?'':'s'):'No matching templates. Try another search.'}</div>}
   <div className="mail-sections" ref={panel}>
   {sections.map(({name,rows,id,categoryId,total})=><section key={name}>
    <h4><button type="button" className="mail-category" aria-expanded={expanded===name} aria-controls={id} onClick={()=>toggle(name)}>
     <span>{name}</span><strong aria-hidden="true">{rows.length}</strong><ChevronDown size={16} aria-hidden="true"/>
    </button></h4>
    <div id={id} hidden={expanded!==name}>
     {categories&&categoryId&&<div className="category-tools">
      <button type="button" disabled={busy} onClick={()=>manage('rename',categoryId,name)}><Pencil size={14}/>Edit</button>
      <button type="button" disabled={busy} onClick={()=>manage('delete',categoryId,name,total)}><Trash2 size={14}/>Delete</button>
     </div>}
     {!total&&<p className="mail-count">No templates yet.</p>}
     {rows.map(t=><button key={t.code} type="button" disabled={busy} aria-current={active===t?'true':undefined} className={active===t?'selected-template':''} onClick={()=>{select(t.code);setOpen(name);setDraft(undefined)}}>
      <b>{t.title}</b><small className={t.enabled?'template-enabled':''}>{testOnly(t.code)?'Test only':t.enabled?'Enabled':'Disabled'}</small>
     </button>)}
    </div>
   </section>)}
   </div>
  </nav>
  <div className="mail-editor-column">
  {categories&&active&&!active.create&&<div className="category-current">
   <span>Category <strong>{categoryName(active.category_id||'')}</strong></span>
   <button type="button" className="btn outline" disabled={busy||(!categories.length&&!active.category_id)} onClick={()=>manage('move',active.category_id||'',categoryName(active.category_id||''))}><FolderInput size={16}/>Move template</button>
  </div>}
  {categories&&active?.create&&<div className="settings-form category-draft"><label>Category<select disabled={busy} value={draftCategory} onChange={e=>setDraftCategory(e.target.value)}>{choices.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label></div>}
  {active&&<TemplateForm adminEmail={adminEmail} key={active.code+'-'+active.updated} template={active} busy={busy} onSave={v=>{
   if(v.create&&categories){setOpen(categoryName(draftCategory));search('');onSave({...v,category_id:draftCategory});return}
   onSave(v);
  }} cancel={()=>{setDraft(undefined);select('');setOpen(null)}}/>}
  </div>
 </div>
}
const tools=[
 ['bold','Bold',Bold],['italic','Italic',Italic],['underline','Underline',Underline],
 ['insertUnorderedList','Bullet list',List],['insertOrderedList','Numbered list',ListOrdered],
 ['justifyLeft','Align left',AlignLeft],['justifyCenter','Center',AlignCenter],['justifyRight','Align right',AlignRight],
 ['createLink','Link selected text',Link2],['unlink','Remove link',Unlink],['removeFormat','Clear formatting',RemoveFormatting]
] as const;
function TemplateForm({template:t,busy,onSave,cancel,adminEmail}:Props&{template:Row,cancel:()=>void}){
 const custom=t.code.startsWith('custom_'),original=asHtml(t);
 const [title,setTitle]=useState<string>(t.title),[event,setEvent]=useState<string>(t.event_code??t.code);
 const [subject,setSubject]=useState<string>(t.subject),[body,setBody]=useState(original),[enabled,setEnabled]=useState<boolean>(t.enabled);
 const [code,setCode]=useState(false),[revision,reset]=useState(0);
 const subjectRef=useRef<HTMLInputElement>(null),source=useRef<HTMLTextAreaElement>(null),frame=useRef<HTMLIFrameElement>(null);
 const last=useRef('body');
 const access=fieldFor(event),fields=eventFields(event);
 const examples:Record<string,string>=examplesFor(event);
 const testDialog=useRef<HTMLDialogElement>(null);
 const [recipient,setRecipient]=useState(adminEmail||''),[testing,setTesting]=useState(false);
 const [result,setResult]=useState<{ok:boolean,message:string}|null>(null);
 async function sendTest(e:React.FormEvent){
  e.preventDefault();
  if(testing)return;
  setTesting(true);setResult(null);
  try{
   const response=await fetch('/api/portal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'template-test',event_code:event,subject,body,recipient:recipient.trim()})});
   const data=await response.json();
   setResult({ok:response.ok,message:response.ok?data.message:data.error});
  }catch{setResult({ok:false,message:'Delivery could not be confirmed. Check your inbox before retrying.'})}
  finally{setTesting(false)}
 }
 const preview=(s:string)=>s.replace(/{{([a-z_]+)}}/g,(full,key)=>Object.hasOwn(examples,key)?examples[key]:full);
 function init(){
  const doc=frame.current?.contentDocument;if(!doc)return;
  doc.body.innerHTML=safe(body);
  doc.body.contentEditable='true';
  doc.body.onfocus=()=>{last.current='body'};
  doc.body.oninput=()=>setBody(doc.body.innerHTML);
  doc.body.onclick=e=>{if((e.target as Element).closest('a'))e.preventDefault()};
  doc.body.ondrop=e=>e.preventDefault();
  doc.body.onpaste=e=>{
   e.preventDefault();
   const rich=e.clipboardData?.getData('text/html');
   doc.execCommand(rich?'insertHTML':'insertText',false,rich?safe(rich):e.clipboardData?.getData('text/plain'));
  };
 }
 function command(cmd:string,value?:string){
  const doc=frame.current?.contentDocument;if(!doc||busy)return;
  if(cmd==='createLink'){
   value=window.prompt('Link address (https://, mailto: or tel:)','https://')?.trim();
   if(!value||!(/^(https?:\/\/|mailto:|tel:)\S+$/i.test(value)))return;
  }
  doc.body.focus();doc.execCommand('styleWithCSS',false,'true');doc.execCommand(cmd,false,value);
  setBody(doc.body.innerHTML);last.current='body';
 }
 const picker=useRef<HTMLDialogElement>(null);
 const cursor=useRef<{heading:boolean,start:number,end:number,range?:Range}>({heading:false,start:0,end:0});
 const [target,setTarget]=useState('Email message');
 const [warning,setWarning]=useState('');
 function openVariables(){
  const heading=last.current==='subject';
  const field=heading?subjectRef.current:source.current;
  const sel=frame.current?.contentDocument?.getSelection();
  cursor.current={heading,start:field?.selectionStart??0,end:field?.selectionEnd??0,
   range:sel?.rangeCount?sel.getRangeAt(0).cloneRange():undefined};
  setWarning('');setTarget(heading?'Subject':code?'HTML code':'Email message');
  picker.current?.showModal();
 }
 function insert(v:string){
  const {heading,start,end,range}=cursor.current;
  if(heading&&subject.length-end+start+v.length>180){
   setWarning('Shorten the subject to make room for this variable.');return;
  }
  picker.current?.close();
  if(!heading&&!code){
   const doc=frame.current?.contentDocument;
   doc?.body.focus();
   const selection=doc?.getSelection();
   if(range&&selection){selection.removeAllRanges();selection.addRange(range)}
   if(directFields.includes(v.slice(2,-2))){
    if(!doc)return;
    const link=doc.createElement('a');
    link.setAttribute('href',v);
    link.textContent=selection?.toString()||({verification_link:'Verify email',invitation_link:'Accept invitation',password_reset_link:'Reset password',portal_link:'Open portal'} as Record<string,string>)[v.slice(2,-2)];
    return command('insertHTML',link.outerHTML);
   }
   return command('insertText',v);
  }
  const field=heading?subjectRef.current:source.current;if(!field)return;
  const next=field.value.slice(0,start)+v+field.value.slice(end);

  (heading?setSubject:setBody)(next);
  requestAnimationFrame(()=>{field.focus();field.setSelectionRange(start+v.length,start+v.length)});
 }
 const design=brandedEmail(event);
 const changed=t.create||title!==t.title||subject!==t.subject||body!==original||enabled!==t.enabled||event!==(t.event_code??t.code);
 return <>
 <dialog className="variable-picker draft-test" ref={testDialog} aria-labelledby="test-heading" onCancel={e=>{if(testing)e.preventDefault()}}>
  <form className="settings-form variable-content" onSubmit={sendTest}>
   <div className="settings-form-head"><h3 id="test-heading">Send Test Email</h3><button type="button" aria-label="Close test" disabled={testing} onClick={()=>testDialog.current?.close()}><X size={19}/></button></div>
   <p className="muted">Send your current draft with sample data and inactive account links. The template will stay unchanged.</p>
   <label>Recipient email<input type="email" required disabled={testing} maxLength={254} value={recipient} onChange={e=>{setRecipient(e.target.value);setResult(null)}} placeholder="you@example.com"/></label>
   <div className="email-preview"><span>Test subject</span><h4>[TEST] {preview(subject)}</h4></div>
   {result&&<div role={result.ok?'status':'alert'} className={result.ok?'notice':'error'}>{result.message}</div>}
   <div className="settings-footer"><button className="btn outline" type="button" disabled={testing} onClick={()=>testDialog.current?.close()}>Close</button><button className="btn blue" disabled={testing||!recipient.trim()} type="submit"><Send size={16}/>{testing?'Sending…':'Send test'}</button></div>
  </form>
 </dialog>
 <form className="settings-form" onSubmit={e=>{e.preventDefault();onSave({code:t.code,create:!!t.create,title,event_code:event,enabled,subject,body})}}>
  <div className="settings-form-head"><h3>{t.create?'New email template':t.title}</h3>
   <button type="button" className="btn outline draft-send" aria-haspopup="dialog" disabled={busy||!event||!subject.trim()||!body.trim()} onClick={()=>{setResult(null);testDialog.current?.showModal()}}><Send size={16}/>Send Test Email</button><label className="settings-check"><input type="checkbox" disabled={busy||!!access||testOnly(event)} checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>Enabled</label></div>
  {testOnly(event)&&<div className="notice">Test only. Automatic delivery requires a connected trading platform. Never include passwords in emails.</div>}
  {design&&<div className="design-control">
    <button type="button" className="btn outline" disabled={busy} onClick={()=>{
      if(changed&&!window.confirm('Replace the current draft with the AJ Portal design?'))return;
      setSubject(design.subject);setBody(design.body);last.current='body';reset(n=>n+1);
    }}>Load AJ Portal design</button>
    <small>Preview the default subject and message. Save to apply.</small>
  </div>}
  {access&&<div className="notice">This account email stays enabled. Use Insert variable to add a link to selected text or a new link at the cursor. The preview uses example addresses.</div>}
  {custom&&<div className="settings-fields">
   <label>Template name<input required maxLength={80} disabled={busy} value={title} onChange={e=>setTitle(e.target.value)}/></label>
   <label>Send when<select required disabled={busy} value={event} onChange={e=>setEvent(e.target.value)}><option value="">Choose an event</option>{order.filter(k=>!accessEvents.includes(k)&&!testOnly(k)).map(k=><option key={k} value={k}>{events[k]}</option>)}</select></label>
  </div>}
  <label>Subject<input ref={subjectRef} value={subject} onFocus={()=>{last.current='subject'}} onChange={e=>setSubject(e.target.value)} maxLength={180} required disabled={busy}/></label>
  <div>
   <div className="mail-head">Email message<div>{['Visual','Code'].map((name,i)=><button key={name} type="button" disabled={busy} aria-pressed={code===!!i} onClick={()=>{last.current='body';setCode(!!i)}}>{name}</button>)}</div></div>
   {code?<textarea aria-label="HTML source" ref={source} className="mail-code" spellCheck={false} value={body} rows={12} disabled={busy} onFocus={()=>{last.current='body'}} onChange={e=>setBody(e.target.value)}/>:<div className="mail-editor">
    <div className="mail-tools" role="toolbar" aria-label="Text formatting">
     {tools.map(([cmd,label,Icon])=><button key={cmd} type="button" title={label} aria-label={label} disabled={busy} onMouseDown={e=>e.preventDefault()} onClick={()=>command(cmd)}><Icon size={16}/></button>)}
     <input type="color" aria-label="Text color" title="Text color" defaultValue="#235fd9" onChange={e=>command('foreColor',e.target.value)}/>
    </div>
    <iframe key={revision} title="Visual email message" sandbox="allow-same-origin" ref={frame} srcDoc={shell} onLoad={init} inert={busy}/>
   </div>}
   <small className="mail-hint">{body.length.toLocaleString()} / 60,000 · HTML with inline CSS. External images are hidden in previews.</small>
  </div>
  <button type="button" className="btn outline variable-trigger" aria-haspopup="dialog" disabled={busy} onMouseDown={e=>e.preventDefault()} onClick={openVariables}><Braces size={17}/>Insert variable</button>
  <dialog className="variable-picker" aria-labelledby="variable-heading" ref={picker} onClick={e=>{if(e.target===e.currentTarget)picker.current?.close()}}>
   <div className="variable-content">
    <div className="settings-form-head">
     <h3 id="variable-heading">Insert variable</h3>
     <button type="button" aria-label="Close variables" onClick={()=>picker.current?.close()}><X size={19}/></button>
    </div>
    <p className="mail-hint">Insert into <strong>{target}</strong> at the cursor. Dates and times use UTC.</p>
    {warning&&<p role="alert" className="error">{warning}</p>}
    {event&&<section>
     <h4 className="settings-vars-caption">Links for {events[event]}</h4>
     <div className="settings-vars">{(access?fields:['portal_link']).map(k=><button type="button" key={k} disabled={busy||target==='Subject'} onClick={()=>insert('{{'+k+'}}')}>{'{{'+k+'}}'}</button>)}</div>
     <small className="mail-hint">{target==='Subject'?'Select the email message to insert a link.':code?'Insert inside the href quotes of a link, or place on its own.':'Select text in Visual mode to turn it into a link.'}</small>
    </section>}
    {Object.entries({
     Client:['client_name','first_name','last_name','client_email','client_country','client_id','client_status','registration_date'],
     'Portal and time':['portal_name','current_date','current_time','current_year'],
     ...(!access?{[event.startsWith('ticket_')?'Support':fields.includes('request_amount')?'Funding':fields.includes('document_type')?'KYC':'Account']:fields.length?fields:['account_name','account_type']}:{} as Record<string,string[]>)
    }).map(([group,keys])=><section key={group}>
     <h4 className="settings-vars-caption">{group}</h4>
     <div className="settings-vars">{keys.map(k=><button key={k} type="button" title={examples[k]||'Available for account events'} disabled={busy||!examples[k]} onClick={()=>insert('{{'+k+'}}')}>{'{{'+k+'}}'}</button>)}</div>
    </section>)}
    {!access&&!fields.length&&<small className="mail-hint">Account variables are available for live and demo account events.</small>}
   </div>
  </dialog>
  <div className="email-preview"><span>Sample preview</span><h4>{preview(subject)}</h4><MailPreview html={preview(body)}/></div>
  <div className="settings-footer">
   {t.create?<button type="button" className="btn outline" disabled={busy} onClick={cancel}>Cancel</button>:changed&&<button type="button" className="btn outline" disabled={busy} onClick={()=>{setSubject(t.subject);setTitle(t.title);setEvent(t.event_code??t.code);setBody(original);setEnabled(t.enabled);reset(n=>n+1)}}>Reset changes</button>}
   <button className="btn blue" type="submit" disabled={busy||!changed||!event||!title.trim()||!subject.trim()||!body.trim()||body.length>60000}><Save size={17}/>{busy?'Saving…':t.create?'Create template':'Save template'}</button>
  </div>
 </form></>
}
