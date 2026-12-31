import {supabaseServer,originFor} from '../../../lib/supabase-server.mjs';
import {publicBrand} from '../../../lib/public-brand.mjs';
import {optimize} from '../../../lib/brand-image.mjs';
export const runtime='nodejs';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request){
 const q=new URL(request.url).searchParams,kind=q.get('kind'),version=q.get('v');
 if(!['logo','icon'].includes(kind)||!/^[a-f0-9-]{36}$/i.test(version||''))return reply({},400);
 try{
  const data=await publicBrand('aj_brand_image',{p_kind:kind,p_version:version});
  if(!data)return reply({},404);
  return new Response(Buffer.from(data,'base64'),{headers:{'Content-Type':'image/png','X-Content-Type-Options':'nosniff','Cache-Control':'public,max-age=86400,immutable'}});
 }catch{return reply({},503)}
}
export async function POST(request){
 if(request.headers.get('origin')!==originFor(request)||!request.headers.get('content-type')?.startsWith('multipart/form-data'))return reply({error:'Invalid request.'},403);
 const size=Number(request.headers.get('content-length'));
 if(!size||size>3300000)return reply({error:'Choose a logo up to 2 MB and an icon up to 1 MB.'},413);
 try{
  const s=await supabaseServer(request);
  const {data:access,error}=await s.rpc('aj_my_admin_sections');
  if(error||!access?.full)return reply({error:'Full administrator required.'},403);
  const form=await request.formData();
  const company=String(form.get('company')||'').trim(),color=String(form.get('color')||'');
  if(!company||company.length>80||/[\x00-\x1f\x7f]/.test(company)||!/^#[a-f0-9]{6}$/i.test(color))return reply({error:'Check the company name and color.'},400);
  const args={p_version:form.get('version'),p_company:company,p_color:color};
  for(const name of ['logo','icon']){
   const file=form.get(name);
   try{args['p_'+name]=file?await optimize(file,name==='icon'):form.get('remove-'+name)==='yes'?'':null}
   catch{return reply({error:'Invalid '+name+'. Use a still PNG, JPG or WebP up to 16 megapixels within the upload limit.'},400)}
  }
  const result=await s.rpc('aj_brand_save',args);
  if(result.error)return reply({error:result.error.code==='P0001'?result.error.message:'Unable to save branding. Check migration 0038.'},409);
  return reply(result.data);
 }catch{return reply({error:'Branding could not be saved. Please retry.'},503)}
}
