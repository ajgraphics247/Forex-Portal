-- AJ Portal v6 — private KYC document submissions and manual account approval.
-- Apply after 0004. No real trading or payments are enabled.
begin;

create table public.aj_kyc_documents (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.aj_profiles(id) on delete restrict,
 kind text not null check(kind in ('identity','address')),
 storage_path text not null unique,
 mime_type text not null check(mime_type in ('image/jpeg','image/png','application/pdf')),
 size_bytes integer not null check(size_bytes between 1 and 3145728),
 status text not null default 'Uploading' check(status in ('Uploading','Pending','Approved','Rejected')),
 reason text not null default '' check(char_length(reason)<=500),
 reviewed_at timestamptz,
 reviewer_id uuid references public.aj_profiles(id) on delete set null,
 created timestamptz not null default now()
);
create unique index aj_kyc_current_doc on public.aj_kyc_documents(user_id,kind) where status in ('Uploading','Pending','Approved');
create index aj_kyc_user_created on public.aj_kyc_documents(user_id,created desc);
create index aj_kyc_pending on public.aj_kyc_documents(created desc) where status='Pending';
alter table public.aj_kyc_documents enable row level security;
revoke all on public.aj_kyc_documents from public,anon,authenticated;
grant select on public.aj_kyc_documents to authenticated;
create policy aj_kyc_read on public.aj_kyc_documents for select to authenticated
 using (((select aj_private.is_client()) and user_id=(select auth.uid()))
 or ((select public.aj_back_office_access()) and status<>'Uploading' and aj_private.client_record(user_id)));

-- Dedicated private bucket; no public URLs, no client overwrites, no deletion after submission.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('aj-portal-kyc-private','aj-portal-kyc-private',false,3145728,array['image/jpeg','image/png','application/pdf']);
create function aj_private.kyc_storage_read(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_kyc_documents d where d.storage_path=p_path
 and ((aj_private.is_client() and d.user_id=auth.uid())
 or (public.aj_back_office_access() and d.status<>'Uploading' and aj_private.client_record(d.user_id))))
$$;
create function aj_private.kyc_storage_draft(p_path text) returns boolean
language sql stable security definer set search_path='' as $$
 select aj_private.is_client() and exists(select 1 from public.aj_kyc_documents d
 where d.storage_path=p_path and d.user_id=auth.uid() and d.status='Uploading')
$$;
revoke execute on function aj_private.kyc_storage_read(text),aj_private.kyc_storage_draft(text) from public,anon,authenticated;
grant execute on function aj_private.kyc_storage_read(text),aj_private.kyc_storage_draft(text) to authenticated;
-- Restrictive guards also protect this bucket against unrelated permissive storage policies.
create policy aj_kyc_storage_anon_guard on storage.objects as restrictive for all to anon
 using(bucket_id<>'aj-portal-kyc-private') with check(bucket_id<>'aj-portal-kyc-private');
create policy aj_kyc_storage_select_guard on storage.objects as restrictive for select to authenticated
 using(bucket_id<>'aj-portal-kyc-private' or aj_private.kyc_storage_read(name));
create policy aj_kyc_storage_insert_guard on storage.objects as restrictive for insert to authenticated
 with check(bucket_id<>'aj-portal-kyc-private' or aj_private.kyc_storage_draft(name));
create policy aj_kyc_storage_update_guard on storage.objects as restrictive for update to authenticated
 using(bucket_id<>'aj-portal-kyc-private') with check(bucket_id<>'aj-portal-kyc-private');
create policy aj_kyc_storage_delete_guard on storage.objects as restrictive for delete to authenticated
 using(bucket_id<>'aj-portal-kyc-private' or aj_private.kyc_storage_draft(name));
create policy aj_kyc_storage_read on storage.objects for select to authenticated
 using(bucket_id='aj-portal-kyc-private' and aj_private.kyc_storage_read(name));
create policy aj_kyc_storage_upload on storage.objects for insert to authenticated
 with check(bucket_id='aj-portal-kyc-private' and aj_private.kyc_storage_draft(name));
create policy aj_kyc_storage_discard on storage.objects for delete to authenticated
 using(bucket_id='aj-portal-kyc-private' and aj_private.kyc_storage_draft(name));

-- Reservation and finalization bind each object to a verified client and immutable document record.
create function public.aj_kyc_begin_upload(p_kind text,p_mime_type text,p_size integer,p_consent boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_profile public.aj_profiles%rowtype; v_id uuid:=gen_random_uuid(); v_path text; v_ext text;
begin
 select * into v_profile from public.aj_profiles where id=auth.uid() for update;
 if not found or v_profile.role<>'client' or v_profile.status<>'active' then raise exception 'Active client access required.'; end if;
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
create function public.aj_kyc_finalize(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare d public.aj_kyc_documents%rowtype;
begin
 if not aj_private.is_client() then raise exception 'Active client access required.'; end if;
 select * into d from public.aj_kyc_documents where id=p_id and user_id=auth.uid() and status='Uploading' for update;
 if not found then raise exception 'Unfinished upload not found.'; end if;
 if not exists(select 1 from storage.objects o where o.bucket_id='aj-portal-kyc-private' and o.name=d.storage_path and o.metadata->>'size'=d.size_bytes::text and lower(o.metadata->>'mimetype')=d.mime_type) then raise exception 'Document upload is incomplete or does not match.'; end if;
 update public.aj_kyc_documents set status='Pending' where id=d.id;
end;
$$;
create function public.aj_kyc_cancel(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare d public.aj_kyc_documents%rowtype;
begin
 if not aj_private.is_client() then raise exception 'Active client access required.'; end if;
 select * into d from public.aj_kyc_documents where id=p_id and user_id=auth.uid() and status='Uploading' for update;
 if not found then raise exception 'Unfinished upload not found.'; end if;
 if exists(select 1 from storage.objects where bucket_id='aj-portal-kyc-private' and name=d.storage_path) then raise exception 'Remove the unfinished file before discarding its record.'; end if;
 delete from public.aj_kyc_documents where id=d.id;
end;
$$;
revoke execute on function public.aj_kyc_begin_upload(text,text,integer,boolean),public.aj_kyc_finalize(uuid),public.aj_kyc_cancel(uuid) from public,anon,authenticated;
grant execute on function public.aj_kyc_begin_upload(text,text,integer,boolean),public.aj_kyc_finalize(uuid),public.aj_kyc_cancel(uuid) to authenticated;

create function aj_private.kyc_verified(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select count(distinct kind)=2 from public.aj_kyc_documents where user_id=p_user and status='Approved'
$$;
revoke execute on function aj_private.kyc_verified(uuid) from public,anon,authenticated;

-- Preserve prior Reviewed applications as awaiting explicit KYC-based approval.
alter table public.aj_accounts drop constraint aj_accounts_type_balance_status_check;
alter table public.aj_accounts add constraint aj_accounts_type_balance_status_check check(
 (account_type='demo' and balance=1000000 and status='Ready') or
 (account_type='live' and balance=0 and status in ('Pending','Reviewed','Approved','Rejected'))
);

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
begin
 if auth.uid() is null then raise exception 'Sign in first.'; end if;
 select * into v_user from public.aj_profiles where id=auth.uid() for update;
 if not found or v_user.status<>'active' then raise exception 'Active portal account required.'; end if;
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
  if p_action in ('user-status','user-role') then
   if v_user.role<>'admin' then raise exception 'Administrator access required.'; end if;
  elsif p_action in ('request-status','review-live-account','review-kyc','reply','signal','delete-signal') then
   if v_user.role not in ('back_office','admin') then raise exception 'Back Office access required.'; end if;
  else raise exception 'Unknown action.';
  end if;
  if p_action in ('user-status','user-role','request-status','review-live-account','review-kyc','reply','delete-signal') then
   if coalesce(p_payload->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid record.'; end if;
   v_target:=(p_payload->>'id')::uuid;
  end if;
  if p_action='user-status' then
   v_status:=coalesce(p_payload->>'status','');
   if v_status not in ('active','suspended') or v_target=v_user.id then raise exception 'Invalid user or status.'; end if;
   update public.aj_profiles set status=v_status where id=v_target and role in ('client','back_office');
   if not found then raise exception 'Account not found.'; end if;
   v_target_type:='profile'; v_detail:=v_status;
  elsif p_action='user-role' then
   v_role:=coalesce(p_payload->>'role','');
   if v_role not in ('client','back_office') or v_target=v_user.id then raise exception 'Invalid account or role.'; end if;
   select * into v_target_user from public.aj_profiles where id=v_target and role in ('client','back_office') for update;
   if not found or v_target_user.role=v_role then raise exception 'Account or role change is not valid.'; end if;
   if v_role='back_office' then
    if v_target_user.status<>'active' or not exists(select 1 from auth.users where id=v_target and email_confirmed_at is not null) then raise exception 'Staff must have an active, email-verified account.'; end if;
    if exists(select 1 from public.aj_accounts where user_id=v_target)
       or exists(select 1 from public.aj_requests where user_id=v_target)
       or exists(select 1 from public.aj_tickets where user_id=v_target)
       or exists(select 1 from public.aj_kyc_documents where user_id=v_target)
       then raise exception 'Use a dedicated staff account without existing client activity.'; end if;
   end if;
   update public.aj_profiles set role=v_role where id=v_target;
   v_target_type:='profile'; v_detail:=v_role;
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
  values(v_user.id,v_user.name,v_user.role,case when p_action in ('user-status','user-role') then 'admin' else 'back_office' end,p_action,v_target_type,v_target,coalesce(v_detail,''));

 end if;
end;
$$;
revoke execute on function aj_private.portal_action(text,jsonb) from public, anon, authenticated;
grant execute on function aj_private.portal_action(text,jsonb) to authenticated;


commit;
