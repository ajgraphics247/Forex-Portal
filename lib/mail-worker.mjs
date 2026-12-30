import {mailOrigin} from './auth-mail.mjs';
import {after} from 'next/server';
import {supabaseService} from './supabase-server.mjs';
import {loadSmtp,deliveryConfig} from './smtp-settings.mjs';
import {processOutbox} from './smtp.mjs';
export async function drainMailQueue({userId=null,limit=3}={}){
 const c=await loadSmtp();
 if(!c.ready||!c.enabled)return {paused:true,claimed:0,sent:0,retry:0,failed:0,uncertain:0};
 return processOutbox(supabaseService(),await deliveryConfig(c),{userId,limit,portalOrigin:mailOrigin()});
}
// Best-effort prompt delivery; database queue plus protected scheduler provides recovery.
export function scheduleMail(userId=null){
 after(async()=>{try{await drainMailQueue({userId});}catch{console.error('AJ Portal SMTP worker could not complete; the queue retains its state.');}});
}
