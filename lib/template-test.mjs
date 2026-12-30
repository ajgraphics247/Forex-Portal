import {randomUUID} from 'node:crypto';
import {cleanEmail} from './email-html.mjs';
import {renderAccess,templateIssue} from './access-content.mjs';
import {examplesFor,fieldFor,groups} from './template-fields.mjs';
import {sendMessage,transportFor,validMailAddress} from './smtp.mjs';

export function draftTest({recipient,event_code:event,subject,body}){
 if(!validMailAddress(recipient))throw Error('Enter one valid recipient email address.');
 if(!Object.values(groups).flat().includes(event))throw Error('Choose a template event first.');
 if(typeof subject!=='string'||!subject.trim()||subject.length>180||/[\r\n]/.test(subject))throw Error('Enter a subject of up to 180 characters.');
 if(typeof body!=='string'||body.length>60000)throw Error('Use up to 60,000 characters.');
 body=cleanEmail(body);
 if(!body.replace(/<[^>]*>|&nbsp;/gi,'').trim()&&!body.includes('<img '))throw Error('Enter an email message.');
 const problem=templateIssue(event,subject,body);
 if(problem)throw Error(problem);
 const vars=examplesFor(event);
 const expand=value=>value.replace(/{{([a-z_]+)}}/g,(_,key)=>{
  if(!Object.hasOwn(vars,key))throw Error('Unknown variable. Choose one from Insert variable.');
  return vars[key];
 });
 const content={subject:expand(subject),body:expand(body)};
 const key=fieldFor(event);
 if(key)Object.assign(content,renderAccess(event,{subject,body,name:vars.client_name,country:vars.client_country,created:vars.registration_date},
  {email:vars.client_email,id:vars.client_id},vars.portal_link,vars[key]));
 return {id:randomUUID(),recipient,is_html:true,subject:'[TEST] '+content.subject,body:content.body};
}
export async function sendDraftTest(config,draft,factory=transportFor){
 const transport=factory(config);
 try{return await sendMessage(transport,config,draft)}
 finally{transport.close?.()}
}
