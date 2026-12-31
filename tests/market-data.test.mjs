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

import {encrypt,decrypt,publicSettings,draft,destination,validateUrl} from '../lib/market-settings.mjs';
test('Admin credentials are encrypted, scoped and redacted',()=>{
 process.env.SUPABASE_SECRET_KEY='test-only-secret';
 const value=draft({url:'https://api.example.com/quotes',auth:'bearer',key:'secret-token'});
 const sealed=encrypt('quotes',value);
 assert.equal(sealed.includes(value.key),false);
 assert.deepEqual(decrypt('quotes',sealed),value);
 assert.throws(()=>decrypt('calendar',sealed));
 const result=publicSettings({quotes:{sealed},calendar:{}});
 assert.equal(result.quotes.hasKey,true);
 assert.equal(JSON.stringify(result).includes(value.key),false);
 assert.equal(JSON.stringify(result).includes(sealed),false);
 assert.equal(draft({...value,key:''},value).key,value.key);
 assert.throws(()=>draft({...value,url:'https://another.example.com',key:''},value));
 assert.throws(()=>draft({...value,auth:'x-api-key',key:''},value));
 assert.equal(draft({...value,auth:'none'},value).key,'');
});
test('External provider destinations are public HTTPS endpoints only',async()=>{
 for(const url of ['http://example.com','https://127.0.0.1','https://[::1]','https://localhost','https://api.example.com:444','https://user:pass@example.com','https://api.example.com/?api_key=abc'])assert.throws(()=>validateUrl(url));
 const url='https://api.example.com/data';
 for(const address of ['127.0.0.1','10.0.0.1','169.254.169.254','::1','::ffff:192.168.0.1'])await assert.rejects(()=>destination(url,async()=>[{address}]));
 assert.equal((await destination(url,async()=>[{address:'8.8.8.8',family:4}])).family,4);
});
