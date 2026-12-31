export const header='ticket,symbol,type,volume,open_price,sl,tp,pnl_usd,opened_utc,closed_utc';
export function parseReport(text){
 const [first,...lines]=text.trim().split(/\r?\n/).filter(s=>s.trim());
 const split=s=>s.split(',').map(x=>x.trim().replace(/^"(.*)"$/,'$1'));
 if(split(first).join(',').toLowerCase()!==header)throw Error('Use the CSV template column names and order.');
 if(!lines.length||lines.length>250)throw Error('Import between 1 and 250 rows per file.');
 const seen=new Set();
 return lines.map((line,i)=>{
  const fields=split(line);
  const [ticket,symbol,type,volume,price,sl,tp,pnl,opened,closed]=fields;
  function fail(field){throw Error('Row '+(i+2)+': check '+field+'.')}
  if(fields.length!==10)fail('the number of columns');
  if(!/^[\w.-]{1,40}$/.test(ticket)||seen.has(ticket))fail('ticket (must be unique)');
  seen.add(ticket);
  if(!/^[\w./#-]{1,30}$/.test(symbol)||!/^(buy|sell)$/i.test(type))fail('symbol or type');
  if(![volume,price,sl||'0',tp||'0'].every(x=>/^\d+(\.\d{1,10})?$/.test(x))||+volume<=0||+price<=0)fail('volume or price');
  if(!/^[+-]?\d+(\.\d{1,2})?$/.test(pnl))fail('USD P/L');
  function time(x){
   if(!/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d)?Z?$/.test(x))fail('UTC date and time');
   const ts=x.replace(' ','T').replace(/Z$/,'');
   const date=new Date(ts+'Z');
   if(!Number.isFinite(+date)||!date.toISOString().startsWith(ts))fail('UTC date and time');
   return date.toISOString();
  }
  const start=time(opened),end=closed?time(closed):null;
  if(end&&end<start)fail('closing time');
  return {ticket,symbol:symbol.toUpperCase(),side:type.toLowerCase()==='buy'?'Buy':'Sell',volume,price,sl:sl||null,tp:tp||null,pnl,opened:start,closed:end};
 });
}
export const utcDay=x=>new Date(x).toISOString().slice(0,10);
export function filterTrades(rows,ids,symbol,status,from,to){
 return rows.filter(r=>{
  const day=utcDay(r.closed||r.opened);
  return ids.has(r.account_id)&&(!symbol||r.symbol===symbol)&&(!status||status===(r.closed?'Closed':'Open'))&&(!from||day>=from)&&(!to||day<=to);
 });
}
export function analyze(rows){
 let wins=0,losses=0,total=0,profit=0,loss=0,best=-Infinity,worst=Infinity,minutes=0,last='';
 const monthly=new Map();
 for(const r of rows){
  if(!r.closed)continue;
  const cents=Math.round(Number(r.pnl)*100),month=utcDay(r.closed).slice(0,7);
  monthly.set(month,(monthly.get(month)||0)+cents);
  if(month>last)last=month;
  total++;
  if(cents>0){wins++;profit+=cents}
  if(cents<0){losses++;loss+=cents}
  best=Math.max(best,cents);worst=Math.min(worst,cents);
  minutes+=(Date.parse(r.closed)-Date.parse(r.opened))/60000;
 }
 if(!total)return null;
 const months=Array.from({length:6},(_,i)=>{
  const date=new Date(last+'-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+i-5);
  const key=utcDay(date).slice(0,7);
  return {key,value:monthly.get(key)||0};
 });
 return {total,wins,losses,flat:total-wins-losses,rate:wins/total*100,profit,loss,best,worst,net:profit+loss,duration:Math.round(minutes/total),months};
}
