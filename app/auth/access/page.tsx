'use client';
import {Logo,useBrand} from '../../components/Branding';
import {useEffect,useState} from 'react';

export default function EmailAccess(){
 const {company}=useBrand();
 const [link,setLink]=useState<{kind:string,token:string}|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{
  if(!location.hash)return;
  const params=new URLSearchParams(location.hash.slice(1));
  const kind=params.get('kind')||'',token=params.get('token')||'';
  history.replaceState(null,'',location.pathname);
  if(['signup','invite','recovery'].includes(kind)&&token)setLink({kind,token});
 },[]);
 const reset=link?.kind==='recovery',invite=link?.kind==='invite';
 const label=reset?'Reset password':invite?'Accept invitation':'Verify email';
 async function apply(e:React.FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!link||busy)return;
  const fields=Object.fromEntries(new FormData(e.currentTarget));
  if(reset&&fields.password!==fields.confirmPassword){setError('Passwords must match.');return}
  setBusy(true);setError('');
  try{
   const res=await fetch('/api/portal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'use-email-link',...link,...fields})});
   const result=await res.json();
   if(!res.ok){setError(result.error||'This link is unavailable.');return}
   location.replace('/?auth='+(reset?'reset':'confirmed'));
  }catch{setError('Connection failed. Try again or request a new email.')}
  finally{setBusy(false)}
 }
 return <main className="auth-shell" style={{padding:18,background:'#f5f8fd'}}>
  <section className="auth-form" style={{background:'white',padding:28,borderRadius:16,width:'min(430px,90vw)',boxShadow:'0 10px 36px #18396112'}}>
   <Logo/>
   <h1>{link?label:'Open your email link'}</h1>
   <p>{!link?'Open the complete link from your most recent email.':reset?'Choose a new password with 12 to 128 characters.':invite?'Continue to choose your client password.':'Confirm that you requested an account with '+company+'.'}</p>
   {error&&<div role="alert" className="error">{error}</div>}
   {link&&<form className="form" onSubmit={apply}>
    {reset&&<><label>New password<input type="password" name="password" autoComplete="new-password" minLength={12} maxLength={128} required/></label>
    <label>Confirm password<input type="password" name="confirmPassword" autoComplete="new-password" minLength={12} maxLength={128} required/></label></>}
    <button type="submit" className="btn blue full" disabled={busy}>{busy?'Please wait…':label}</button>
   </form>}
   <p className="auth-switch"><a href="/">Back to sign in</a></p>
  </section>
 </main>
}
