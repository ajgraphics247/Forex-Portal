'use client';
import {useState} from 'react';
import {ArrowUp,ArrowDown} from 'lucide-react';
import './operations.css';
type Row=Record<string,any>;
type Props={busy:boolean,save:(action:string,values:Row,message:string)=>void};

export function PortalOptions({options,busy,save}:{options:Row}&Props){
 const [v,set]=useState<Row>({...options,countries:options.countries.join('\n')});
 const field=(key:string,label:string,max:number,type='textarea')=>{
  const attrs={value:v[key]||'',maxLength:max,onChange:(e:any)=>set({...v,[key]:e.target.value})};
  return <label>{label}{type==='textarea'?<textarea rows={4} {...attrs}/>:<input type={type} {...attrs}/>}</label>
 };
 return <form className="ops-form" onSubmit={e=>{
  e.preventDefault();
  save('portal-options',{...v,countries:v.countries.split('\n').map((x:string)=>x.trim()).filter(Boolean)},'Portal settings saved.');
 }}>
 <section className="panel"><h2>Client communication</h2><p>Contact details appear on Support. Clear the announcement to hide it from the dashboard.</p>
 <div className="ops-grid">{field('support_email','Support email',254,'email')}{field('support_phone','Support phone',40,'tel')}</div>
 {field('announcement','Dashboard announcement',500)}
 </section>
 <section className="panel"><h2>Registration and invites</h2><p>Enter one country per line in display order. Existing clients keep their saved country. This list controls dropdown choices only.</p>
 <label>Country choices<textarea required rows={7} value={v.countries} onChange={e=>set({...v,countries:e.target.value})}/></label>
 </section>
 <section className="panel"><h2>Verification instructions</h2><p>Leave a field empty to show the original guidance. File limits and approval rules stay the same.</p>
 <div className="ops-grid">{field('identity_help','Identity document',500)}{field('address_help','Proof of address',500)}</div></section>
 <div><button className="btn blue" disabled={busy}>Save portal settings</button></div>
 </form>
}

export function MethodLayout({methods,busy,save}:{methods:Row[]}&Props){
 const previous=methods.map(({code,label})=>({code,label}));
 const [items,set]=useState(previous);
 function move(i:number,d:number){
  const copy=items.slice();copy.splice(i+d,0,...copy.splice(i,1));set(copy);
 }
 return <details className="ops-extra"><summary>Rename or reorder payment methods</summary>
 <form className="ops-form" onSubmit={e=>{e.preventDefault();save('method-layout',{items,previous},'Payment names and order saved.')}}>
 <p>Names also appear on past requests. For a different payment service, add a new method and disable the old one.</p>
 {items.map((m,i)=><div className="ops-line" key={m.code}>
 <input aria-label={'Payment name '+(i+1)} value={m.label} required minLength={2} maxLength={40} onChange={e=>set(items.map(x=>x===m?{...x,label:e.target.value}:x))}/>
 <button className="btn outline" type="button" aria-label={'Move '+m.label+' up'} disabled={busy||!i} onClick={()=>move(i,-1)}><ArrowUp size={16}/></button>
 <button className="btn outline" type="button" aria-label={'Move '+m.label+' down'} disabled={busy||i===items.length-1} onClick={()=>move(i,1)}><ArrowDown size={16}/></button>
 </div>)}
 <button className="btn blue" disabled={busy}>Save names and order</button>
 </form></details>
}

export function CategoryTools({categories,templates,busy,save}:{categories:Row[],templates:Row[]}&Props){
 const [id,select]=useState(''),[name,rename]=useState(''),[destination,move]=useState('');
 const active=categories.find(c=>c.id===id);
 const count=templates.filter(t=>t.category_id===id).length;
 return <details className="ops-extra"><summary>Manage email categories</summary>
 <div className="ops-form">
 <label>Category<select value={id} onChange={e=>{select(e.target.value);rename(categories.find(c=>c.id===e.target.value)?.name||'');move('')}}><option value="">Select category</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 {active&&<>
 <label>New category name<input value={name} maxLength={60} onChange={e=>rename(e.target.value)}/></label>
 <button className="btn outline" disabled={busy||!name.trim()||active.name===name.trim()} onClick={()=>save('template-category',{operation:'rename',id,previous:active.name,name},'Category renamed.')}>Rename category</button>
 <label>Move {count} templates before deleting<select value={destination} onChange={e=>move(e.target.value)}><option value="">Uncategorized</option>{categories.filter(c=>c.id!==id).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <button className="btn outline" disabled={busy} onClick={()=>{if(confirm('Remove '+active.name+' and move '+count+' templates to '+(categories.find(c=>c.id===destination)?.name||'Uncategorized')+'?'))save('template-category',{operation:'delete',previous:active.name,id,destination,count},'Category removed. Templates retained.')}}>Delete category</button>
 </>}
 </div></details>
}
