import test from 'node:test';
import assert from 'node:assert/strict';
import {rates,schedule,validateFeed,external} from '../lib/market-data.mjs';
test('Daily rates preserve orientation and date',()=>{
 const data=rates(['EUR','JPY'].map(quote=>({quote,base:'USD',rate:2,date:'2026-12-30'})),Date.parse('2026-12-31'));
 assert.deepEqual(data.map(x=>x.price),[0.5,2]);
 assert.equal(data[0].asOf,'2026-12-30');
});
test('Release times use US daylight saving, UTC, and folded lines',()=>{
 for(const [date,hour] of [['20260701',12],['20260101',13]]){
  const t='BEGIN:VEVENT\nSUMMARY:Employment\n Situation\nDTSTART;TZID=US-Eastern:'+date+'T083000\nEND:VEVENT';
  const rows=schedule(t,Date.UTC(2026,date==='20260701'?6:0,1));
  assert.equal(rows[0].title,'EmploymentSituation');
  assert.equal(new Date(rows[0].time).getUTCHours(),hour);
  assert.equal(new Date(schedule(t.replace(';TZID=US-Eastern','').replace('083000','083000Z'),Date.parse(rows[0].time))[0].time).getUTCHours(),8);
 }
});
test('External connection checks signed request, schema and freshness',async()=>{
 const old=globalThis.fetch;
 process.env.MARKET_QUOTES_URL='https://example.invalid/quotes';
 process.env.MARKET_QUOTES_KEY='example';
 try{
  globalThis.fetch=async(url,opts)=>{
   assert.equal(opts.headers.Authorization,'Bearer example');
   return Response.json({quotes:[{symbol:'NAS100',price:123,asOf:new Date().toISOString()}]});
  };
  assert.equal((await external('quotes',true)).rows[0].price,123);
  assert.throws(()=>validateFeed('quotes',{quotes:[{symbol:'BTC/USD',price:5,asOf:'2020-01-01T00:00:00Z'}]}));
  assert.throws(()=>validateFeed('calendar',{calendar:[]}));
  assert.equal(validateFeed('calendar',{calendar:[{time:'2030-01-02T10:00:00Z',country:'GB',currency:'GBP',title:'Release'}]},Date.UTC(2029,11,31)).length,1);
 }finally{globalThis.fetch=old}
});
