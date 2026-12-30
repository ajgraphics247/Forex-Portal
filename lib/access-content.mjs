import {parseDocument} from 'htmlparser2';
import serialize from 'dom-serializer';
import {cleanEmail} from './email-html.mjs';
import {fieldFor,directFields,eventFields} from './template-fields.mjs';

const specific=['document_type',...directFields,'ticket_id','ticket_subject','request_amount','request_status','request_type','account_name','account_type'];
const variable=/{{([a-z_]+)}}/g;
export function templateIssue(event,subject,body){
 const allowed=[...eventFields(event),'portal_link'];
 for(const [,key] of (subject+' '+body).matchAll(variable)){
  if(specific.includes(key)&&!allowed.includes(key))return 'The variable {{'+key+'}} is unavailable for this event.';
 }
 if(directFields.some(k=>subject.includes('{{'+k+'}}')))return 'Insert links in the email message only.';
 if(!fieldFor(event))return '';
 try{renderAccess(event,{body,subject},{},'https://example.invalid','https://example.invalid/demo');return ''}
 catch{return 'Use {{'+fieldFor(event)+'}} as the full link address or on its own in the message. Keep other links separate.'}
}
export function renderAccess(event,t,user,origin,url){
 const doc=parseDocument(cleanEmail(t.body));
 const name=(t.name||user.user_metadata?.name||'Client').trim();
 const now=new Date().toISOString();
 const fields={client_name:name,first_name:name.split(' ')[0],last_name:name.replace(/^[^ ]+ */,''),
  client_email:user.email,client_id:user.id,client_country:t.country||user.user_metadata?.country||'',
  client_status:t.status||'active',registration_date:String(t.created||user.created_at||now).slice(0,10),
  portal_name:'AJ Portal',current_year:now.slice(0,4),current_date:now.slice(0,10),current_time:now.slice(11,16)};
 const expand=s=>s.replace(variable,(full,key)=>Object.hasOwn(fields,key)?String(fields[key]??''):full);
 const key=fieldFor(event),token='{{'+key+'}}';
 let found=false;
 function visit(node,inAnchor=false){
  if(node.type==='text'){
   const parts=node.data.split(/({{(?:verification_link|password_reset_link|invitation_link|portal_link)}})/);
   if(parts.length>1){
    if(inAnchor||parts.some((part,i)=>i%2&&part!==token&&part!=='{{portal_link}}'))throw Error('Invalid link context');
    const result=[];
    for(const [i,part] of parts.entries()){
     if(i%2===0){if(part)result.push(Object.assign(node.cloneNode(),{data:expand(part)}));continue}
     const a=parseDocument('<a href="#">Link</a>').children[0];
     const address=part==='{{portal_link}}'?origin:url;
     a.attribs.href=address;a.children[0].data=address;result.push(a);
     if(part===token)found=true;
    }
    return result;
   }
   node.data=expand(node.data);
  }
  if(node.attribs)for(const [attr,value] of Object.entries(node.attribs)){
   if(!directFields.some(k=>value.includes('{{'+k+'}}')))continue;
   if(node.name!=='a'||attr!=='href'||(value!==token&&value!=='{{portal_link}}'))throw Error('Invalid link location');
   if(value===token&&node.children.length)found=true;
   node.attribs.href=value==='{{portal_link}}'?origin:url;
  }
  if(node.children)node.children=node.children.flatMap(child=>visit(child,inAnchor||node.name==='a'));
  return [node];
 }
 visit(doc);
 if(!found&&event!=='password_changed')throw Error('Missing required link');
 return {subject:expand(t.subject),body:serialize(doc,{encodeEntities:'utf8'})};
}
