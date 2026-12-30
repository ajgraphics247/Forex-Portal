-- AJ Portal 10.3. Apply once after 0010. No historical messages are generated.
begin;
alter table public.aj_email_templates drop constraint aj_template_event;
alter table public.aj_email_templates add constraint aj_template_event check(event_code in
 ('welcome','live_created','demo_created','live_approved','live_rejected','kyc_verified','kyc_rejected',
 'email_verification','password_reset','client_invitation','password_changed','ticket_received','ticket_reply','funding_received','funding_status'));

-- Access messages are sent directly. No recipient links enter the template or outbox.
alter table public.aj_email_templates add constraint aj_access_template check (
 event_code not in ('email_verification','password_reset','client_invitation','password_changed')
 or (code=event_code and enabled and is_html and subject !~ '[{][{](verification|password_reset|invitation)_link[}][}]'
 and case event_code
  when 'email_verification' then strpos(body,'{{verification_link}}')>0
  when 'password_reset' then strpos(body,'{{password_reset_link}}')>0
  when 'client_invitation' then strpos(body,'{{invitation_link}}')>0
  else true end));

insert into public.aj_email_templates(code,event_code,title,subject,body,is_html,enabled)
select k,k,label,subj,
 '<div style="max-width:560px;margin:24px auto;padding:24px;color:#162d4b;font:16px Arial,sans-serif;line-height:1.6"><strong style="color:#235fd9">{{portal_name}}</strong><h2>'||heading||
 '</h2><p>Hello {{first_name}},</p><p>'||intro||'</p><p><a href="{{'||var||'}}" style="display:inline-block;padding:12px 22px;color:#fff;background-color:#235fd9;border-radius:7px;text-decoration:none">'||button||
 '</a></p><p style="color:#52647e;font-size:14px">'||note||'</p></div>',true,true
from (values
 ('email_verification','Email Verification','Verify your {{portal_name}} email','Verify your email','Confirm your email address to finish setting up your account.','verification_link','Verify email','This link expires after use. If you did not register, ignore this email.'),
 ('password_reset','Password Reset','Reset your {{portal_name}} password','Reset your password','Use the link below to choose a new password.','password_reset_link','Reset password','This link is valid once. If you did not request it, ignore this email.'),
 ('client_invitation','Client Invitation','Your {{portal_name}} invitation','You are invited','Accept your invitation to set a password and open your client workspace.','invitation_link','Accept invitation','This is a single-use link. If you did not expect it, ignore this email.'),
 ('password_changed','Password Changed','Your {{portal_name}} password has changed','Password changed','Your password was reset on {{current_date}} at {{current_time}} UTC.','portal_link','Open portal','If you did not make this change, contact support immediately.')
) as t(k,label,subj,heading,intro,var,button,note);

insert into public.aj_email_templates(code,event_code,title,subject,body,is_html,enabled)
select k,k,label,subj,'<p>Hello {{first_name}},</p><p>'||msg||'</p><p>{{portal_name}}</p>',true,false
from (values
 ('ticket_received','Support Ticket Received','We received your support ticket','Your ticket <strong>{{ticket_subject}}</strong> is now open. You can follow its progress in Support.'),
 ('ticket_reply','Support Reply','Support replied to your ticket','A reply to <strong>{{ticket_subject}}</strong> is available. Sign in to read it in Support.'),
 ('funding_received','Funding Request Received','Your {{request_type}} request was received','We received your {{account_type}} {{request_type}} request for {{request_amount}}. This is an acknowledgment only. No funds have moved.'),
 ('funding_status','Funding Status Update','Your {{request_type}} request was updated','Your {{account_type}} {{request_type}} request for {{request_amount}} is now <strong>{{request_status}}</strong>. No funds have moved.')
) as t(k,label,subj,msg);

create function public.aj_access_template(p_code text,p_user uuid) returns jsonb
language sql security definer set search_path='' as $$
 select jsonb_build_object('subject',t.subject,'body',t.body,'name',u.name,'country',u.country,'status',u.status,'created',u.created)
 from public.aj_email_templates t join public.aj_profiles u on u.id=p_user
 where t.code=p_code and t.enabled and t.code in ('email_verification','password_reset','client_invitation','password_changed')
$$;
revoke all on function public.aj_access_template(text,uuid) from public,anon,authenticated;
grant execute on function public.aj_access_template(text,uuid) to service_role;

create function aj_private.activity_email() returns trigger language plpgsql security definer set search_path='' as $$
declare ev text; vars jsonb; stamp timestamp:=now() at time zone 'UTC'; u public.aj_profiles%rowtype;
begin
 if tg_table_name='aj_tickets' then
  if tg_op='UPDATE' and new.reply is not distinct from old.reply then return new;end if;
  ev:=case when tg_op='INSERT' then 'ticket_received' else 'ticket_reply' end;
  vars:=jsonb_build_object('ticket_subject',new.subject,'ticket_id',new.id);
 else
  if tg_op='UPDATE' and new.status is not distinct from old.status then return new;end if;
  ev:=case when tg_op='INSERT' then 'funding_received' else 'funding_status' end;
  vars:=jsonb_build_object('request_type',new.kind,'request_status',new.status,
   'request_amount','USD '||to_char(new.amount/100.0,'FM999999990.00'));
 end if;
 select * into u from public.aj_profiles where id=new.user_id and role='client' and status='active';
 if not found then return new;end if;
 vars:=vars||jsonb_build_object('client_name',u.name,'first_name',split_part(trim(u.name),' ',1),
 'last_name',regexp_replace(trim(u.name),'^[^ ]+ *',''),'client_email',u.email,'client_id',u.id,
 'client_country',u.country,'client_status',u.status,'registration_date',to_char(u.created at time zone 'UTC','YYYY-MM-DD'),
 'account_type',new.account_type,'portal_name','AJ Portal','current_date',to_char(stamp,'YYYY-MM-DD'),
 'current_time',to_char(stamp,'HH24:MI'),'current_year',to_char(stamp,'YYYY'));
 insert into public.aj_email_outbox(user_id,template_code,recipient,subject,body,is_html)
 select u.id,t.code,u.email,aj_private.render_email(t.subject,vars,false),aj_private.render_email(t.body,vars,t.is_html),t.is_html
 from public.aj_email_templates t where t.event_code=ev and t.enabled;
 return new;
end;
$$;
revoke all on function aj_private.activity_email() from public,anon,authenticated;
create trigger aj_ticket_mail after insert or update of reply on public.aj_tickets for each row execute function aj_private.activity_email();
create trigger aj_funding_mail after insert or update of status on public.aj_requests for each row execute function aj_private.activity_email();
commit;
