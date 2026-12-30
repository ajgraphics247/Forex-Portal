// Optional, test-project-only fixture creator. Does not alter any existing user.
import {createClient} from '@supabase/supabase-js';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const countries=['Pakistan','United Arab Emirates','United Kingdom','United States','India','Saudi Arabia','Canada','Australia','South Africa','Nigeria','Malaysia'];
export function makeTestRegistrations(count=50){
 if(!Number.isInteger(count)||count<1||count>500)throw new Error('Fixture count must be between 1 and 500.');
 return Array.from({length:count},(_,i)=>{
  const number=String(i+1).padStart(3,'0');
  return {name:'TEST Client '+number,email:'aj-registration-'+number+'@seed.aj-portal.invalid',country:countries[i%countries.length]};
 });
}
export async function seedRegistrations(client,fixtures=makeTestRegistrations(),log=console.log){
 const emails=fixtures.map(f=>f.email);
 const existing=await client.from('aj_profiles').select('id,email,role,registration_source,registration_status').in('email',emails);
 if(existing.error)throw new Error('Unable to read test profiles. Apply portal migrations through 0025 and check the server key.');
 const byEmail=new Map(existing.data.map(row=>[row.email,row]));
 for(const found of byEmail.values()){
  if(found.role!=='client'||found.registration_source!=='self')throw new Error('A fixture email belongs to a non-client or invited account. Stop without modifying existing users.');
 }
 let created=0,skipped=0;
 for(const f of fixtures){
  if(byEmail.has(f.email)){skipped++;continue;}
  // Auth Admin creates a user and exercises normal trusted database triggers.
  // It does not send a signup verification message; the fake address is pre-confirmed.
  const {data,error}=await client.auth.admin.createUser({
   email:f.email,email_confirm:true,password:randomBytes(36).toString('base64url')+'aA1!',
   user_metadata:{name:f.name,country:f.country,aj_test_registration:true}
  });
  if(error||!data?.user?.id)throw new Error('Fixture creation stopped after '+created+' new users at '+f.email+'. Existing users are untouched; rerun to resume.');
  created++;
 }
 const final=await client.from('aj_profiles').select('id,email,role,registration_source,registration_status,email_verified').in('email',emails);
 if(final.error||final.data.length!==fixtures.length||final.data.some(u=>u.role!=='client'||u.registration_source!=='self'||u.email_verified!==true))throw new Error('Could not verify all fixture profiles. Check that migrations 0024 and 0025 were applied.');
 const counts={created,skipped,total:final.data.length,pending:final.data.filter(u=>u.registration_status==='Pending').length};
 log('Test registrations: '+counts.total+' total; '+created+' created, '+skipped+' already present; '+counts.pending+' pending review.');
 return counts;
}
async function main(){
 const args=process.argv.slice(2);
 const fixtures=makeTestRegistrations();
 if(args.includes('--dry-run')){
  console.log(JSON.stringify(fixtures,null,2));console.log(fixtures.length+' fictional test registrations. Nothing created.');return;
 }
 if(args.length!==1||args[0]!=='--confirm-test-project')throw new Error('Use --dry-run to preview. Use --confirm-test-project only with a separate development/staging Supabase project and SMTP delivery disabled.');
 const url=process.env.AJ_SEED_SUPABASE_URL,key=process.env.AJ_SEED_SUPABASE_SECRET_KEY;
 if(!url||!key)throw new Error('Set AJ_SEED_SUPABASE_URL and AJ_SEED_SUPABASE_SECRET_KEY for a dedicated test project; production portal variables are intentionally ignored.');
 const parsed=new URL(url);
 if(parsed.protocol!=='https:'&&!(parsed.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)))throw new Error('Use HTTPS or a local Supabase URL.');
 if(parsed.username||parsed.password||parsed.search||parsed.hash)throw new Error('Enter only the Supabase project URL.');
 if(key.startsWith('sb_publishable_'))throw new Error('A server-only Supabase secret or legacy service_role key is required.');
 const client=createClient(url,key,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
 await seedRegistrations(client,fixtures);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error(e.message);process.exitCode=1;});
