import { NextResponse } from 'next/server';
import { supabaseServer, originFor } from '../../../lib/supabase-server.mjs';
import {scheduleMail} from '../../../lib/mail-worker.mjs';
export const dynamic='force-dynamic';
export const runtime='nodejs';
export const maxDuration=60;
export async function GET(request) {
 const url=new URL(request.url);
 const token_hash=url.searchParams.get('token_hash'), type=url.searchParams.get('type');
 let success=false;
 if(token_hash&&['email','signup','invite'].includes(type))try{
  const supabase=await supabaseServer(request);
  const {data,error}=await supabase.auth.verifyOtp({token_hash,type});
  success=!error;
  if(success&&data?.user?.id)scheduleMail(data.user.id);
 }catch{}
 const dest=new URL('/',originFor(request));
 dest.searchParams.set('auth',success?'confirmed':'confirmation_failed');
 return NextResponse.redirect(dest,{headers:{'Cache-Control':'private, no-store'}});
}
