import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

export class SetupError extends Error {}
export function configuredSupabase() {
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
 const key=(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)?.trim();
 if(!url||!key)throw new SetupError('AJ Portal is not configured. Add the Supabase Project URL and publishable key in Vercel or .env.local.');
 try { const u=new URL(url); if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname)))throw Error(); } catch { throw new SetupError('The Supabase Project URL is invalid.'); }
 return {url,key};
}
export function originFor(request) {
 const incoming=new URL(request.url);
 // Optional configured origin is preferred for hosted deployments.
 if(process.env.AJ_PORTAL_ORIGIN) return new URL(process.env.AJ_PORTAL_ORIGIN).origin;
 const host=request.headers.get('host')||incoming.host;
 const protocol=(process.env.VERCEL==='1'?'https:':incoming.protocol);
 return new URL(protocol+'//'+host).origin;
}
export async function supabaseServer(request) {
 const {url,key}=configuredSupabase();
 const store=await cookies();
 const secure=originFor(request).startsWith('https:');
 return createServerClient(url,key,{
  cookieOptions:{path:'/',httpOnly:true,sameSite:'lax',secure},
  cookies:{
   getAll(){return store.getAll()},
   setAll(items){for(const {name,value,options} of items)store.set(name,value,{...options,httpOnly:true,sameSite:'lax',secure,path:'/'})}
  }
 });
}

// Trusted server-only client for Auth invitations and the restricted email worker. Never expose this key.
export function supabaseService(){
 const {url,key:publicKey}=configuredSupabase();
 const key=(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
 if(!key||key===publicKey)throw new SetupError('Client invitations and email delivery require a server-only SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) in Vercel.');
 return createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
}

export const supabaseInviteAdmin=supabaseService;

// Recovery runs without the browser's session and never replaces it with a recovery session.
export function recoveryClient(){
 const {url,key}=configuredSupabase();
 return createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
}
