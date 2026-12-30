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
 if(['kyc_submitted','kyc_document_approved'].includes(event))return ['document_type'];
 if(/^(investor|trading)_password_/.test(event))return ['account_name','account_type'];
 if(/^(funding_|withdrawal_|deposit_|demo_funding_)/.test(event))return ['request_type','request_amount','request_status','account_type'];
 if(/^(live_|demo_)/.test(event))return ['account_type','account_name'];
 return [];
}

export const groups={
 "Account": [
  "email_verification",
  "client_invitation",
  "welcome",
  "profile_updated",
  "account_reactivated"
 ],
 "KYC": [
  "kyc_submitted",
  "kyc_document_approved",
  "kyc_verified",
  "kyc_rejected"
 ],
 "Passwords": [
  "password_reset",
  "password_changed",
  "portal_password_set",
  "investor_password_requested",
  "investor_password_changed",
  "trading_password_requested",
  "trading_password_changed"
 ],
 "Tickets": [
  "ticket_received",
  "ticket_reply",
  "ticket_resolved"
 ],
 "Trading accounts": [
  "live_created",
  "live_review_ready",
  "live_approved",
  "live_rejected"
 ],
 "Withdrawals": [
  "withdrawal_received",
  "withdrawal_approved",
  "withdrawal_reviewed",
  "withdrawal_rejected"
 ],
 "Deposits": [
  "deposit_received",
  "deposit_approved",
  "deposit_reviewed",
  "deposit_rejected"
 ],
 "Demo accounts": [
  "demo_created",
  "demo_funding_status"
 ],
 "General funding": [
  "funding_received",
  "funding_status"
 ]
};
export const extraEvents={
 "kyc_submitted": "KYC Document Submitted",
 "kyc_document_approved": "KYC Document Approved",
 "portal_password_set": "Portal Password Set",
 "ticket_resolved": "Ticket Resolved",
 "live_review_ready": "Live Account Ready for Review",
 "profile_updated": "Profile Updated",
 "account_reactivated": "Account Reactivated",
 "demo_funding_status": "Demo Funding Update",
 "investor_password_requested": "Investor Password Reset Requested",
 "investor_password_changed": "Investor Password Changed",
 "trading_password_requested": "Trading Password Reset Requested",
 "trading_password_changed": "Trading Password Changed",
 "withdrawal_received": "Withdrawal Received",
 "withdrawal_approved": "Withdrawal Approved (Demo)",
 "withdrawal_reviewed": "Withdrawal Reviewed (Live)",
 "withdrawal_rejected": "Withdrawal Rejected",
 "deposit_received": "Deposit Received",
 "deposit_approved": "Deposit Approved (Demo)",
 "deposit_reviewed": "Deposit Reviewed (Live)",
 "deposit_rejected": "Deposit Rejected"
};

export const testOnly=event=>/^(investor|trading)_password_/.test(event);
export function examplesFor(event,now=new Date().toISOString()){
 const demo=event.startsWith('demo_')||event.endsWith('_approved')&&/^(withdrawal|deposit)_/.test(event);
 const examples={client_name:'Aamir Javed',first_name:'Aamir',last_name:'Javed',client_email:'aamir@example.com',client_country:'Pakistan',client_id:'00000000-0000-4000-8000-000000000001',client_status:'active',registration_date:'2026-01-15',portal_name:'AJ Portal',current_date:now.slice(0,10),current_time:now.slice(11,16),current_year:now.slice(0,4)};
 examples.portal_link='https://portal.example.invalid';
 const values={document_type:'identity',account_name:demo?'Demo USD':'Live USD',portal_link:'https://portal.example.invalid',ticket_subject:'Account question',ticket_id:'00000000-0000-4000-8000-000000000005',request_amount:'USD 250.00',request_type:event.startsWith('withdrawal_')?'Withdrawal':'Deposit',request_status:event.endsWith('_rejected')?'Rejected':demo?'Approved':event.endsWith('_received')?'Pending':'Reviewed',account_type:demo?'demo':'live'};
 for(const k of eventFields(event))examples[k]=values[k]||'https://portal.example.invalid/sample/'+k;
 return examples;
}
