import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeTestRegistrations,seedRegistrations} from '../scripts/seed-registrations.mjs';

test('50 unique, fictional email-confirmed self-registration fixtures; repeat run does not overwrite decisions',async()=>{
 const fixtures=makeTestRegistrations();
 assert.equal(fixtures.length,50);
 assert.equal(new Set(fixtures.map(f=>f.email)).size,50);
 assert.ok(fixtures.every(f=>f.name.startsWith('TEST Client ')&&f.email.endsWith('@seed.aj-portal.invalid')));
 const rows=[],calls=[];
 const mock={
  from(table){assert.equal(table,'aj_profiles');return {select(){return {async in(field,emails){assert.equal(field,'email');return {data:rows.filter(r=>emails.includes(r.email)),error:null}}}}}},
  auth:{admin:{async createUser(p){assert.equal(p.email_confirm,true);assert.ok(p.password.length>=40);assert.ok(p.user_metadata.aj_test_registration);calls.push(p.email);const id='user-'+calls.length;rows.push({id,email:p.email,role:'client',registration_source:'self',registration_status:'Pending',email_verified:true});return {data:{user:{id}},error:null}}}}
 };
 const first=await seedRegistrations(mock,fixtures,()=>{});
 assert.deepEqual(first,{created:50,skipped:0,total:50,pending:50});
 rows[0].registration_status='Rejected';rows[1].registration_status='Verified';
 const next=await seedRegistrations(mock,fixtures,()=>{});
 assert.deepEqual(next,{created:0,skipped:50,total:50,pending:48});
 assert.equal(calls.length,50);
 rows[0].role='admin';await assert.rejects(()=>seedRegistrations(mock,fixtures,()=>{}),/non-client or invited/);
});
