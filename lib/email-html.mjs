import sanitize from 'sanitize-html';
import {convert} from 'html-to-text';

const properties=('color background background-color font font-size font-family font-weight font-style line-height text-decoration text-align text-transform letter-spacing vertical-align white-space word-break overflow-wrap display width height min-width max-width min-height max-height border border-collapse border-spacing border-radius border-color border-width border-style padding margin list-style-type').split(' ');
for(const edge of ['left','right','top','bottom'])for(const key of ['margin','padding','border'])properties.push(key+'-'+edge);
const styles=Object.fromEntries(properties.map(k=>[k,[/^(?!.*(?:url|expression|var)\s*\()[a-z0-9 .,%"'#()/+-]+$/i]]));
export function cleanEmail(html){
 return sanitize(html,{
  allowedTags:[...sanitize.defaults.allowedTags,'img','font','center','s','strike','u'],
  allowedAttributes:{'*':['style','align','width','height','valign','bgcolor','dir','title','role'],a:['href'],font:['color','size','face'],img:['src','alt'],table:['border','cellpadding','cellspacing'],td:['colspan','rowspan']},
  allowedClasses:{table:['aj-bars','aj-details'],td:['aj-mark']},
  allowedStyles:{'*':styles},allowedSchemes:['https','http','mailto','tel'],allowProtocolRelative:false,
  allowedSchemesByTag:{img:['https']}, nestingLimit:40
 });
}
export function mailParts(message){
 if(!message.is_html)return {text:String(message.body)};
 const html=cleanEmail(String(message.body));
 return {html,text:convert(html,{wordwrap:false,selectors:[
  {selector:'table.aj-bars',format:'skip'},{selector:'td.aj-mark',format:'skip'},
  {selector:'table.aj-details',format:'dataTable',options:{colSpacing:3,rowSpacing:0,leadingLineBreaks:2,trailingLineBreaks:2,maxColumnWidth:64}}
 ]})};
}
