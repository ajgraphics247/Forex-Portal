'use client';
import {useState,useRef} from 'react';
import {ImageIcon,Upload,Copy,Check,Code2,ExternalLink,Plus,Pencil,Trash2} from 'lucide-react';
import './banners.css';
type Banner={id:string,title:string,image_url:string,active:boolean};
const blank={id:'',title:'',image_url:'',active:true};
export function PromotionalBanners({admin=false,rows,link,code,busy=false,mutate,view,onAdd}:{onAdd?:()=>void,admin?:boolean,view?:string,rows:Banner[],link?:string|null,code?:string,busy?:boolean,mutate?:(action:string,values:Record<string,any>)=>Promise<void>}){
 const [draft,setDraft]=useState(blank),[notice,setNotice]=useState(''),[uploading,setUploading]=useState(false),titleRef=useRef<HTMLInputElement>(null);
 const upload=async(file:File)=>{setNotice('');if(file.size>3*1024*1024){setNotice('Choose an image up to 3 MB.');return;}setUploading(true);try{const form=new FormData();form.append('file',file);const r=await fetch('/api/banner-upload',{method:'POST',body:form});const result=await r.json();if(!r.ok)throw Error(result.error);setDraft(d=>({...d,image_url:result.url}));setNotice('Image uploaded. Save the banner to publish it.');}catch(e:any){setNotice(e.message||'Upload failed.');}finally{setUploading(false);}};
 const escape=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c));
 const editing=admin&&(view==='add'||!!draft.id);
 const locked=busy||uploading;
 function reset(){setDraft(blank);setNotice('');titleRef.current?.focus()}
 return <div className="bn">
 {editing?<form className="panel bn-editor" onSubmit={async e=>{
   e.preventDefault();
   if(!mutate||locked)return;
   try{
     await mutate('banner-save',draft);
     window.alert(draft.id?'Banner updated successfully!':'Banner added successfully!');
     reset();
   }catch(error:any){window.alert(error.message||'Unable to save banner. Please try again.')}
 }}>
  <div className="bn-fields">
   <label>Banner title<input ref={titleRef} required maxLength={120} disabled={busy} placeholder="e.g. Welcome offer" value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
   <label>Image URL<input type="url" required disabled={locked} maxLength={2000} pattern="https://.*" placeholder="https://example.com/banner.jpg" value={draft.image_url} onChange={e=>{setNotice('');setDraft({...draft,image_url:e.target.value})}}/></label>
   <div className="bn-or">or</div>
   <label className="bn-upload"><Upload size={22}/>{uploading?'Uploading…':'Choose an image'}<small>PNG, JPG, WebP or GIF · Up to 3 MB</small>
    <input type="file" disabled={locked} accept="image/png,image/jpeg,image/webp,image/gif" onChange={e=>{const file=e.target.files?.[0];if(file)void upload(file);e.target.value=''}}/>
   </label>
   {notice&&<small role="status">{notice}</small>}
  </div>
  <div className="bn-preview"><h3>Banner preview</h3><Artwork key={draft.image_url} banner={draft}/></div>
  <div className="bn-foot">
   <label className="bn-active"><input type="checkbox" checked={draft.active} disabled={busy} onChange={e=>setDraft({...draft,active:e.target.checked})}/>Active</label>
   <div className="bn-actions"><button type="button" disabled={locked} onClick={reset}>{draft.id?'Cancel':'Reset'}</button>
   <button className="primary" disabled={locked}>{busy?'Saving…':draft.id?'Save changes':'Add banner'}</button></div>
  </div>
 </form>:admin?<div className="bn-bar"><h3>{rows.length} {rows.length===1?'banner':'banners'}</h3><button className="primary" onClick={onAdd}><Plus/>Add new banner</button></div>
 :link?<section className="panel bn-share"><div><small>Referral code</small><h3>{code}</h3></div>
 <label>Personal referral link<input readOnly value={link} onFocus={e=>e.target.select()}/></label><CopyButton value={link} label="Copy link"/></section>
 :<p className="panel">An active IB referral link is required to share banners.</p>}
 {!editing&&(admin||link)&&<div className="bn-grid">
 {rows.map(b=>{
 const html=`<a href="${escape(link||'')}" target="_blank" rel="noopener noreferrer"><img src="${escape(b.image_url)}" alt="${escape(b.title)}" style="max-width:100%;height:auto"></a>`;
 return <article className="panel bn-card" key={b.id}>
  <Artwork key={b.image_url} banner={b}/>
  <div className="bn-bar"><h3>{b.title}</h3>{admin&&<span className={b.active?'bn-on':'bn-off'}>{b.active?'Active':'Inactive'}</span>}</div>
  {admin?<div className="bn-actions">
   <button disabled={busy} onClick={()=>{setDraft(b);setNotice('');requestAnimationFrame(()=>titleRef.current?.focus())}}><Pencil/>Edit</button>
   <button className="danger" disabled={busy} onClick={()=>{if(confirm('Delete this banner?'))void mutate?.('banner-delete',{id:b.id})}}><Trash2/>Delete</button>
  </div>:<>
  <div className="bn-actions"><CopyButton primary label="Copy HTML" value={html}/><CopyButton label="Copy link" value={link||''}/></div>
  <details><summary><Code2/>View embed code</summary><textarea rows={5} aria-label="Website embed code" readOnly onFocus={e=>e.target.select()} value={html}/></details></>}
 </article>
 })}
 {!rows.length&&<p className="panel">No banners available yet.</p>}
 </div>}
 </div>
}

function Artwork({banner}:{banner:Banner}){
 const [size,setSize]=useState(''),[failed,setFailed]=useState(false);
 const url=banner.image_url;
 if(!/^https:\/\//i.test(url)||failed)return <div className="bn-art"><ImageIcon size={32}/>{failed?'Image unavailable. Check the link.':'Choose an image or enter an HTTPS URL.'}</div>
 return <a className="bn-art" href={url} target="_blank" rel="noopener noreferrer" aria-label={'Open full image in new tab: '+banner.title}>
 <img src={url} alt={banner.title||'Banner preview'} referrerPolicy="no-referrer" onError={()=>setFailed(true)} onLoad={({currentTarget:i})=>setSize(i.naturalWidth+' × '+i.naturalHeight)}/>
 <span><ExternalLink size={15}/> Open image</span>{size&&<small>{size}</small>}</a>
}

function CopyButton({value,label,primary}:{value:string,label:string,primary?:boolean}){
 const [copied,setCopied]=useState(false);
 return <button className={primary?'primary':''} aria-live="polite" onClick={async()=>{
  try{await navigator.clipboard.writeText(value);setCopied(true);setTimeout(()=>setCopied(false),1800)}
  catch{window.prompt('Select and copy the text',value)}
 }}>{copied?<Check/>:<Copy/>}{copied?'Copied':label}</button>
}
