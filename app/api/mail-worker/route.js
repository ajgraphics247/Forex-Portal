import {timingSafeEqual} from 'node:crypto';
import {drainMailQueue} from '../../../lib/mail-worker.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
export async function GET(request){
 const secret=process.env.CRON_SECRET||'',supplied=request.headers.get('authorization')||'';
 const expected=Buffer.from('Bearer '+secret),provided=Buffer.from(supplied);
 if(secret.length<16||expected.length!==provided.length||!timingSafeEqual(expected,provided))return json({error:'Unauthorized'},401);
 try{return json(await drainMailQueue({limit:10}));}
 catch{console.error('AJ Portal scheduled SMTP worker failed.');return json({error:'Email worker failed; check configuration and queue.'},503);}
}
