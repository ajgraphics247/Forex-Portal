export type Brand={company:string;color:string;version:string;logo:boolean;icon:boolean};
export const defaults:Brand={company:'AJ Portal',color:'#195ee8',version:'',logo:false,icon:false};
export const imagePath=(b:Brand,k:'logo'|'icon')=>b[k]?'/api/branding?kind='+k+'&v='+b.version:'';
export const initials=(name:string)=>name===defaults.company?"AJ":!/\s/.test(name)?[...name].slice(0,2).join("").toUpperCase():name.trim().split(/\s+/).flatMap(w=>[...w].slice(0,1)).slice(0,2).join('').toUpperCase()||'AJ';
export function theme(color:string){
 const hex=/^#[a-f0-9]{6}$/i.test(color)?color:defaults.color;
 const rgb=[1,3,5].map(n=>parseInt(hex.slice(n,n+2),16));
 const luminance=(v:number[])=>v.reduce((a,c,i)=>a+[.2126,.7152,.0722][i]*(c<=10?c/3294.6:((c/255+.055)/1.055)**2.4),0);
 let factor=1;
 while(luminance(rgb.map(x=>Math.round(x*factor)))>.183)factor-=.025;
 const shade=(weight:number)=>'#'+rgb.map(n=>Math.round(n*factor*weight).toString(16).padStart(2,'0')).join('');
 return {'--accent':hex,'--blue':shade(1),'--blue-dark':shade(.78),'--deep':shade(.60)};
}
export function favicon(b:Brand){
 if(b.icon)return imagePath(b,'icon');
 if(b.company===defaults.company&&b.color===defaults.color)return '/favicon.svg';
 const text=initials(b.company).replace(/[<>&]/g,'');
 return 'data:image/svg+xml,'+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="13" fill="${theme(b.color)['--blue']}"/><text x="32" y="44" font-family="sans-serif" font-size="32" font-weight="bold" text-anchor="middle" fill="white">${text}</text></svg>`);
}
