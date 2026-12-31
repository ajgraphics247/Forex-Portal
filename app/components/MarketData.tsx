'use client';
import {useEffect,useState} from 'react';
import {ExternalLink,RefreshCw} from 'lucide-react';
import './market-data.css';

const instruments=[
 ['OANDA:EURUSD','EUR/USD','Euro US Dollar'],
 ['OANDA:GBPUSD','GBP/USD','British Pound Sterling US Dollar'],
 ['OANDA:USDJPY','USD/JPY','US Dollar Japanese Yen'],
 ['OANDA:XAUUSD','XAU/USD','Gold US Dollar'],
 ['COINBASE:BTCUSD','BTC/USD','Bitcoin US Dollar'],
 ['OANDA:NAS100USD','NAS100','Nasdaq 100 US Nas 100']
];
const normalize=(text:string)=>text.toLowerCase().replace(/[^a-z0-9]/g,'');

export function MarketTable({filter=''}:{filter?:string}){
 const [term,setTerm]=useState(filter);
 useEffect(()=>{
  const id=setTimeout(()=>setTerm(filter),300);
  return ()=>clearTimeout(id);
 },[filter]);
 const symbols=instruments.filter(row=>row.some(text=>normalize(text).includes(normalize(term))))
   .map(([s,d])=>({s,d}));
 if(!symbols.length)return <p role="status">No matching instruments. Try EUR/USD, gold, Bitcoin or NAS100.</p>;
 return <ProviderFrame kind="market-overview" height={Math.max(245,110+symbols.length*57)}
   options={{showChart:false,showSymbolLogo:true,showFloatingTooltip:true,tabs:[{title:'Watchlist',symbols}]}}/>;
}

export function Calendar(){
 return <ProviderFrame kind="events" height={650} options={{importanceFilter:'-1,0,1',countryFilter:'us,eu,gb,jp,ca,au,nz,ch,cn,de,fr,in'}}/>;
}

// Load the provider in its own origin. Only fixed widget settings and symbols
// are included, never the client's search text, referral code or account data.
function ProviderFrame({kind,options,height}:{kind:'events'|'market-overview',options:Record<string,unknown>,height:number}){
 const events=kind==='events';
 const label=events?'Economic calendar':'Market watch';
 const url=events?'https://www.tradingview.com/economic-calendar/':'https://www.tradingview.com/markets/';
 const [attempt,retry]=useState(0);
 const config={width:'100%',height:'100%',locale:'en',colorTheme:'light',isTransparent:false,...options};
 const src='https://www.tradingview-widget.com/embed-widget/'+kind+'/?locale=en#'+encodeURIComponent(JSON.stringify(config));
 return <div className="market-feed">
  <Feed key={src+':'+attempt} src={src} label={label} height={height}/>
  <div className="market-tools">
   <a href={url} target="_blank" rel="noopener noreferrer">{label} by TradingView <ExternalLink size={14}/></a>
   <button type="button" onClick={()=>retry(n=>n+1)}><RefreshCw size={15}/> Reload</button>
  </div>
 </div>
}

function Feed({src,label,height}:{src:string,label:string,height:number}){
 const [status,setStatus]=useState<'loading'|'slow'|'offline'|'loaded'>('loading');
 useEffect(()=>{
  const offline=()=>setStatus('offline');
  const online=()=>setStatus('slow');
  if(!navigator.onLine)offline();
  const timer=setTimeout(()=>setStatus(s=>s==='loading'?'slow':s),15000);
  window.addEventListener('offline',offline);
  window.addEventListener('online',online);
  return ()=>{clearTimeout(timer);window.removeEventListener('offline',offline);window.removeEventListener('online',online)};
 },[]);
 return <>
  {status!=='loaded'&&<p className="market-status" role="status">{status==='loading'?'Loading '+label.toLowerCase()+'…':status==='offline'?'Offline. Data may be out of date. Reconnect and reload.':'If data is missing, reload or open TradingView below.'}</p>}
  <iframe title={label+' by TradingView'} referrerPolicy="no-referrer" src={src}
   style={{height:status==='offline'?0:height}} onLoad={()=>setStatus(navigator.onLine?'loaded':'offline')} onError={()=>setStatus('slow')}/>
 </>;
}
