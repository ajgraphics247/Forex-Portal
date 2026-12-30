import { NextResponse } from 'next/server';
import { supabaseServer, originFor } from '../../../lib/supabase-server.mjs';
export const dynamic='force-dynamic';
export async function GET(request){
 const code=new URL(request.url).searchParams.get('code');
 let success=false;
 if(code)try{
  const supabase=await supabaseServer(request);
  const {error}=await supabase.auth.exchangeCodeForSession(code);
  success=!error;
 }catch{}
 const dest=new URL('/',originFor(request));
 dest.searchParams.set('auth',success?'confirmed':'confirmation_failed');
 return NextResponse.redirect(dest,{headers:{'Cache-Control':'private, no-store'}});
}
