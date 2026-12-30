export const accessFields={
 email_verification:'verification_link',
 password_reset:'password_reset_link',
 client_invitation:'invitation_link',
 password_changed:'portal_link'
};
export const accessEvents=Object.keys(accessFields);
export const directFields=Object.values(accessFields);
export function fieldFor(event){
 return Object.hasOwn(accessFields,event)?accessFields[event]:null;
}
export function eventFields(event){
 if(fieldFor(event))return fieldFor(event)==='portal_link'?['portal_link']:[fieldFor(event),'portal_link'];
 if(event.startsWith('ticket_'))return ['ticket_id','ticket_subject','account_type'];
 if(event.startsWith('funding_'))return ['request_type','request_amount','request_status','account_type'];
 if(/^(live_|demo_)/.test(event))return ['account_type','account_name'];
 return [];
}
