-- AJ Portal v7: granular staff permissions, invited clients, client previews and Admin settings.
-- Apply once after 0005. No live trading, payment, tracking or transactional email sender is activated.
begin;

alter table public.aj_profiles add column invite_pending boolean not null default false;
create function aj_private.mark_invited_profile() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.invited_at is not null and (tg_op='INSERT' or old.invited_at is null) then
  update public.aj_profiles set invite_pending=true where id=new.id;
 end if;
 return new;
end;
$$;
revoke execute on function aj_private.mark_invited_profile() from public,anon,authenticated;
create trigger aj_z_mark_invite after insert or update of invited_at on auth.users
 for each row execute function aj_private.mark_invited_profile();
create or replace function aj_private.is_client() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_profiles where id=auth.uid() and role='client' and status='active' and not invite_pending)
$$;
create function public.aj_complete_invite() returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null and invited_at is not null and coalesce(encrypted_password,'')<>'') then raise exception 'Confirm your invitation and set a password first.'; end if;
 update public.aj_profiles set invite_pending=false where id=auth.uid() and role='client' and status='active' and invite_pending;
 if not found then raise exception 'Pending client invitation not found.'; end if;
end;
$$;
revoke execute on function public.aj_complete_invite() from public,anon,authenticated;
grant execute on function public.aj_complete_invite() to authenticated;

create table public.aj_staff_permissions(
 user_id uuid primary key references public.aj_profiles(id) on delete cascade,
 permissions text[] not null check(cardinality(permissions)>0 and permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage']::text[]),
 updated timestamptz not null default now()
);
-- Existing staff keep previous operational capabilities; Admin explicitly assigns new creation rights.
insert into public.aj_staff_permissions(user_id,permissions)
 select id,array['client_view','account_review','kyc_review','funding_review','support_manage','signals_manage'] from public.aj_profiles where role='back_office';
alter table public.aj_staff_permissions enable row level security;
revoke all on public.aj_staff_permissions from public,anon,authenticated;
grant select on public.aj_staff_permissions to authenticated;
create policy aj_staff_permissions_admin on public.aj_staff_permissions for select to authenticated using((select aj_private.is_admin()));
create function aj_private.staff_can(p_permission text) returns boolean language sql stable security definer set search_path='' as $$
 select aj_private.is_admin() or exists(select 1 from public.aj_staff_permissions a join public.aj_profiles p on p.id=a.user_id where p.id=auth.uid() and p.role='back_office' and p.status='active' and p_permission=any(a.permissions))
$$;
create function public.aj_my_permissions() returns text[] language sql stable security definer set search_path='' as $$
 select case when aj_private.is_admin() then array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage']::text[]
 else coalesce((select a.permissions from public.aj_staff_permissions a join public.aj_profiles p on p.id=a.user_id where p.id=auth.uid() and p.role='back_office' and p.status='active'),array[]::text[]) end
$$;
create or replace function public.aj_back_office_access() returns boolean language sql stable security invoker set search_path='' as $$
 select cardinality(public.aj_my_permissions())>0
$$;
revoke execute on function aj_private.staff_can(text),public.aj_my_permissions() from public,anon,authenticated;
grant execute on function aj_private.staff_can(text),public.aj_my_permissions() to authenticated;

-- Staff access to data is scoped to selected permissions; preview is read-only and excludes document files.
drop policy aj_profiles_read on public.aj_profiles;
create policy aj_profiles_read on public.aj_profiles for select to authenticated
 using (id=auth.uid() or (select aj_private.is_admin()) or (role='client' and (select public.aj_my_permissions()) && array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage']::text[]));
drop policy aj_accounts_read on public.aj_accounts;
create policy aj_accounts_read on public.aj_accounts for select to authenticated
 using (((select aj_private.is_client()) and user_id=auth.uid()) or (aj_private.client_record(user_id) and (select public.aj_my_permissions()) && array['client_view','account_create','account_review']::text[]));
drop policy aj_requests_read on public.aj_requests;
create policy aj_requests_read on public.aj_requests for select to authenticated
 using (((select aj_private.is_client()) and user_id=auth.uid()) or (aj_private.client_record(user_id) and (select public.aj_my_permissions()) && array['client_view','funding_review']::text[]));
drop policy aj_tickets_read on public.aj_tickets;
create policy aj_tickets_read on public.aj_tickets for select to authenticated
 using (((select aj_private.is_client()) and user_id=auth.uid()) or (aj_private.client_record(user_id) and (select public.aj_my_permissions()) && array['client_view','support_manage']::text[]));
drop policy aj_signals_read on public.aj_signals;
create policy aj_signals_read on public.aj_signals for select to authenticated
 using ((select aj_private.is_client()) or (select aj_private.staff_can('signals_manage')) or (select aj_private.staff_can('client_view')));
drop policy aj_kyc_read on public.aj_kyc_documents;
create policy aj_kyc_read on public.aj_kyc_documents for select to authenticated
 using (((select aj_private.is_client()) and user_id=auth.uid()) or ((select aj_private.staff_can('kyc_review')) and status<>'Uploading' and aj_private.client_record(user_id)));
create or replace function aj_private.kyc_storage_read(p_path text) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_kyc_documents d where d.storage_path=p_path
 and ((aj_private.is_client() and d.user_id=auth.uid()) or (aj_private.staff_can('kyc_review') and d.status<>'Uploading' and aj_private.client_record(d.user_id))))
$$;
create function public.aj_client_kyc_statuses() returns table(user_id uuid,status text)
language sql stable security definer set search_path='' as $$
 select p.id,case when aj_private.kyc_verified(p.id) then 'Verified'
 when exists(select 1 from public.aj_kyc_documents d where d.user_id=p.id and d.status='Pending') then 'Pending'
 when exists(select 1 from public.aj_kyc_documents d where d.user_id=p.id and d.status='Rejected' and not exists(select 1 from public.aj_kyc_documents newer where newer.user_id=d.user_id and newer.kind=d.kind and newer.status in ('Approved','Pending','Uploading'))) then 'Rejected'
 else 'Not submitted' end
 from public.aj_profiles p where p.role='client' and (aj_private.staff_can('client_view') or aj_private.staff_can('account_review') or aj_private.staff_can('kyc_review'))
$$;
revoke execute on function public.aj_client_kyc_statuses() from public,anon,authenticated;
grant execute on function public.aj_client_kyc_statuses() to authenticated;

-- Nonsecret configuration and plain-text transactional email templates.
create table public.aj_integrations(
 category text primary key check(category in ('platform','mail','payments','analytics')),
 provider text not null default '' check(char_length(provider)<=80),
 settings jsonb not null default '{}'::jsonb check(jsonb_typeof(settings)='object'),
 updated timestamptz not null default now()
);
insert into public.aj_integrations(category) values('platform'),('mail'),('payments'),('analytics');
create table public.aj_email_templates(
 code text primary key,
 title text not null,
 subject text not null check(char_length(subject) between 1 and 180),
 body text not null check(char_length(body) between 1 and 6000),
 enabled boolean not null default true,
 updated timestamptz not null default now()
);
insert into public.aj_email_templates(code,title,subject,body) values
 ('welcome','Welcome email','Welcome to {{portal_name}}',E'Hello {{client_name}},\n\nWelcome to AJ Portal. Sign in to manage your account.'),
 ('live_created','Live account created','Your live account application',E'Hello {{client_name}},\n\nYour {{account_name}} application has been created. Complete KYC and await review. No trading or payments are active.'),
 ('demo_created','Demo account created','Your demo account is ready',E'Hello {{client_name}},\n\nYour {{account_name}} demo account is available with virtual funds.'),
 ('live_approved','Live application approved','Your live account application was approved',E'Hello {{client_name}},\n\nYour {{account_name}} application has been approved for onboarding. Trading and payments are not connected.'),
 ('live_rejected','Live application rejected','Update on your live application',E'Hello {{client_name}},\n\nYour {{account_name}} application was rejected. Contact support for assistance.'),
 ('kyc_verified','KYC verified','Your KYC documents have been approved',E'Hello {{client_name}},\n\nYour required documents passed manual review.'),
 ('kyc_rejected','KYC document rejected','Please review your KYC submission',E'Hello {{client_name}},\n\nA document needs attention. Sign in to view the review decision and resubmit.');
create table public.aj_email_outbox(
 id uuid primary key default gen_random_uuid(),
 user_id uuid references public.aj_profiles(id) on delete set null,
 template_code text not null references public.aj_email_templates(code),
 recipient text not null, subject text not null, body text not null,
 status text not null default 'Queued' check(status in ('Queued','Skipped')),
 created timestamptz not null default now()
);
create index aj_email_outbox_created on public.aj_email_outbox(created desc);
alter table public.aj_integrations enable row level security;
alter table public.aj_email_templates enable row level security;
alter table public.aj_email_outbox enable row level security;
revoke all on public.aj_integrations,public.aj_email_templates,public.aj_email_outbox from public,anon,authenticated;
grant select on public.aj_integrations,public.aj_email_templates,public.aj_email_outbox to authenticated;
create policy aj_integrations_admin on public.aj_integrations for select to authenticated using((select aj_private.is_admin()));
create policy aj_templates_admin on public.aj_email_templates for select to authenticated using((select aj_private.is_admin()));
create policy aj_outbox_admin on public.aj_email_outbox for select to authenticated using((select aj_private.is_admin()));
create function aj_private.queue_email(p_user uuid,p_code text,p_account text default '',p_type text default '') returns void
language plpgsql security definer set search_path='' as $$
declare v_template public.aj_email_templates%rowtype; v_profile public.aj_profiles%rowtype;
begin
 select * into v_template from public.aj_email_templates where code=p_code and enabled;
 if not found then return;end if;
 select * into v_profile from public.aj_profiles where id=p_user and role='client';
 if not found or v_profile.email='' then return;end if;
 insert into public.aj_email_outbox(user_id,template_code,recipient,subject,body)
 values(p_user,p_code,v_profile.email,
 replace(replace(replace(replace(v_template.subject,'{{portal_name}}','AJ Portal'),'{{client_name}}',v_profile.name),'{{account_name}}',p_account),'{{account_type}}',p_type),
 replace(replace(replace(replace(v_template.body,'{{portal_name}}','AJ Portal'),'{{client_name}}',v_profile.name),'{{account_name}}',p_account),'{{account_type}}',p_type));
end;
$$;
create function aj_private.portal_email_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='aj_profiles' then
  if new.role='client' then perform aj_private.queue_email(new.id,'welcome');end if;
 elsif tg_table_name='aj_accounts' then
  if tg_op='INSERT' then perform aj_private.queue_email(new.user_id,case when new.account_type='live' then 'live_created' else 'demo_created' end,new.label,new.account_type);
  elsif new.account_type='live' and new.status is distinct from old.status and new.status in ('Approved','Rejected') then
   perform aj_private.queue_email(new.user_id,case when new.status='Approved' then 'live_approved' else 'live_rejected' end,new.label,new.account_type);
  end if;
 elsif tg_table_name='aj_kyc_documents' and new.status is distinct from old.status then
  if new.status='Rejected' then perform aj_private.queue_email(new.user_id,'kyc_rejected');
  elsif new.status='Approved' and aj_private.kyc_verified(new.user_id) then perform aj_private.queue_email(new.user_id,'kyc_verified');end if;
 end if;
 return new;
end;
$$;
revoke execute on function aj_private.queue_email(uuid,text,text,text),aj_private.portal_email_event() from public,anon,authenticated;
create trigger aj_queue_welcome after insert on public.aj_profiles for each row execute function aj_private.portal_email_event();
create trigger aj_queue_account_email after insert or update of status on public.aj_accounts for each row execute function aj_private.portal_email_event();
create trigger aj_queue_kyc_email after update of status on public.aj_kyc_documents for each row execute function aj_private.portal_email_event();

create or replace function public.aj_kyc_begin_upload(p_kind text,p_mime_type text,p_size integer,p_consent boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_profile public.aj_profiles%rowtype; v_id uuid:=gen_random_uuid(); v_path text; v_ext text;
begin
 select * into v_profile from public.aj_profiles where id=auth.uid() for update;
 if not found or v_profile.role<>'client' or v_profile.status<>'active' or v_profile.invite_pending then raise exception 'Active client access required.'; end if;
 if not exists(select 1 from auth.users where id=v_profile.id and email_confirmed_at is not null) then raise exception 'Confirm your email first.'; end if;
 if p_consent is distinct from true then raise exception 'Confirm the document review notice.'; end if;
 if p_kind is null or p_kind not in ('identity','address') or p_mime_type is null or p_mime_type not in ('image/jpeg','image/png','application/pdf') or p_size is null or p_size not between 1 and 3145728 then raise exception 'Unsupported document or size.'; end if;
 if exists(select 1 from public.aj_kyc_documents where user_id=v_profile.id and kind=p_kind and status in ('Uploading','Pending','Approved')) then raise exception 'This document already has an active submission. Discard an unfinished upload before retrying.'; end if;
 if (select count(*) from public.aj_kyc_documents where user_id=v_profile.id and kind=p_kind)>=20 then raise exception 'Document limit reached. Contact support.'; end if;
 v_ext:=case p_mime_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' else 'pdf' end;
 v_path:=v_profile.id::text||'/'||v_id::text||'.'||v_ext;
 insert into public.aj_kyc_documents(id,user_id,kind,storage_path,mime_type,size_bytes) values(v_id,v_profile.id,p_kind,v_path,p_mime_type,p_size);
 return jsonb_build_object('id',v_id,'path',v_path);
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
  if v_user.role<>'client' then raise exception 'Client access required.'; end if;
  v_label:=pg_catalog.btrim(coalesce(p_payload->>'label',''));
  if pg_catalog.char_length(v_label) not between 1 and 60 then raise exception 'Enter a valid account name.'; end if;
  if (select count(*) from public.aj_accounts where user_id=v_user.id and account_type=v_mode)>=10 then raise exception 'Maximum 10 accounts of this type.'; end if;
  if v_mode='live' and not exists(select 1 from auth.users where id=v_user.id and email_confirmed_at is not null) then raise exception 'Email confirmation is required for a live account application.'; end if;
  insert into public.aj_accounts(user_id,label,account_type,balance,status)
  values(v_user.id,v_label,v_mode,case when v_mode='demo' then 1000000 else 0 end,case when v_mode='demo' then 'Ready' else 'Pending' end);
 elsif p_action='request' then
  if v_user.role<>'client' then raise exception 'Client access required.'; end if;
  v_kind:=coalesce(p_payload->>'kind','');
  v_amount_text:=coalesce(p_payload->>'amount','');
  if v_kind not in ('Deposit','Withdrawal') or v_amount_text !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
  v_amount:=v_amount_text::numeric;
  if v_amount not between 1 and 100000 then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
  -- Live entries are inquiries only, never instructions to move money.
  if v_mode='live' and not exists(select 1 from public.aj_accounts where user_id=v_user.id and account_type='live' and status='Approved') then raise exception 'An approved live account application is required before submitting a funding inquiry.'; end if;
  if v_mode='live' and not aj_private.kyc_verified(v_user.id) then raise exception 'KYC approval is required before submitting a live funding inquiry.'; end if;
  insert into public.aj_requests(user_id,kind,amount,account_type) values(v_user.id,v_kind,(v_amount*100)::integer,v_mode);
 elsif p_action='ticket' then
  if v_user.role<>'client' then raise exception 'Client access required.'; end if;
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
  if p_action='user-status' then
   v_status:=coalesce(p_payload->>'status','');
   if v_status not in ('active','suspended') or v_target=v_user.id then raise exception 'Invalid user or status.'; end if;
   update public.aj_profiles set status=v_status where id=v_target and role in ('client','back_office');
   if not found then raise exception 'Account not found.'; end if;
   v_target_type:='profile'; v_detail:=v_status;
  elsif p_action in ('user-role','staff-permissions') then
   v_role:=case when p_action='staff-permissions' then 'back_office' else coalesce(p_payload->>'role','') end;
   if v_role not in ('client','back_office') or v_target=v_user.id then raise exception 'Invalid account or role.'; end if;
   select * into v_target_user from public.aj_profiles where id=v_target and role in ('client','back_office') for update;
   if not found then raise exception 'Account or role change is not valid.'; end if;
   if v_role='back_office' then
    if v_target_user.status<>'active' or v_target_user.invite_pending or not exists(select 1 from auth.users where id=v_target and email_confirmed_at is not null) then raise exception 'Staff must have an active, email-verified account.'; end if;
    if exists(select 1 from public.aj_accounts where user_id=v_target) or exists(select 1 from public.aj_requests where user_id=v_target) or exists(select 1 from public.aj_tickets where user_id=v_target) or exists(select 1 from public.aj_kyc_documents where user_id=v_target) then raise exception 'Use a dedicated staff account without existing client activity.'; end if;
    if jsonb_typeof(p_payload->'permissions') is distinct from 'array' then raise exception 'Select Back Office permissions.'; end if;
    select array_agg(distinct p) into v_permissions from jsonb_array_elements_text(p_payload->'permissions') p;
    if coalesce(cardinality(v_permissions),0)=0 or not (v_permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage']::text[]) then raise exception 'Select valid Back Office permissions.';end if;
    insert into public.aj_staff_permissions(user_id,permissions) values(v_target,v_permissions)
      on conflict(user_id) do update set permissions=excluded.permissions,updated=now();
    v_detail:=array_to_string(v_permissions,', ');
   else
    if v_target_user.role<>'back_office' then raise exception 'Account or role change is not valid.';end if;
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
   if v_status not in ('Approved','Rejected') then raise exception 'Invalid application status.'; end if;
   select user_id into v_account_user from public.aj_accounts where id=v_target and account_type='live' and status in ('Pending','Reviewed') and aj_private.client_record(user_id) for update;
   if not found then raise exception 'Pending live account application not found.'; end if;
   if v_status='Approved' and not aj_private.kyc_verified(v_account_user) then raise exception 'Approve the client identity and address documents before approving this account.'; end if;
   update public.aj_accounts set status=v_status where id=v_target;
   v_target_type:='live account application';v_detail:=v_status;
  elsif p_action='request-status' then
   v_status:=coalesce(p_payload->>'status','');
   if v_status not in ('Approved','Reviewed','Rejected') then raise exception 'Invalid request status.'; end if;
   -- Demo requests are simulations. Live inquiries can only be marked reviewed or rejected.
   update public.aj_requests set status=v_status where id=v_target and status='Pending' and aj_private.client_record(user_id)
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
revoke execute on function aj_private.portal_action(text,jsonb) from public, anon, authenticated;
grant execute on function aj_private.portal_action(text,jsonb) to authenticated;


commit;
