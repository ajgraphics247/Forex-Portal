import {createClient} from '@supabase/supabase-js';
import {configuredSupabase} from './supabase-server.mjs';
export async function publicBrand(name,args={}){
 const {url,key}=configuredSupabase();
 const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}});
 const {data,error}=await client.rpc(name,args).abortSignal(AbortSignal.timeout(4500));
 if(error)throw Error('Branding unavailable');
 return data;
}
