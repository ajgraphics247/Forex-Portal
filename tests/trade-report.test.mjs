import test from 'node:test';
import assert from 'node:assert/strict';
import {header,parseReport,analyze,filterTrades} from '../lib/trade-report.mjs';
const row='001,EURUSD,buy,0.10,1.0850,,,150.21,2025-12-31 22:00,2026-01-01 00:00';
test('Trade CSV preserves tickets, rejects malformed data, duplicate tickets and invalid times',()=>{
 const [trade]=parseReport(header+'\n'+row);
 assert.equal(trade.ticket,'001');assert.equal(trade.price,'1.0850');assert.equal(trade.side,'Buy');
 for(const bad of [row+'\n'+row,row.replace('150.21','x'),row.replace('2025','2030'),row.replace('12-31','02-31')])assert.throws(()=>parseReport(header+'\n'+bad));
});
test('Trade filters, breakevens, signed cents, duration and month rollover',()=>{
 const rows=parseReport([header,row,'2,USDJPY,Sell,1,145,,,500,2025-12-31 10:00,','3,GBPUSD,Sell,1,1.25,,,-10.11,2025-12-31 10:00,2025-12-31 11:00','4,GBPUSD,Sell,1,1.25,,,0,2025-12-30 10:00,2025-12-30 11:00'].join('\n')).map(r=>({...r,account_id:'a'}));
 const a=analyze(rows);
 assert.deepEqual([a.total,a.wins,a.losses,a.flat,a.net,a.duration,a.best,a.worst],[3,1,1,1,14010,80,15021,-1011]);
 assert.deepEqual(a.months.slice(-2),[{key:'2025-12',value:-1011},{key:'2026-01',value:15021}]);
 assert.equal(filterTrades(rows,new Set(['a']),'EURUSD','Closed','2026-01-01','2026-01-01').length,1);
 assert.equal(filterTrades(rows,new Set(['b']),'','','','').length,0);
 assert.equal(analyze(filterTrades(rows,new Set(['a']),'','Open','','')),null);
});
