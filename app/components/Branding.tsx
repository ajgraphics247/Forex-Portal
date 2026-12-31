'use client';
import {createContext,useContext,useEffect,useState,type CSSProperties} from 'react';
import {useRouter} from 'next/navigation';
import {defaults,favicon,imagePath,initials,theme,type Brand} from '../brand';
import './branding.css';

const BrandContext=createContext(defaults);
export function BrandProvider({value,children}:{value:Brand,children:React.ReactNode}){
 return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>
}
export const useBrand=()=>useContext(BrandContext);
export function Logo({light=false}:{light?:boolean}){
 const b=useBrand();
 const [failed,setFailed]=useState('');
 const src=imagePath(b,'logo');
 return <div className={'brand portal-brand'+(light?' light':'')} title={b.company}>
 {src&&failed!==src?<img src={src} alt={b.company} onError={()=>setFailed(src)}/>:<>
 <div className="mark"><span className="aj-monogram">{initials(b.company)}</span></div>
 <div>{b.company}</div></>}
 </div>
}
type Choice=File|null|undefined;
function usePreview(choice:Choice,existing:string){
 const [url,setUrl]=useState('');
 useEffect(()=>{
  if(!choice)return;
  const src=URL.createObjectURL(choice);setUrl(src);
  return ()=>URL.revokeObjectURL(src);
 },[choice]);
 return choice===undefined?existing:choice?url:'';
}
export function Branding(){
 const b=useBrand();
 const router=useRouter();
 const [msg,message]=useState('');
 return <section className="panel brand-panel">
 <h2>Company branding</h2><p>Customize sign-in, the Client Portal, Back Office and Admin.</p>
 {b.version?<BrandForm key={b.version} b={b} done={()=>{message('Branding saved.');router.refresh()}} clear={()=>message('')}/>:<p role="alert">Branding unavailable. Check migration 0038 and refresh.</p>}
 {msg&&<p role="status">{msg}</p>}
 </section>
}
function BrandForm({b,done,clear}:{b:Brand,done:()=>void,clear:()=>void}){
 const [company,name]=useState(b.company),[color,tint]=useState(b.color);
 const [logo,setLogo]=useState<Choice>(),[icon,setIcon]=useState<Choice>();
 const [busy,pending]=useState(false),[error,problem]=useState('');
 const logoUrl=usePreview(logo,imagePath(b,'logo')),iconUrl=usePreview(icon,imagePath(b,'icon'));
 const preview={company:company.trim()||defaults.company,color,version:'',logo:false,icon:false};
 const palette=theme(color);
 function upload(kind:'logo'|'icon',value:Choice,set:(v:Choice)=>void){
  const limit=kind==='logo'?2:1;
  return <div className="brand-field">
   <label>{kind==='logo'?'Company logo':'Favicon'}
    <input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{
     const file=e.target.files?.[0];e.target.value='';
     if(!file)return;
     if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>limit*1048576){problem('Choose a PNG, JPG or WebP up to '+limit+' MB.');return}
     problem('');set(file);
    }}/>
   </label>
   <small>{kind==='logo'?'A horizontal logo replaces the name in the header.':'A square image works best for the browser tab.'} PNG, JPG or WebP · {limit} MB max</small>
   <div className="brand-actions">{value?.name||((value===undefined&&b[kind])?'Current image':'Company initials')}
   {(value||value===undefined&&b[kind])&&<button type="button" className="text-btn" onClick={()=>set(null)}>Remove</button>}
   {value!==undefined&&<button type="button" className="text-btn" onClick={()=>set(undefined)}>Undo</button>}</div>
  </div>
 }
 async function submit(e:React.FormEvent){
  e.preventDefault();if(busy)return;
  if(!company.trim()||!/^#[0-9a-f]{6}$/i.test(color)){problem('Enter a company name and six-digit hex color.');return}
  const data=new FormData();
  data.set('company',company.trim());data.set('color',color);data.set('version',b.version);
  for(const [k,v] of [['logo',logo],['icon',icon]] as const){
   if(v===null)data.set('remove-'+k,'yes');else if(v)data.set(k,v);
  }
  pending(true);problem('');clear();
  try{
   const res=await fetch('/api/branding',{method:'POST',body:data});
   const result=await res.json();
   if(!res.ok)throw Error(result.error||'Unable to save.');
   done();
  }catch(e:any){problem(e.message||'Unable to save.');pending(false)}
 }
 return <form onSubmit={submit} onChange={clear}>
 <fieldset disabled={busy} className="brand-editor">
 <div className="brand-fields">
 <label>Company name<input required maxLength={80} value={company} onChange={e=>name(e.target.value)}/></label>
 {upload('logo',logo,setLogo)}
 {upload('icon',icon,setIcon)}
 <div><label htmlFor="portal-accent">Theme color</label><div className="brand-colors">
 <input id="portal-accent" type="color" value={palette['--accent']} onChange={e=>tint(e.target.value)}/>
 <input aria-label="Hex color" maxLength={7} value={color} pattern="#[a-fA-F0-9]{6}" required onChange={e=>tint(e.target.value)}/>
 {['#195ee8','#047857','#7c3aed','#bc3058','#0e7490'].map(c=><button key={c} type="button" style={{background:c}} aria-label={'Use '+c} aria-pressed={color.toLowerCase()===c} onClick={()=>{tint(c);clear()}}/>)}
 </div></div>
 </div>
 <div className="brand-sample" style={palette as CSSProperties}>
 <strong>Live preview</strong>
 <div className="brand-tab"><img src={iconUrl||favicon(preview)} alt="Favicon preview"/>{preview.company}</div>
 <div className="brand-window">
 {logoUrl?<img src={logoUrl} alt="Logo preview"/>:<div className="brand-example"><b>{initials(preview.company)}</b>{preview.company}</div>}
 <div>Dashboard</div><div>Trading accounts</div><div>Support</div>
 <strong>Sign in</strong>
 </div>
 {palette['--blue']!==color.toLowerCase()&&<small>Light colors are darkened for readable buttons and links.</small>}
 </div>
 </fieldset>
 {error&&<p role="alert">{error}</p>}
 <div className="brand-actions"><button className="btn blue" type="submit" disabled={busy}>{busy?'Saving…':'Save branding'}</button>
 <button disabled={busy} className="btn outline" type="button" onClick={()=>{clear();problem('');name(defaults.company);tint(defaults.color);setLogo(null);setIcon(null)}}>Restore defaults</button></div>
 </form>
}
