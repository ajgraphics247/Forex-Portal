-- AJ Portal 10.20: Introducing Broker approval and exclusive referral-code issuance.
-- Apply after 0027. Prior referral relationships and ledger entries are retained.
begin;
alter table public.aj_staff_permissions drop constraint aj_staff_permissions_permissions_check;
alter table public.aj_staff_permissions add constraint aj_staff_permissions_permissions_check check(cardinality(permissions)>0 and permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review','ib_review']::text[]);
alter table public.aj_admin_limits drop constraint aj_admin_limits_permissions_check;
alter table public.aj_admin_limits add constraint aj_admin_limits_permissions_check check(permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review','ib_review']::text[]);
create or replace function public.aj_my_permissions() returns text[] language sql stable security definer set search_path='' as $$
 select case when aj_private.is_admin() then coalesce((select permissions from public.aj_admin_limits where user_id=auth.uid()),array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review','ib_review']::text[])
 else coalesce((select a.permissions from public.aj_staff_permissions a join public.aj_profiles p on p.id=a.user_id where p.id=auth.uid() and p.role='back_office' and p.status='active'),array[]::text[]) end
$$;
create or replace function public.aj_set_admin_access(p_target uuid,p_sections text[],p_permissions text[]) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; target public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=auth.uid() for update;
 if not found or actor.status<>'active' or actor.invite_pending or not aj_private.admin_full() then raise exception 'Only a full admin can change Admin access.'; end if;
 if p_target is null or p_target=actor.id then raise exception 'You cannot change your own access.'; end if;
 if coalesce(cardinality(p_sections),0)=0 or p_permissions is null or not (p_sections <@ array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log','referrals']::text[]) or not (p_permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review','ib_review']::text[]) then raise exception 'Select valid Admin and Back Office controls.'; end if;
 select * into target from public.aj_profiles where id=p_target for update;
 if not found or target.status<>'active' or target.invite_pending or not exists(select 1 from auth.users where id=p_target and email_confirmed_at is not null) then raise exception 'Staff must have an active, email-verified account.'; end if;
 delete from public.aj_staff_permissions where user_id=p_target;
 update public.aj_profiles set role='admin' where id=p_target;
 if p_sections @> array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log','referrals']::text[] and p_permissions @> array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review','ib_review']::text[] then
  delete from public.aj_admin_limits where user_id=p_target;
 else
  insert into public.aj_admin_limits(user_id,sections,permissions) values(p_target,p_sections,p_permissions)
   on conflict(user_id) do update set sections=excluded.sections,permissions=excluded.permissions;
 end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(actor.id,actor.name,actor.role,'admin','user-role','profile',p_target,'admin');
end;
$$;
create or replace function aj_private.portal_action(p_action text,p_payload jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
 v_user public.aj_profiles%rowtype;
 v_name text;
 v_country text;
 v_label text;
 v_kind text;
 v_mode text;
 v_amount numeric;
 v_amount_text text;
 v_subject text;
 v_message text;
 v_status text;
 v_target uuid;
 v_symbol text;
 v_direction text;
 v_note text;
 v_reply text;
 v_role text;
 v_target_type text;
 v_detail text;
 v_target_user public.aj_profiles%rowtype;
 v_doc public.aj_kyc_documents%rowtype;
 v_reason text;
 v_account_user uuid;
 v_permissions text[];
 v_key text;
 v_config jsonb;
 v_setting record;
 v_allowed text[];
begin
 if auth.uid() is null then raise exception 'Sign in first.'; end if;
 select * into v_user from public.aj_profiles where id=auth.uid() for update;
 if not found or v_user.status<>'active' or v_user.invite_pending then raise exception 'Active portal account required.'; end if;
 if p_payload is null or pg_catalog.jsonb_typeof(p_payload)<>'object' then raise exception 'Invalid request.'; end if;
 v_mode:=coalesce(p_payload->>'account_type','demo');
 if v_mode not in ('demo','live') then raise exception 'Invalid account type.'; end if;
 if p_action='profile' then
  v_name:=pg_catalog.btrim(coalesce(p_payload->>'name',''));
  v_country:=pg_catalog.btrim(coalesce(p_payload->>'country',''));
  if pg_catalog.char_length(v_name) not between 2 and 80 or pg_catalog.char_length(v_country) not between 1 and 80 then raise exception 'Name and country are required.'; end if;
  update public.aj_profiles set name=v_name,country=v_country where id=v_user.id;
 elsif p_action='account' then
  v_label:=pg_catalog.btrim(coalesce(p_payload->>'label',''));
  if pg_catalog.char_length(v_label) not between 1 and 60 then raise exception 'Enter a valid account name.'; end if;
  if (select count(*) from public.aj_accounts where user_id=v_user.id and account_type=v_mode)>=10 then raise exception 'Maximum 10 accounts of this type.'; end if;
  if v_mode='live' and not exists(select 1 from auth.users where id=v_user.id and email_confirmed_at is not null) then raise exception 'Email confirmation is required for a live account application.'; end if;
  insert into public.aj_accounts(user_id,label,account_type,balance,status)
  values(v_user.id,v_label,v_mode,case when v_mode='demo' then 1000000 else 0 end,case when v_mode='demo' then 'Ready' else 'Pending' end);
 elsif p_action='request' then
  v_kind:=coalesce(p_payload->>'kind','');
  v_amount_text:=coalesce(p_payload->>'amount','');
  if v_kind not in ('Deposit','Withdrawal') or v_amount_text !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
  v_amount:=v_amount_text::numeric;
  if v_amount not between 1 and 100000 then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
  -- Live entries are inquiries only, never instructions to move money.
  if v_mode='live' and not exists(select 1 from public.aj_accounts where user_id=v_user.id and account_type='live' and status='Approved') then raise exception 'An approved live account application is required before submitting a funding inquiry.'; end if;
  if v_mode='live' and not aj_private.kyc_verified(v_user.id) then raise exception 'KYC approval is required before submitting a live funding inquiry.'; end if;
  perform 1 from public.aj_payment_methods where code=p_payload->>'method_code'
   and (case when v_kind='Deposit' then deposit_enabled else withdrawal_enabled end) for share;
  if not found then raise exception 'Select an available funding method.'; end if;
  insert into public.aj_requests(user_id,kind,amount,account_type,method_code)
   values(v_user.id,v_kind,(v_amount*100)::integer,v_mode,p_payload->>'method_code');
 elsif p_action='ticket' then
  v_subject:=pg_catalog.btrim(coalesce(p_payload->>'subject',''));
  v_message:=pg_catalog.btrim(coalesce(p_payload->>'message',''));
  if pg_catalog.char_length(v_subject) not between 1 and 100 or pg_catalog.char_length(v_message) not between 1 and 2000 then raise exception 'Enter a subject and a message.'; end if;
  insert into public.aj_tickets(user_id,subject,message,account_type) values(v_user.id,v_subject,v_message,v_mode);
 else
  -- Do not trust the interface, JWT metadata, or requested role.
  -- Admin may operate Back Office functions while retaining their actual identity in the audit log.
  if p_action in ('user-status','user-role','staff-permissions','save-email-template','save-integration') then
   if v_user.role<>'admin' then raise exception 'Administrator access required.'; end if;
  elsif p_action in ('request-status','review-live-account','review-kyc','reply','signal','delete-signal','staff-create-account','staff-record-invite') then
   v_key:=case p_action when 'request-status' then 'funding_review' when 'review-live-account' then 'account_review' when 'review-kyc' then 'kyc_review' when 'reply' then 'support_manage' when 'staff-create-account' then 'account_create' when 'staff-record-invite' then 'client_create' else 'signals_manage' end;
   if not aj_private.staff_can(v_key) then raise exception 'Back Office permission required: %',v_key; end if;
  else raise exception 'Unknown action.';
  end if;
  if p_action in ('user-status','user-role','staff-permissions','request-status','review-live-account','review-kyc','reply','delete-signal','staff-create-account','staff-record-invite') then
   if coalesce(p_payload->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid record.'; end if;
   v_target:=(p_payload->>'id')::uuid;
  end if;
  -- Nobody may decide on their own application, request, document or ticket.
  if (p_action='review-live-account' and exists(select 1 from public.aj_accounts where id=v_target and user_id=v_user.id))
   or (p_action='request-status' and exists(select 1 from public.aj_requests where id=v_target and user_id=v_user.id))
   or (p_action='review-kyc' and exists(select 1 from public.aj_kyc_documents where id=v_target and user_id=v_user.id))
   or (p_action='reply' and exists(select 1 from public.aj_tickets where id=v_target and user_id=v_user.id))
  then raise exception 'Another staff member must review your own submission.'; end if;
  if p_action='user-status' then
   v_status:=coalesce(p_payload->>'status','');
   if v_status not in ('active','suspended') or v_target=v_user.id then raise exception 'Invalid user or status.'; end if;
   update public.aj_profiles set status=v_status where id=v_target and role in ('client','back_office');
   if not found then raise exception 'Account not found.'; end if;
   v_target_type:='profile'; v_detail:=v_status;
  elsif p_action in ('user-role','staff-permissions') then
   v_role:=case when p_action='staff-permissions' then 'back_office' else coalesce(p_payload->>'role','') end;
   if v_role not in ('client','back_office','admin') or v_target=v_user.id then raise exception 'Invalid account or role.'; end if;
   select * into v_target_user from public.aj_profiles where id=v_target for update;
   if not found then raise exception 'Account or role change is not valid.'; end if;
   if v_role in ('back_office','admin') then
    if v_target_user.status<>'active' or v_target_user.invite_pending or not exists(select 1 from auth.users where id=v_target and email_confirmed_at is not null) then raise exception 'Staff must have an active, email-verified account.'; end if;
   end if;
   if v_role='admin' then
    -- Admin already includes every Back Office permission.
    delete from public.aj_staff_permissions where user_id=v_target;v_detail:='admin';
   elsif v_role='back_office' then
    if jsonb_typeof(p_payload->'permissions') is distinct from 'array' then raise exception 'Select Back Office permissions.'; end if;
    select array_agg(distinct p) into v_permissions from jsonb_array_elements_text(p_payload->'permissions') p;
    if coalesce(cardinality(v_permissions),0)=0 or not (v_permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review','ib_review']::text[]) then raise exception 'Select valid Back Office permissions.';end if;
    insert into public.aj_staff_permissions(user_id,permissions) values(v_target,v_permissions)
      on conflict(user_id) do update set permissions=excluded.permissions,updated=now();
    v_detail:=array_to_string(v_permissions,', ');
   else
    if v_target_user.role not in ('back_office','admin') then raise exception 'Account or role change is not valid.';end if;
    delete from public.aj_staff_permissions where user_id=v_target;v_detail:='Staff access revoked';
   end if;
   update public.aj_profiles set role=v_role where id=v_target;
   v_target_type:='profile';
  elsif p_action='staff-record-invite' then
   if not exists(select 1 from public.aj_profiles p join auth.users u on u.id=p.id where p.id=v_target and p.role='client' and u.invited_at is not null) then raise exception 'Invited client not found.';end if;
   v_target_type:='client invitation';v_detail:='Invitation recorded';
  elsif p_action='staff-create-account' then
   select * into v_target_user from public.aj_profiles where id=v_target and role='client' and status='active' for update;
   if not found then raise exception 'Active client not found.';end if;
   v_label:=pg_catalog.btrim(coalesce(p_payload->>'label',''));
   if pg_catalog.char_length(v_label) not between 1 and 60 then raise exception 'Enter a valid account name.';end if;
   if (select count(*) from public.aj_accounts where user_id=v_target and account_type=v_mode)>=10 then raise exception 'Maximum 10 accounts of this type.';end if;
   insert into public.aj_accounts(user_id,label,account_type,balance,status)
   values(v_target,v_label,v_mode,case when v_mode='demo' then 1000000 else 0 end,case when v_mode='demo' then 'Ready' else 'Pending' end) returning id into v_target;
   v_target_type:='staff-created account';v_detail:=v_mode||' / '||v_target_user.id::text;
  elsif p_action='save-email-template' then
   v_key:=coalesce(p_payload->>'code','');v_subject:=pg_catalog.btrim(coalesce(p_payload->>'subject',''));v_message:=pg_catalog.btrim(coalesce(p_payload->>'body',''));
   if pg_catalog.char_length(v_subject) not between 1 and 180 or v_subject ~ '[\r\n]' or pg_catalog.char_length(v_message) not between 1 and 6000 or jsonb_typeof(p_payload->'enabled') is distinct from 'boolean' then raise exception 'Enter a valid subject, message and template status.';end if;
   update public.aj_email_templates set subject=v_subject,body=v_message,enabled=(p_payload->>'enabled')::boolean,updated=now() where code=v_key;
   if not found then raise exception 'Template not found.';end if;
   v_target_type:='email template';v_detail:=v_key;
  elsif p_action='save-integration' then
   v_key:=coalesce(p_payload->>'category','');v_label:=pg_catalog.btrim(coalesce(p_payload->>'provider',''));v_config:=p_payload->'settings';
   v_allowed:=case v_key when 'platform' then array['endpoint','server','account_id'] when 'mail' then array['host','port','security','sender_name','sender_email','username'] when 'payments' then array['endpoint','merchant_id','currency'] when 'analytics' then array['endpoint','measurement_id'] else null end;
   if v_allowed is null or char_length(v_label)>80 or jsonb_typeof(v_config) is distinct from 'object' then raise exception 'Invalid integration settings.';end if;
   for v_setting in select * from jsonb_each(v_config) loop
    if not(v_setting.key=any(v_allowed)) or jsonb_typeof(v_setting.value)<>'string' or char_length(v_setting.value#>>'{}')>200 or (v_setting.value#>>'{}') ~ '[\r\n]' then raise exception 'Only nonsecret integration fields are allowed.';end if;
    if v_setting.key='endpoint' and (v_setting.value#>>'{}')<>'' and ((v_setting.value#>>'{}') !~ '^https://' or (v_setting.value#>>'{}') ~ '[@?#]') then raise exception 'Use an HTTPS endpoint without credentials, query or fragment.';end if;
   end loop;
   update public.aj_integrations set provider=v_label,settings=v_config,updated=now() where category=v_key;
   v_target_type:='integration settings';v_detail:=v_key;
  elsif p_action='review-kyc' then
   v_status:=coalesce(p_payload->>'status','');
   v_reason:=pg_catalog.btrim(coalesce(p_payload->>'reason',''));
   if v_status not in ('Approved','Rejected') or (v_status='Rejected' and pg_catalog.char_length(v_reason) not between 1 and 500) then raise exception 'Choose a review decision and provide a rejection reason if applicable.'; end if;
   select * into v_doc from public.aj_kyc_documents where id=v_target and status='Pending' and aj_private.client_record(user_id) for update;
   if not found then raise exception 'Pending KYC document not found.'; end if;
   if v_status='Approved' and not exists(select 1 from storage.objects o where o.bucket_id='aj-portal-kyc-private' and o.name=v_doc.storage_path and o.metadata->>'size'=v_doc.size_bytes::text and lower(o.metadata->>'mimetype')=v_doc.mime_type) then raise exception 'Document file is missing or does not match.'; end if;
   update public.aj_kyc_documents set status=v_status,reason=case when v_status='Rejected' then v_reason else '' end,reviewed_at=now(),reviewer_id=v_user.id where id=v_target;
   v_target_type:='KYC document';v_detail:=v_doc.kind||' / '||v_status;
  elsif p_action='review-live-account' then
   v_status:=coalesce(p_payload->>'status','');
   v_reason:=pg_catalog.btrim(coalesce(p_payload->>'reason',''));
   if v_status not in ('Approved','Rejected') then raise exception 'Invalid application status.'; end if;
   if v_status='Rejected' and pg_catalog.char_length(v_reason) not between 1 and 500 then raise exception 'Provide a rejection reason of up to 500 characters.'; end if;
   select user_id into v_account_user from public.aj_accounts where id=v_target and account_type='live' and status in ('Pending','Reviewed') and aj_private.client_record(user_id) for update;
   if not found then raise exception 'Pending live account application not found.'; end if;
   if v_status='Approved' and not aj_private.kyc_verified(v_account_user) then raise exception 'Approve the client identity and address documents before approving this account.'; end if;
   update public.aj_accounts set status=v_status,reason=case when v_status='Rejected' then v_reason else '' end where id=v_target;
   v_target_type:='live account application';v_detail:=v_status;
  elsif p_action='request-status' then
   v_status:=coalesce(p_payload->>'status','');
   v_reason:=pg_catalog.btrim(coalesce(p_payload->>'reason',''));
   if v_status not in ('Approved','Reviewed','Rejected') then raise exception 'Invalid request status.'; end if;
   if v_status='Rejected' and pg_catalog.char_length(v_reason) not between 1 and 500 then raise exception 'Provide a rejection reason of up to 500 characters.'; end if;
   -- Demo requests are simulations. Live inquiries can only be marked reviewed or rejected.
   update public.aj_requests set status=v_status,reason=case when v_status='Rejected' then v_reason else '' end where id=v_target and status='Pending' and aj_private.client_record(user_id)
     and ((account_type='demo' and v_status in ('Approved','Rejected')) or (account_type='live' and v_status in ('Reviewed','Rejected')))
     returning account_type into v_mode;
   if not found then raise exception 'Pending client request not found or status not allowed for account type.'; end if;
   v_target_type:=case when v_mode='live' then 'live funding inquiry' else 'funding request' end; v_detail:=v_status;
  elsif p_action='reply' then
   v_reply:=pg_catalog.btrim(coalesce(p_payload->>'reply',''));
   if pg_catalog.char_length(v_reply) not between 1 and 2000 then raise exception 'Write a valid reply.'; end if;
   update public.aj_tickets set reply=v_reply,status='Resolved' where id=v_target and aj_private.client_record(user_id);
   if not found then raise exception 'Client ticket not found.'; end if;
   v_target_type:='support ticket'; v_detail:='Resolved';
  elsif p_action='signal' then
   v_symbol:=pg_catalog.upper(pg_catalog.btrim(coalesce(p_payload->>'symbol','')));
   v_direction:=coalesce(p_payload->>'direction','');
   v_note:=pg_catalog.btrim(coalesce(p_payload->>'note',''));
   if pg_catalog.char_length(v_symbol) not between 1 and 30 or v_direction not in ('Buy','Sell','Watch') or pg_catalog.char_length(v_note) not between 1 and 500 then raise exception 'Enter a symbol, direction and demo note.'; end if;
   insert into public.aj_signals(symbol,direction,note) values(v_symbol,v_direction,v_note) returning id into v_target;
   v_target_type:='signal'; v_detail:=v_symbol||' / '||v_direction;
  elsif p_action='delete-signal' then
   delete from public.aj_signals where id=v_target;
   if not found then raise exception 'Signal not found.'; end if;
   v_target_type:='signal'; v_detail:='Removed';
  end if;
  insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
  values(v_user.id,v_user.name,v_user.role,case when p_action in ('user-status','user-role','staff-permissions','save-email-template','save-integration') then 'admin' else 'back_office' end,p_action,v_target_type,v_target,coalesce(v_detail,''));

 end if;
end;
$$;

create table public.aj_ib_requests (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.aj_profiles(id) on delete cascade,
 plan text not null check(char_length(plan) between 10 and 1000),
 status text not null default 'Pending' check(status in ('Pending','Approved','Rejected')),
 reason text not null default '' check(char_length(reason)<=500),
 created timestamptz not null default now(),
 reviewed_at timestamptz,
 reviewed_by uuid references public.aj_profiles(id) on delete set null,
 check(status<>'Rejected' or reason ~ '[^[:space:]]')
);
create unique index aj_ib_one_active on public.aj_ib_requests(user_id) where status in ('Pending','Approved');
create index aj_ib_requests_status on public.aj_ib_requests(status,created desc);
alter table public.aj_ib_requests enable row level security;
revoke all on public.aj_ib_requests from public,anon,authenticated;

-- Codes previously generated for ordinary clients are unissued. Preserve the
-- relationship in aj_referrals (0027), then remove obsolete code references.
alter table public.aj_profile_details alter column referral_code drop not null, alter column referral_code drop default;
update public.aj_profile_details set referred_by_code=null where referred_by_code is not null;
update public.aj_profile_details set referral_code=null where referral_code is not null;

alter table public.aj_notifications drop constraint aj_notifications_event_type_check;
alter table public.aj_notifications add constraint aj_notifications_event_type_check check(event_type in (
 'kyc_approved','kyc_rejected','live_account_approved','live_account_rejected',
 'demo_deposit_approved','demo_deposit_rejected','demo_withdrawal_approved','demo_withdrawal_rejected',
 'registration_verified','registration_rejected','referral_commission_pending','referral_commission_approved','referral_commission_rejected','ib_approved','ib_rejected'
));

create function aj_private.approved_ib(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_ib_requests i join public.aj_profiles p on p.id=i.user_id
 where i.user_id=p_user and i.status='Approved' and p.role='client' and p.status='active' and p.email_verified and not p.invite_pending and p.registration_status='Verified')
$$;
create or replace function aj_private.eligible_referral_code(p_code text) returns uuid
language sql stable security definer set search_path='' as $$
 select d.user_id from public.aj_profile_details d join public.aj_profiles p on p.id=d.user_id
 where d.referral_code=upper(btrim(coalesce(p_code,''))) and aj_private.approved_ib(p.id)
$$;
create or replace function aj_private.referral_eligible(p_referrer uuid,p_referred uuid,p_milestone text) returns boolean
language sql stable security definer set search_path='' as $$
 select p_referrer is not null and p_referred is not null and p_referrer<>p_referred
 and not aj_private.referral_cycle(p_referrer,p_referred)
 and aj_private.approved_ib(p_referrer)
 and exists(select 1 from public.aj_profiles p where p.id=p_referred and p.role='client' and p.status='active' and p.email_verified and not p.invite_pending and p.registration_status='Verified')
 and case p_milestone when 'registration' then true
 when 'kyc' then aj_private.kyc_verified(p_referred)
 when 'live' then aj_private.kyc_verified(p_referred) and exists(select 1 from public.aj_accounts where user_id=p_referred and account_type='live' and status='Approved')
 else false end
$$;

-- Profile edits no longer accept referral attribution. Signup is the only
-- new attribution path; imported legacy relationships remain immutable.
create or replace function public.aj_portal_action(p_action text,p_payload jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p_action='profile' then
   if coalesce(btrim(p_payload->>'referred_by_code'),'')<>'' then raise exception 'Referral codes can only be entered at registration.';end if;
   perform aj_private.update_profile_details(p_payload-'referred_by_code');
 elsif p_action='request' then perform aj_private.submit_account_funding(p_payload);
 else perform aj_private.portal_action(p_action,p_payload);
 end if;
end;
$$;
-- The original private helper is executable by authenticated users. Prevent
-- direct calls from recording a new profile-entered referral.
create or replace function aj_private.record_referral() returns trigger
language plpgsql security definer set search_path='' as $$
declare ref uuid;
begin
 if new.referred_by_code is null then return new;end if;
 if tg_op='UPDATE' then
  if new.referred_by_code is not distinct from old.referred_by_code then return new;end if;
  raise exception 'Referral codes can only be entered at registration.';
 end if;
 ref:=aj_private.eligible_referral_code(new.referred_by_code);
 if ref is null or ref=new.user_id then raise exception 'Enter a valid referral code issued to an approved IB.';end if;
 perform pg_advisory_xact_lock(270020);
 if aj_private.referral_cycle(ref,new.user_id) then raise exception 'Circular referral attribution is not permitted.';end if;
 insert into public.aj_referrals(referred_id,referrer_id,source) values(new.user_id,ref,'link');
 return new;
end;
$$;

create function public.aj_apply_ib(p_plan text) returns void
language plpgsql security definer set search_path='' as $$
declare p public.aj_profiles%rowtype; plan text:=regexp_replace(coalesce(p_plan,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
 select * into p from public.aj_profiles where id=auth.uid() for update;
 if not found or p.role<>'client' or p.status<>'active' or not p.email_verified or p.invite_pending or p.registration_status<>'Verified' then raise exception 'Verify your registration before applying to become an IB.';end if;
 if char_length(plan) not between 10 and 1000 then raise exception 'Describe your referral plans in 10–1000 characters.';end if;
 if exists(select 1 from public.aj_ib_requests where user_id=p.id and status in ('Pending','Approved')) then raise exception 'You already have an active IB request.';end if;
 insert into public.aj_ib_requests(user_id,plan) values(p.id,plan);
end;
$$;

create function public.aj_my_ib() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare r public.aj_ib_requests%rowtype; can_apply boolean;
begin
 if not aj_private.is_client() then raise exception 'Active account required.';end if;
 select * into r from public.aj_ib_requests where user_id=auth.uid() order by created desc,id desc limit 1;
 select exists(select 1 from public.aj_profiles p where p.id=auth.uid() and p.role='client' and p.status='active' and p.email_verified and not p.invite_pending and p.registration_status='Verified') into can_apply;
 return jsonb_build_object('status',coalesce(r.status,'Not applied'),'reason',r.reason,'plan',r.plan,'created',r.created,'reviewed_at',r.reviewed_at,'can_apply',can_apply and coalesce(r.status,'Not applied') in ('Not applied','Rejected'),'approved',aj_private.approved_ib(auth.uid()));
end;
$$;

create function public.aj_ib_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not aj_private.staff_can('ib_review') then raise exception 'Introducing Broker review permission is required.';end if;
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.created desc,q.id) from (
  select i.id,i.user_id,i.plan,i.status,i.reason,i.created,i.reviewed_at,p.name,p.email,p.country,p.registration_status,
   case when i.status='Approved' then d.referral_code else null end as referral_code,
   (p.role='client' and p.status='active' and p.email_verified and p.registration_status='Verified' and not p.invite_pending) as eligible
  from public.aj_ib_requests i join public.aj_profiles p on p.id=i.user_id
  left join public.aj_profile_details d on d.user_id=i.user_id
  order by i.created desc,i.id limit 5000
 ) q),'[]'::jsonb);
end;
$$;

create function public.aj_review_ib(p_id uuid,p_status text,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.aj_ib_requests%rowtype; client public.aj_profiles%rowtype; actor public.aj_profiles%rowtype; reason_text text:=regexp_replace(coalesce(p_reason,''),'^[[:space:]]+|[[:space:]]+$','','g'); new_code text;
begin
 if not aj_private.staff_can('ib_review') then raise exception 'Introducing Broker review permission is required.';end if;
 if p_status is null or p_status not in ('Approved','Rejected') then raise exception 'Choose a valid IB decision.';end if;
 if p_status='Rejected' and char_length(reason_text) not between 1 and 500 then raise exception 'Enter a rejection reason (1–500 characters).';end if;
 select * into r from public.aj_ib_requests where id=p_id for update;
 if not found or r.status<>'Pending' then raise exception 'Pending IB request not found. Refresh before reviewing.';end if;
 select * into actor from public.aj_profiles where id=auth.uid();
 if r.user_id=actor.id then raise exception 'You cannot review your own IB application.';end if;
 select * into client from public.aj_profiles where id=r.user_id for update;
 if p_status='Approved' then
  if client.role<>'client' or client.status<>'active' or not client.email_verified or client.invite_pending or client.registration_status<>'Verified' then raise exception 'The applicant must be an active, verified client.';end if;
  new_code:='AJ-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
  update public.aj_profile_details set referral_code=new_code,updated_at=now() where user_id=r.user_id and referral_code is null;
  if not found then raise exception 'Code issuance unavailable. Refresh and review the client.';end if;
 end if;
 update public.aj_ib_requests set status=p_status,reason=case when p_status='Rejected' then reason_text else '' end,reviewed_at=now(),reviewed_by=actor.id where id=r.id;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(actor.id,actor.name,actor.role,'back_office','ib-review','IB application',r.id,p_status||case when p_status='Rejected' then ': '||reason_text else '' end);
 insert into public.aj_notifications(user_id,event_type,source_id,title,message)
 values(r.user_id,'ib_'||lower(p_status),r.id,'IB application '||lower(p_status),
 case when p_status='Approved' then 'Your Introducing Broker application was approved. Your unique referral code and link are now available in the Introducing Broker area.' else 'Your Introducing Broker application was rejected. Reason: '||reason_text end)
 on conflict(user_id,event_type,source_id) do nothing;
end;
$$;

create or replace function public.aj_my_referrals() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not aj_private.is_client() then raise exception 'Active account required.';end if;
 if not aj_private.approved_ib(auth.uid()) then
  return jsonb_build_object('settings',(select jsonb_build_object('enabled',enabled,'milestone',milestone,'reward_cents',reward_cents) from public.aj_referral_settings where singleton),'total',0,'pending',0,'approved',0,'rejected',0,'rows','[]'::jsonb,'can_share',false);
 end if;
 return aj_private.referral_dashboard(auth.uid(),false)||jsonb_build_object('can_share',true);
end;
$$;
revoke execute on function aj_private.approved_ib(uuid),public.aj_apply_ib(text),public.aj_my_ib(),public.aj_ib_queue(),public.aj_review_ib(uuid,text,text) from public,anon,authenticated;
grant execute on function public.aj_apply_ib(text),public.aj_my_ib(),public.aj_ib_queue(),public.aj_review_ib(uuid,text,text) to authenticated;
commit;
