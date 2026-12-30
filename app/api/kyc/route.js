import {scheduleMail} from '../../../lib/mail-worker.mjs';
import { supabaseServer, originFor, SetupError } from '../../../lib/supabase-server.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const BUCKET='aj-portal-kyc-private', MAX=3*1024*1024, MAX_BODY=MAX+64*1024;
const allowedMime=new Set(['image/jpeg','image/png','application/pdf']);
const validId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const headers={'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(data,status=200)=>Response.json(data,{status,headers});
const error=(message,status=400)=>json({error:message},status);
function fail(e){
 if(e instanceof SetupError)return error(e.message,503);
 // Never log file contents, original filenames, storage paths or document identifiers.
 console.error('AJ Portal KYC error:',e?.code||e?.name||'unknown');
 return error('Document service temporarily unavailable. Contact support or check the KYC migration.',500);
}
const sameOrigin=request=>{
 const o=request.headers.get('origin');
 return request.headers.get('sec-fetch-site')!=='cross-site'&&(!o||o===originFor(request));
};
async function identity(request){
 const s=await supabaseServer(request);
 const {data,error:authError}=await s.auth.getUser();
 if(authError||!data?.user)return {s,profile:null};
 const {data:profile,error:profileError}=await s.from('aj_profiles').select('id,role,status,invite_pending').eq('id',data.user.id).maybeSingle();
 if(profileError)throw profileError;
 return {s,profile:profile?.status==='active'&&!profile.invite_pending?profile:null};
}
function sniff(bytes){
 if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(bytes.length>=5&&bytes.subarray(0,5).toString('ascii')==='%PDF-')return 'application/pdf';
 return '';
}
async function boundedForm(request){
 if(!request.headers.get('content-type')?.startsWith('multipart/form-data'))throw new Error('multipart');
 if(Number(request.headers.get('content-length')||0)>MAX_BODY)throw new Error('oversize');
 const reader=request.body?.getReader();if(!reader)throw new Error('multipart');
 const parts=[];let total=0;
 try{
  while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BODY){await reader.cancel();throw new Error('oversize')}parts.push(Buffer.from(value))}
 }finally{reader.releaseLock()}
 return new Response(Buffer.concat(parts),{headers:{'Content-Type':request.headers.get('content-type')}}).formData();
}
async function discard(s,id,path){
 // Removal must go through Storage API, never SQL. Cancel RPC refuses if the object still exists.
 await s.storage.from(BUCKET).remove([path]);
 const {error}=await s.rpc('aj_kyc_cancel',{p_id:id});
 return !error;
}
export async function POST(request){
 try{
  if(!sameOrigin(request))return error('Invalid request origin.',403);
  const {s,profile}=await identity(request);
  if(!profile)return error('Sign in with an active client account.',401);
  if(profile.role!=='client')return error('Only clients can submit KYC documents.',403);
  let form;try{form=await boundedForm(request)}catch(e){return error(e.message==='oversize'?'File must be at most 3 MB.':'Invalid document upload.',e.message==='oversize'?413:400)}
  if(form.getAll('file').length!==1||form.getAll('kind').length!==1)return error('Upload one document at a time.');
  const file=form.get('file'),kind=form.get('kind');
  if(!['identity','address'].includes(kind)||form.get('consent')!=='true')return error('Choose a document category and confirm the review notice.');
  if(!file||typeof file==='string'||!allowedMime.has(file.type)||!file.size||file.size>MAX)return error('Choose a JPEG, PNG, or PDF up to 3 MB.',file?.size>MAX?413:400);
  const bytes=Buffer.from(await file.arrayBuffer());
  if(sniff(bytes)!==file.type)return error('The file content does not match a supported document format.',415);
  const {data:draft,error:beginErr}=await s.rpc('aj_kyc_begin_upload',{p_kind:kind,p_mime_type:file.type,p_size:bytes.length,p_consent:true});
  if(beginErr){if(beginErr.code==='P0001')return error(beginErr.message,409);throw beginErr}
  if(!draft?.id||!draft?.path)throw new Error('ReservationError');
  const {error:uploadErr}=await s.storage.from(BUCKET).upload(draft.path,bytes,{contentType:file.type,upsert:false,cacheControl:'0'});
  if(uploadErr){await discard(s,draft.id,draft.path);return error('File could not be uploaded. Retry or discard the unfinished upload.',502)}
  const {error:finishErr}=await s.rpc('aj_kyc_finalize',{p_id:draft.id});
  if(finishErr){await discard(s,draft.id,draft.path);return error('Document submission could not be completed. Retry or discard the unfinished upload.',409)}
  scheduleMail(profile.id);
  return json({ok:true,id:draft.id},201);
 }catch(e){return fail(e)}
}
export async function DELETE(request){
 try{
  if(!sameOrigin(request))return error('Invalid request origin.',403);
  const {s,profile}=await identity(request);
  if(!profile)return error('Sign in to continue.',401);
  if(profile.role!=='client')return error('Client access required.',403);
  const id=new URL(request.url).searchParams.get('document');
  if(!validId(id))return error('Invalid document.');
  const {data:doc,error:lookupErr}=await s.from('aj_kyc_documents').select('id,user_id,status,storage_path').eq('id',id).eq('user_id',profile.id).eq('status','Uploading').maybeSingle();
  if(lookupErr)throw lookupErr;
  if(!doc)return error('Unfinished upload not found.',404);
  if(!await discard(s,doc.id,doc.storage_path))return error('Unable to discard the unfinished upload. Try again.',409);
  return json({ok:true});
 }catch(e){return fail(e)}
}
export async function GET(request){
 try{
  const {s,profile}=await identity(request);
  if(!profile)return error('Sign in to continue.',401);
  const url=new URL(request.url),id=url.searchParams.get('document');
  if(!validId(id))return error('Invalid document.');
  const staff=profile.role==='back_office'||(profile.role==='admin'&&url.searchParams.get('workspace')==='back-office');
  if(!staff&&profile.role!=='client')return error('Back Office access required.',403);
  if(staff){const {data:permissions,error:permErr}=await s.rpc('aj_my_permissions');if(permErr)throw permErr;if(!Array.isArray(permissions)||!permissions.includes('kyc_review'))return error('KYC review permission required.',403);}
  let lookup=s.from('aj_kyc_documents').select('id,user_id,kind,status,storage_path,mime_type,size_bytes').eq('id',id).neq('status','Uploading');
  if(!staff)lookup=lookup.eq('user_id',profile.id);
  const {data:doc,error:lookupErr}=await lookup.maybeSingle();
  if(lookupErr)throw lookupErr;
  if(!doc)return error('Document not found.',404);
  const {data:blob,error:downloadErr}=await s.storage.from(BUCKET).download(doc.storage_path);
  if(downloadErr||!blob)return error('Document file unavailable.',404);
  if(blob.size!==doc.size_bytes||blob.size>MAX)return error('Document file does not match its record.',422);
  const bytes=Buffer.from(await blob.arrayBuffer());
  if(sniff(bytes)!==doc.mime_type)return error('Document format could not be verified. Request resubmission.',415);
  const ext=doc.mime_type==='image/jpeg'?'jpg':doc.mime_type==='image/png'?'png':'pdf';
  return new Response(bytes,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="aj-kyc-'+doc.kind+'-'+doc.id.slice(0,8)+'.'+ext+'"','Content-Security-Policy':'sandbox'}});
 }catch(e){return fail(e)}
}
