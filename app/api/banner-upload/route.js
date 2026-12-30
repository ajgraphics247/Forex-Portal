import {supabaseServer,originFor} from '../../../lib/supabase-server.mjs';
import {randomUUID} from 'node:crypto';
export const runtime='nodejs';
const MAX=3*1024*1024, BUCKET='aj-promotional-banners';
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export async function POST(request){
 try{
 const origin=request.headers.get('origin');
 if(request.headers.get('sec-fetch-site')==='cross-site'||(origin&&origin!==originFor(request)))return reply({error:'Invalid origin.'},403);
 const s=await supabaseServer(request);const {data:auth}=await s.auth.getUser();
 if(!auth?.user)return reply({error:'Sign in first.'},401);
 const {data:profile}=await s.from('aj_profiles').select('role,status,invite_pending').eq('id',auth.user.id).maybeSingle();
 const {data:permissions}=await s.rpc('aj_my_permissions');
 if(!profile||profile.status!=='active'||profile.invite_pending||!['admin','back_office'].includes(profile.role)||!permissions?.includes('ib_review'))return reply({error:'IB review permission required.'},403);
 if(Number(request.headers.get('content-length')||0)>MAX+65536)return reply({error:'Image exceeds 3 MB.'},413);
 const reader=request.body?.getReader();if(!reader)return reply({error:'Missing file.'},400);
 const chunks=[];let size=0;while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX+65536){await reader.cancel();return reply({error:'Image exceeds 3 MB.'},413);}chunks.push(Buffer.from(value));}
 const form=await new Response(Buffer.concat(chunks),{headers:{'Content-Type':request.headers.get('content-type')||''}}).formData();
 const file=form.get('file');if(!file||typeof file==='string'||!file.size||file.size>MAX)return reply({error:'Choose an image up to 3 MB.'},400);
 const b=Buffer.from(await file.arrayBuffer());let ext='',mime='';
 if(b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){ext='png';mime='image/png';}else if(b[0]===255&&b[1]===216&&b[2]===255){ext='jpg';mime='image/jpeg';}else if(b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'){ext='webp';mime='image/webp';}else if(['GIF87a','GIF89a'].includes(b.toString('ascii',0,6))){ext='gif';mime='image/gif';}
 if(!ext||mime!==file.type)return reply({error:'Choose a valid PNG, JPG, WebP or GIF image.'},415);
 const path=`${auth.user.id}/${randomUUID()}.${ext}`;
 const {error}=await s.storage.from(BUCKET).upload(path,b,{contentType:mime,upsert:false});if(error)return reply({error:'Upload failed. Check the banner storage migration and permissions.'},502);
 return reply({url:s.storage.from(BUCKET).getPublicUrl(path).data.publicUrl},201);
 }catch{return reply({error:'Unable to upload image.'},500);}
}
