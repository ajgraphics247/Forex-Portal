import {after} from 'next/server';
import {supabaseService} from './supabase-server.mjs';
import {smtpConfig,processOutbox} from './smtp.mjs';
export async function drainMailQueue({userId=null,limit=3}={}){
 const c=smtpConfig();
 if(!c.ready||!c.enabled)return {paused:true,claimed:0,sent:0,retry:0,failed:0,uncertain:0};
 return processOutbox(supabaseService(),c,{userId,limit});
}
// Best-effort prompt delivery; database queue plus protected scheduler provides recovery.
export function scheduleMail(userId=null){
 const c=smtpConfig();
 if(!c.ready||!c.enabled)return;
 after(async()=>{try{await drainMailQueue({userId});}catch{console.error('AJ Portal SMTP worker could not complete; the queue retains its state.');}});
}
