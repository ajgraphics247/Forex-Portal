// Each entry supplies its own subject, headline, message, details, action and note.
// The result is a standalone editable HTML fragment, including the brand header and footer.
import {fieldFor} from './template-fields.mjs';
const messages={};
const when=['Time','{{current_time}} UTC'];
const email=['Email','{{client_email}}'];
const account=['Account','{{account_name}}'];
const mode=['Mode','{{account_type}}'];
const amount=['Amount','{{request_amount}}'];
const status=['Status','{{request_status}}'];
const ticket=[['Subject','{{ticket_subject}}'],['Reference','{{ticket_id}}']];
const secure='If you didn’t make this change, contact support immediately. Never send your password by email.';
const kyc='For your privacy, upload documents only through the KYC verification page. Please don’t email copies.';
const practice='This is a simulation. No real funds moved, and virtual funds cannot be withdrawn as cash.';
function add(id,category,subject,heading,body,details,action,note){
 messages[id]={category,subject,heading,body,details,action,note};
}
add('email_verification','Account setup','Verify your {{portal_name}} email','Verify your email',
 'Confirm your email address to finish setting up your {{portal_name}} account.',[email,['Link type','Single use']],'Verify email',
 'If you didn’t register for an account, you can ignore this message. Keep this link private.');
add('client_invitation','Client invitation','You’re invited to {{portal_name}}','Your invitation is ready',
 'Accept your invitation and choose a password to open your client workspace.',[['Invited email','{{client_email}}'],['Access','Client workspace']],'Accept invitation',
 'Only use this invitation if you expected it. The link works once and should never be forwarded.');
add('welcome','Getting started','Welcome to {{portal_name}}, {{first_name}}','Welcome to {{portal_name}}',
 'Your account is ready. Start by checking your profile, then open Trading accounts to explore demo mode or apply for a live account.',[email,['Registered','{{registration_date}}']],'Open my workspace',
 'You can switch between demo and live views in the portal. Demo balances are virtual.');
add('profile_updated','Profile security','Your {{portal_name}} profile was updated','Profile updated',
 'Your profile details changed. Open Profile to check your full name and country.',[['Profile','{{client_name}}'],['Country','{{client_country}}'],when],'Review my profile',secure);
add('account_reactivated','Account access','You can sign in to {{portal_name}} again','Access restored',
 'You can use your existing email address and password to sign in again. Your account applications and verification results are unchanged.',[email,['Status','{{client_status}}']],'Sign in',
 'If you’ve forgotten your password, choose Forgot password? on the sign-in page.');
add('kyc_submitted','Identity checks','We received your {{document_type}} document','Document received',
 'Your upload is in the review queue. You can check its progress under KYC verification in your workspace.',[['Document','{{document_type}}'],['Status','Pending review'],when],'Check my status',kyc);
add('kyc_document_approved','Identity checks','Your {{document_type}} document was approved','Document approved',
 'Your document passed review. Check the KYC verification page to see whether both required documents have been approved.',[['Document','{{document_type}}'],['Result','Approved']],'Review verification',kyc);
add('kyc_verified','Identity checks','Your {{portal_name}} verification is complete','Verification complete',
 'Both documents passed review. If you have a pending live application, our team can now review it.',[['Identity document','Approved'],['Proof of address','Approved']],'View my accounts',
 'A live account application has its own approval process. You’ll see its status under Trading accounts.');
add('kyc_rejected','Identity checks','Please review your KYC submission','A document needs attention',
 'We couldn’t approve one of your documents. Open KYC verification to read the reason and upload a replacement.',[['Review result','Rejected'],['Next step','Resubmit document']],'Review feedback',kyc);
add('password_reset','Account security','Reset your {{portal_name}} password','Reset your password',
 'Use the button below to choose a new portal password. The link expires and can only be used once.',[email,['Requested at','{{current_time}} UTC']],'Reset password',
 'If you didn’t request a reset, ignore this email. Your current password will keep working.');
add('password_changed','Account security','Your {{portal_name}} password has changed','Password changed',
 'Your portal password was reset successfully. Use your new password the next time you sign in.',[email,when],'Sign in securely',secure);
add('portal_password_set','Account security','Your {{portal_name}} password is set','Your password is set',
 'You’ve completed your invitation and chosen a password. You can now sign in to the client workspace.',[email,when],'Open my workspace',secure);
for(const kind of ['investor','trading']){
 const role=kind==='investor'?'Investor':'Trading';
 add(kind+'_password_requested',role+' access','Reset requested for your '+kind+' password','Password reset requested',
  'We received a request to reset the '+kind+' password for the account below. This request alone does not change your password.',[account,['Credential',role+' password'],when],'Open portal',
  'If you didn’t request this reset, contact support immediately. Never share a password or verification code.');
 add(kind+'_password_changed',role+' access','Your '+kind+' password has changed',role+' password changed',
  'The '+kind+' password for the following account has been updated. Your portal sign-in password is separate.',[account,['Credential',role+' password'],when],'Review my account',secure);
}
add('ticket_received','Client support','Your support ticket is open','We received your ticket',
 'Our support team has your message. Keep this reference handy when you follow up.',[...ticket,['Status','Open']],'View my ticket',
 'Open Support after signing in to see the full conversation. Keep personal documents and passwords out of ticket messages.');
add('ticket_reply','Client support','A new reply is waiting in {{portal_name}}','Support has replied',
 'Our team has responded to your question. Sign in and open Support to read the reply.',ticket,'Read the reply',
 'For privacy, the full reply is available only in your client workspace.');
add('ticket_resolved','Client support','Your support ticket has been resolved','Ticket resolved',
 'Our team marked this ticket as resolved. You can still read the response in Support.',[...ticket,['Status','Resolved']],'View resolution',
 'Still need help? Open a new ticket and include the reference above so the team can find your previous conversation.');
add('live_created','Live accounts','We received your live account application','Application received',
 'Your application is on file. Open KYC verification and check that you’ve submitted proof of identity and proof of address.',[account,['Application','Pending']],'Check my application',
 'A live application requires a separate review. Submitting it does not enable trading or move funds.');
add('live_review_ready','Live accounts','Your live application is ready for review','Ready for review',
 'Your identity and address checks are complete. Our team can now review your pending application.',[account,['Verification','Complete'],['Application','Pending review']],'View application',
 'You can follow the decision under Trading accounts. Trading and payments remain unavailable.');
add('live_approved','Live accounts','Your live account application was approved','Application approved',
 'Our team has approved your onboarding application. Open Trading accounts to see the updated record.',[account,['Decision','Approved']],'View my account',
 'This approval covers onboarding only. Trading, deposits and withdrawals are not connected to a live platform.');
add('live_rejected','Live accounts','Decision on your live account application','Application declined',
 'We couldn’t approve your application. If you’d like help understanding the decision, open a support ticket with the account name below.',[account,['Decision','Rejected']],'Open portal',
 'Use Support for questions about your application. Only upload identity documents through KYC verification.');
for(const kind of ['deposit','withdrawal']){
 const noun=kind==='deposit'?'Deposit':'Withdrawal';
 const details=[amount,mode,status];
 add(kind+'_received',noun+' requests',noun+' request received for {{request_amount}}',noun+' request received',
  'We recorded your '+kind+' request. Open Transactions to check its status and confirm the amount.',details,'View transactions',
  'This receipt confirms your request only. No funds have moved.');
 add(kind+'_approved','Demo transactions','Demo '+kind+' approved for {{request_amount}}','Demo '+kind+' approved',
  'Your practice '+kind+' request was approved. Switch to demo mode and open Transactions to review the record.',details,'View demo activity',practice);
 add(kind+'_reviewed','Live inquiries','Your '+kind+' inquiry has been reviewed',noun+' inquiry reviewed',
  'Our team reviewed your live '+kind+' inquiry. You can find the updated record under Transactions.',details,'View my inquiry',
  'Reviewing an inquiry does not process a '+kind+'. No money moved. Contact Support if you have questions.');
 add(kind+'_rejected',noun+' requests',noun+' request declined for {{request_amount}}',noun+' request declined',
  'Your '+kind+' request was declined. Check the request in Transactions or contact Support for help.',details,'Review my request',
  'No funds moved. If you don’t recognize this request, contact support immediately.');
}
add('demo_created','Demo accounts','Your {{portal_name}} demo account is ready','Start in demo mode',
 'Your practice account is ready to explore. Switch to demo mode and open Trading accounts to see your virtual balance.',[account,mode,['Starting balance','USD 10,000.00 virtual']],'Explore demo mode',
 'Your practice balance has no cash value. Demo activity does not place real trades.');
add('demo_funding_status','Demo transactions','Demo {{request_type}} update for {{request_amount}}','Demo request updated',
 'The status of your practice request has changed. Open Transactions in demo mode to review it.',[['Request','{{request_type}}'],amount,status],'View demo activity',practice);
add('funding_received','Funding requests','We received your {{request_type}} request','Funding request received',
 'Your request is on file. You can follow its progress in Transactions.',[['Request','{{request_type}}'],amount,mode,status],'Track my request',
 'This is a record of your request. No funds have moved.');
add('funding_status','Funding requests','{{request_type}} request update · {{request_status}}','Funding status updated',
 'Your request has a new status. Review the details below and open Transactions if you need the full record.',[['Request','{{request_type}}'],amount,mode,status],'Review transactions',
 'This status applies to the portal record only. No real money moved.');

const table='role="presentation" border="0" cellspacing="0" cellpadding="0"';
const font='font-family:Arial,Helvetica,sans-serif;';
const blue='#195ee8',navy='#102952';
function candles(){
 const ticks=[[12,8],[22,17],[14,5],[26,10],[38,18],[22,8],[36,17],[49,26]];
 return '<table '+table+' class="aj-bars" align="right"><tr>'+ticks.map(([height,base],i)=>
  '<td valign="bottom" style="padding-left:4px;font-size:1px;line-height:1px"><div style="width:6px;height:'+height+'px;background-color:'+(['#81b9ff','#ffffff','#75afff'][i%3])+';border-radius:2px">&nbsp;</div><div style="height:'+base+'px;line-height:'+base+'px">&nbsp;</div></td>').join('')+'</tr></table>';
}
function detailTable(details){
 return '<table '+table+' class="aj-details" width="100%" bgcolor="#f2f7ff" style="width:100%;table-layout:fixed;border-radius:10px;border:1px solid #dce8fa;background-color:#f2f7ff">'+details.map(([label,value],i)=>{
  const style=font+'font-size:14px;line-height:20px;padding:11px 13px;overflow-wrap:anywhere;word-break:break-word;'+(i?'border-top:1px solid #dce8fa;':'');
  return '<tr><td width="38%" style="'+style+'color:#4c6485">'+label+'</td><td align="right" style="'+style+'font-weight:bold;color:'+navy+';text-align:right">'+value+'</td></tr>';
 }).join('\n')+'</table>';
}
export function brandedEmail(code){
 if(!Object.hasOwn(messages,code))return null;
 const {category,subject,heading,body,details,action,note}=messages[code];
 const dest=fieldFor(code)||'portal_link';
 const html=`<table ${table} width="100%" bgcolor="#eef3fb" style="width:100%;background-color:#eef3fb;${font}"><tr><td align="center" style="padding:22px 2%">
<table ${table} width="100%" bgcolor="#ffffff" style="width:100%;max-width:600px;table-layout:fixed;background-color:#ffffff;border:1px solid #dbe6f6;border-radius:16px">
<tr><td style="padding:20px 6%">
<table ${table} width="100%"><tr>
<td class="aj-mark" width="39" height="39" align="center" bgcolor="${blue}" style="${font}width:39px;height:39px;line-height:39px;text-align:center;font-size:19px;font-weight:bold;letter-spacing:-1px;color:#ffffff;background-color:${blue};border-radius:10px">AJ</td>
<td style="${font}padding-left:10px;color:${navy};font-size:21px;letter-spacing:-0.6px;line-height:26px"><strong>AJ</strong> Portal</td>
<td align="right" style="${font}font-size:12px;color:#557090;text-align:right;line-height:18px">{{current_date}}</td>
</tr></table>
</td></tr>
<tr><td bgcolor="${blue}" style="background-color:${blue};padding:24px 6%">
<table ${table} width="100%"><tr><td valign="middle" style="${font}color:#ffffff">
<p style="margin:0 0 8px;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.5px;text-transform:uppercase;color:#e1efff">${category}</p>
<h1 style="${font}margin:0;color:#ffffff;font-size:27px;line-height:33px;letter-spacing:-0.6px;font-weight:bold">${heading}</h1></td>
<td width="80" valign="middle" align="right">${candles()}</td></tr></table>
</td></tr>
<tr><td style="${font}color:#314c70;font-size:16px;line-height:25px;padding:27px 6% 25px;overflow-wrap:anywhere">
<p style="margin:0 0 10px;color:${navy};font-weight:bold">Hello {{first_name}},</p>
<p style="margin:0 0 20px">${body}</p>
${detailTable(details)}
<table ${table}><tr><td style="padding:23px 0 21px">
<table ${table}><tr><td align="center" bgcolor="${blue}" style="background-color:${blue};border-radius:8px">
<a href="{{${dest}}}" style="${font}display:block;color:#ffffff;font-size:15px;font-weight:bold;line-height:21px;text-align:center;text-decoration:none;border:13px solid ${blue};border-left:23px solid ${blue};border-right:23px solid ${blue};border-radius:8px">${action}</a>
</td></tr></table></td></tr></table>
<p style="${font}margin:0;border-left:3px solid #95bfff;padding-left:13px;font-size:14px;line-height:21px;color:#486283">${note}</p>
</td></tr>
<tr><td bgcolor="#f8faff" style="${font}padding:18px 6%;border-top:1px solid #e0e8f5;border-radius:0 0 16px 16px;background-color:#f8faff;color:#556d8d;font-size:12px;line-height:19px;overflow-wrap:anywhere">
<p style="margin:0 0 4px;color:#284777;font-weight:bold">© {{current_year}} {{portal_name}}</p>
<p style="margin:0">Sent to {{client_email}} &nbsp;·&nbsp; All times are UTC.</p>
</td></tr></table>
</td></tr></table>`;
 return {subject,body:html};
}
