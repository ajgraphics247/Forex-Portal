-- V10.4. Run once after 0011. Existing templates, outbox and SMTP configuration are preserved.
begin;
alter table public.aj_email_templates drop constraint aj_template_event;
alter table public.aj_email_templates add constraint aj_template_event check(event_code in (
 'email_verification','client_invitation','welcome','profile_updated','account_reactivated',
 'kyc_submitted','kyc_document_approved','kyc_verified','kyc_rejected',
 'password_reset','password_changed','portal_password_set','investor_password_requested','investor_password_changed','trading_password_requested','trading_password_changed',
 'ticket_received','ticket_reply','ticket_resolved',
 'live_created','live_review_ready','live_approved','live_rejected',
 'withdrawal_received','withdrawal_approved','withdrawal_reviewed','withdrawal_rejected',
 'deposit_received','deposit_approved','deposit_reviewed','deposit_rejected',
 'demo_created','demo_funding_status',
 'funding_received','funding_status'));
alter table public.aj_email_templates add constraint aj_no_platform_delivery check(
 event_code not in ('investor_password_requested','investor_password_changed','trading_password_requested','trading_password_changed') or not enabled);
insert into public.aj_email_templates(code,event_code,title,subject,body,is_html,enabled)
select k,k,label,subj,
 '<div style="max-width:560px;margin:24px auto;padding:24px;color:#172e50;font:16px Arial,sans-serif;line-height:1.6"><strong style="color:#235fd9">{{portal_name}}</strong><h2 style="font-size:22px">'||label||
 '</h2><p>Hello {{first_name}},</p><p>'||msg||'</p><p style="font-size:14px;color:#52647e">The {{portal_name}} team</p></div>',true,false
from (values
 ('kyc_submitted','KYC Document Submitted','We received your {{document_type}} document','Your {{document_type}} document has been submitted for review. Check the verification section of your portal for updates. Please do not send identity documents by email.'),
 ('kyc_document_approved','KYC Document Approved','Your {{document_type}} document was approved','We approved your {{document_type}} document. Sign in to check whether any other documents are still required.'),
 ('portal_password_set','Portal Password Set','Your portal password is ready','You finished setting your portal password on {{current_date}} at {{current_time}} UTC. You can now sign in. Contact support immediately if you did not do this.'),
 ('ticket_resolved','Ticket Resolved','Your support ticket has been resolved','Our team marked <strong>{{ticket_subject}}</strong> as resolved. Sign in to read the response. If you need further help, reference ticket {{ticket_id}}.'),
 ('live_review_ready','Live Account Ready for Review','Your live application is ready for review','Your verification documents are approved. The application for <strong>{{account_name}}</strong> is ready for review. This does not activate trading.'),
 ('profile_updated','Profile Updated','Your {{portal_name}} profile was updated','Your profile details were updated on {{current_date}} at {{current_time}} UTC. Sign in to check your information. If you did not request this update, contact support immediately.'),
 ('account_reactivated','Account Reactivated','Your {{portal_name}} access has been restored','You can now sign in to your client portal again. Your trading account applications and verification status remain separate.'),
 ('demo_funding_status','Demo Funding Update','Demo {{request_type}} update','Your practice {{request_type}} request for {{request_amount}} is marked <strong>{{request_status}}</strong>. This is a demo request only. No real funds were transferred.'),
 ('investor_password_requested','Investor Password Reset Requested','Your investor password reset request','A reset was requested for the investor password for <strong>{{account_name}}</strong> on {{current_date}} at {{current_time}} UTC. If you did not initiate this action, contact support immediately. Never share your password by email.'),
 ('investor_password_changed','Investor Password Changed','Your investor password has changed','The investor password was changed for <strong>{{account_name}}</strong> on {{current_date}} at {{current_time}} UTC. If you did not initiate this action, contact support immediately. Never share your password by email.'),
 ('trading_password_requested','Trading Password Reset Requested','Your trading password reset request','A reset was requested for the trading password for <strong>{{account_name}}</strong> on {{current_date}} at {{current_time}} UTC. If you did not initiate this action, contact support immediately. Never share your password by email.'),
 ('trading_password_changed','Trading Password Changed','Your trading password has changed','The trading password was changed for <strong>{{account_name}}</strong> on {{current_date}} at {{current_time}} UTC. If you did not initiate this action, contact support immediately. Never share your password by email.'),
 ('withdrawal_received','Withdrawal Received','Withdrawal request received — {{request_amount}}','We received your {{account_type}} withdrawal request for {{request_amount}}. You can check its status in the portal. No real funds were moved.'),
 ('withdrawal_approved','Withdrawal Approved (Demo)','Withdrawal request approved — {{request_amount}}','Your simulated withdrawal request for {{request_amount}} was approved in demo mode. No real funds were moved.'),
 ('withdrawal_reviewed','Withdrawal Reviewed (Live)','Withdrawal request reviewed — {{request_amount}}','Our team reviewed your live withdrawal inquiry for {{request_amount}}. Contact support if you have questions. No real funds were moved.'),
 ('withdrawal_rejected','Withdrawal Rejected','Withdrawal request rejected — {{request_amount}}','Your {{account_type}} withdrawal request for {{request_amount}} was rejected. Check the request details in your portal or contact support. No real funds were moved.'),
 ('deposit_received','Deposit Received','Deposit request received — {{request_amount}}','We received your {{account_type}} deposit request for {{request_amount}}. You can check its status in the portal. No real funds were moved.'),
 ('deposit_approved','Deposit Approved (Demo)','Deposit request approved — {{request_amount}}','Your simulated deposit request for {{request_amount}} was approved in demo mode. No real funds were moved.'),
 ('deposit_reviewed','Deposit Reviewed (Live)','Deposit request reviewed — {{request_amount}}','Our team reviewed your live deposit inquiry for {{request_amount}}. Contact support if you have questions. No real funds were moved.'),
 ('deposit_rejected','Deposit Rejected','Deposit request rejected — {{request_amount}}','Your {{account_type}} deposit request for {{request_amount}} was rejected. Check the request details in your portal or contact support. No real funds were moved.')) as t(k,label,subj,msg);

-- Prefer the most specific enabled event over the general notification.
create or replace function aj_private.activity_email() returns trigger language plpgsql security definer set search_path='' as $$
declare ev text; candidates text[]; vars jsonb; stamp timestamp:=now() at time zone 'UTC';
 u public.aj_profiles%rowtype; acct record;
begin
 if tg_table_name='aj_profiles' then
  if new.role='client' and new.status='active' then
   if old.invite_pending and not new.invite_pending then ev:='portal_password_set';
   elsif old.status='suspended' then ev:='account_reactivated';
   elsif new.name is distinct from old.name or new.country is distinct from old.country then ev:='profile_updated';
   else return new;end if;
   perform aj_private.queue_email(new.id,ev);
  end if;
  return new;
 end if;
 if tg_table_name='aj_kyc_documents' then
  if new.status=old.status or new.status not in ('Pending','Approved') then return new;end if;
  candidates:=array[case when new.status='Pending' then 'kyc_submitted' else 'kyc_document_approved' end];
  vars:=jsonb_build_object('document_type',new.kind);
  if new.status='Approved' and aj_private.kyc_verified(new.user_id) then
   for acct in select label from public.aj_accounts where user_id=new.user_id and account_type='live' and status='Pending' loop
    perform aj_private.queue_email(new.user_id,'live_review_ready',acct.label,'live');
   end loop;
  end if;
 elsif tg_table_name='aj_tickets' then
  if tg_op='UPDATE' and new.reply is not distinct from old.reply then return new;end if;
  if tg_op='INSERT' then candidates:=array['ticket_received'];
  elsif new.status='Resolved' and old.status<>'Resolved' then candidates:=array['ticket_resolved','ticket_reply'];
  else candidates:=array['ticket_reply'];end if;
  vars:=jsonb_build_object('ticket_subject',new.subject,'ticket_id',new.id,'account_type',new.account_type);
 else
  if tg_op='UPDATE' and new.status is not distinct from old.status then return new;end if;
  if tg_op='INSERT' then candidates:=array[lower(new.kind)||'_received','funding_received'];
  else candidates:=array[lower(new.kind)||'_'||lower(new.status),case when new.account_type='demo' then 'demo_funding_status' end,'funding_status'];end if;
  vars:=jsonb_build_object('request_type',new.kind,'request_status',new.status,'account_type',new.account_type,
   'request_amount','USD '||to_char(new.amount/100.0,'FM999999990.00'));
 end if;
 select k into ev from unnest(candidates) with ordinality as c(k,n)
 where exists(select 1 from public.aj_email_templates where event_code=k and enabled) order by n limit 1;
 if not found then return new;end if;
 select * into u from public.aj_profiles where id=new.user_id and role='client' and status='active';
 if not found then return new;end if;
 vars:=vars||jsonb_build_object('client_name',u.name,'first_name',split_part(trim(u.name),' ',1),
 'last_name',regexp_replace(trim(u.name),'^[^ ]+ *',''),'client_email',u.email,'client_id',u.id,
 'client_country',u.country,'client_status',u.status,'registration_date',to_char(u.created at time zone 'UTC','YYYY-MM-DD'),
 'portal_name','AJ Portal','current_date',to_char(stamp,'YYYY-MM-DD'),
 'current_time',to_char(stamp,'HH24:MI'),'current_year',to_char(stamp,'YYYY'));
 insert into public.aj_email_outbox(user_id,template_code,recipient,subject,body,is_html)
 select u.id,t.code,u.email,aj_private.render_email(t.subject,vars,false),aj_private.render_email(t.body,vars,t.is_html),t.is_html
 from public.aj_email_templates t where t.event_code=ev and t.enabled;
 return new;
end;
$$;
create trigger aj_kyc_progress after update of status on public.aj_kyc_documents for each row execute function aj_private.activity_email();
create trigger aj_profile_activity after update of name,country,status,invite_pending on public.aj_profiles for each row execute function aj_private.activity_email();

-- Rate limit across deployments. The audit log contains no recipient or draft.
create function public.aj_reserve_template_test() returns void language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype;
begin
 select p.* into actor from public.aj_profiles p join auth.users u on u.id=p.id
 where p.id=auth.uid() and p.role='admin' and p.status='active' and not p.invite_pending
 and u.email_confirmed_at is not null and lower(u.email)=lower(p.email) for update of p;
 if not found then raise exception 'Verified administrator access required.';end if;
 if (select count(*) from public.aj_audit_log where actor_id=actor.id and action='template-test' and created>now()-interval '10 minutes')>=30
 then raise exception 'Test limit reached. Wait a few minutes and retry.';end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,'admin','admin','template-test','email template','Draft test requested');
end;
$$;
revoke all on function public.aj_reserve_template_test() from public,anon;
grant execute on function public.aj_reserve_template_test() to authenticated;
commit;
