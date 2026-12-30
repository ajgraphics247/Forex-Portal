-- AJ Portal 10.17. Apply after 0023. Trusted registration source and review gate.
begin;
alter table public.aj_profiles
 add column registration_source text not null default 'self' check(registration_source in ('self','invited')),
 add column registration_status text not null default 'Pending' check(registration_status in ('Pending','Verified')),
 add column email_verified boolean not null default false,
 add column registration_verified_at timestamptz;
-- Preserve existing completed invitations and existing identity submissions.
-- All other self-registered clients require manual registration review.
update public.aj_profiles p set registration_source=case when u.invited_at is not null then 'invited' else 'self' end,
 email_verified=(u.email_confirmed_at is not null),
 registration_status=case when u.email_confirmed_at is not null and not p.invite_pending and
 (u.invited_at is not null or p.role<>'client' or exists(select 1 from public.aj_kyc_documents d where d.user_id=p.id)) then 'Verified' else 'Pending' end,
 registration_verified_at=case when u.email_confirmed_at is not null and not p.invite_pending and
 (u.invited_at is not null or p.role<>'client' or exists(select 1 from public.aj_kyc_documents d where d.user_id=p.id)) then now() else null end
 from auth.users u where p.id=u.id;

create function aj_private.sync_registration_auth() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.aj_profiles set
  registration_source=case when new.invited_at is not null then 'invited' else 'self' end,
  email_verified=(new.email_confirmed_at is not null)
 where id=new.id;
 return new;
end;
$$;
revoke execute on function aj_private.sync_registration_auth() from public,anon,authenticated;
-- PostgreSQL runs same-event triggers in name order, after profile creation and invite marking.
create trigger aj_zz_registration_sync after insert or update of invited_at,email_confirmed_at on auth.users
 for each row execute function aj_private.sync_registration_auth();

alter table public.aj_staff_permissions drop constraint aj_staff_permissions_permissions_check;
alter table public.aj_staff_permissions add constraint aj_staff_permissions_permissions_check check(cardinality(permissions)>0 and permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review']::text[]);
alter table public.aj_admin_limits drop constraint aj_admin_limits_permissions_check;
alter table public.aj_admin_limits add constraint aj_admin_limits_permissions_check check(permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review']::text[]);
alter table public.aj_notifications drop constraint aj_notifications_event_type_check;
alter table public.aj_notifications add constraint aj_notifications_event_type_check check(event_type in (
 'kyc_approved','kyc_rejected','live_account_approved','live_account_rejected',
 'demo_deposit_approved','demo_deposit_rejected','demo_withdrawal_approved','demo_withdrawal_rejected','registration_verified'
));
drop policy aj_profiles_read on public.aj_profiles;
create policy aj_profiles_read on public.aj_profiles for select to authenticated
 using (id=auth.uid() or (select aj_private.is_admin()) or (aj_private.client_record(id) and (select public.aj_my_permissions()) && array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','registration_review']::text[]));

create or replace function public.aj_complete_invite() returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null and invited_at is not null and coalesce(encrypted_password,'')<>'') then raise exception 'Confirm your invitation and set a password first.'; end if;
 update public.aj_profiles set invite_pending=false,registration_source='invited',registration_status='Verified',email_verified=true,registration_verified_at=now() where id=auth.uid() and role='client' and status='active' and invite_pending;
 if not found then raise exception 'Pending client invitation not found.'; end if;
end;
$$;

create or replace function public.aj_my_permissions() returns text[] language sql stable security definer set search_path='' as $$
 select case when aj_private.is_admin() then coalesce((select permissions from public.aj_admin_limits where user_id=auth.uid()),array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review']::text[])
 else coalesce((select a.permissions from public.aj_staff_permissions a join public.aj_profiles p on p.id=a.user_id where p.id=auth.uid() and p.role='back_office' and p.status='active'),array[]::text[]) end
$$;

create or replace function public.aj_set_admin_access(p_target uuid,p_sections text[],p_permissions text[]) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; target public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=auth.uid() for update;
 if not found or actor.status<>'active' or actor.invite_pending or not aj_private.admin_full() then raise exception 'Only a full admin can change Admin access.'; end if;
 if p_target is null or p_target=actor.id then raise exception 'You cannot change your own access.'; end if;
 if coalesce(cardinality(p_sections),0)=0 or p_permissions is null or not (p_sections <@ array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log']::text[]) or not (p_permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review']::text[]) then raise exception 'Select valid Admin and Back Office controls.'; end if;
 select * into target from public.aj_profiles where id=p_target for update;
 if not found or target.status<>'active' or target.invite_pending or not exists(select 1 from auth.users where id=p_target and email_confirmed_at is not null) then raise exception 'Staff must have an active, email-verified account.'; end if;
 delete from public.aj_staff_permissions where user_id=p_target;
 update public.aj_profiles set role='admin' where id=p_target;
 if p_sections @> array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log']::text[] and p_permissions @> array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review']::text[] then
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
    if coalesce(cardinality(v_permissions),0)=0 or not (v_permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review']::text[]) then raise exception 'Select valid Back Office permissions.';end if;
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

create or replace function public.aj_kyc_begin_upload(p_kind text,p_mime_type text,p_size integer,p_consent boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_profile public.aj_profiles%rowtype; v_id uuid:=gen_random_uuid(); v_path text; v_ext text;
begin
 select * into v_profile from public.aj_profiles where id=auth.uid() for update;
 if not found or v_profile.status<>'active' or v_profile.invite_pending then raise exception 'Active portal account required.'; end if;
 if not exists(select 1 from auth.users where id=v_profile.id and email_confirmed_at is not null) then raise exception 'Confirm your email first.'; end if;
 if v_profile.role='client' and v_profile.registration_status<>'Verified' then raise exception 'Account verification is required before you can upload KYC documents.'; end if;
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

create function public.aj_verify_registration(p_target uuid) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; target public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=auth.uid();
 if not found or actor.status<>'active' or actor.invite_pending or not aj_private.staff_can('registration_review') then raise exception 'Registration verification permission is required.'; end if;
 if p_target is null or p_target=actor.id then raise exception 'You cannot verify your own registration.'; end if;
 select * into target from public.aj_profiles where id=p_target for update;
 if not found or target.role<>'client' or target.status<>'active' or target.invite_pending or target.registration_source<>'self' or target.registration_status<>'Pending' then raise exception 'Pending self-registration not found.'; end if;
 if not target.email_verified or not exists(select 1 from auth.users where id=p_target and email_confirmed_at is not null) then raise exception 'The client must confirm their email first.'; end if;
 update public.aj_profiles set registration_status='Verified',registration_verified_at=now() where id=p_target;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(actor.id,actor.name,actor.role,'back_office','verify-registration','profile',p_target,'Registration verified');
 insert into public.aj_notifications(user_id,event_type,source_id,title,message)
 values(p_target,'registration_verified',p_target,'Account verified','Your account has been verified. You can now upload your KYC documents.')
 on conflict(user_id,event_type,source_id) do nothing;
end;
$$;
revoke execute on function public.aj_verify_registration(uuid) from public,anon,authenticated;
grant execute on function public.aj_verify_registration(uuid) to authenticated;
commit;
