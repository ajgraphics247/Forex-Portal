-- AJ Portal v3: separate Client, Back Office and Admin workspaces.
-- Run once AFTER 0001_aj_portal.sql. Existing profiles and portal data are preserved.
begin;
alter table public.aj_profiles drop constraint aj_profiles_role_check;
alter table public.aj_profiles add constraint aj_profiles_role_check
 check (role in ('client','back_office','admin'));

create table public.aj_audit_log (
 id uuid primary key default gen_random_uuid(),
 actor_id uuid references public.aj_profiles(id) on delete set null,
 actor_name text not null,
 actor_role text not null check(actor_role in ('admin','back_office')),
 action text not null,
 target_type text not null,
 target_id uuid,
 detail text not null default '',
 created timestamptz not null default now()
);
create index aj_audit_log_created on public.aj_audit_log(created desc);
alter table public.aj_audit_log enable row level security;
revoke all on public.aj_audit_log from public, anon, authenticated;
grant select on public.aj_audit_log to authenticated;
create policy aj_audit_admin_read on public.aj_audit_log for select to authenticated
 using ((select aj_private.is_admin()));

create function aj_private.is_back_office()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_profiles where id=(select auth.uid()) and status='active' and role='back_office')
$$;
create function aj_private.is_client()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_profiles where id=(select auth.uid()) and status='active' and role='client')
$$;
create function aj_private.client_record(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_profiles where id=p_id and role='client')
$$;
revoke execute on function aj_private.is_back_office(), aj_private.is_client(), aj_private.client_record(uuid) from public, anon, authenticated;
grant execute on function aj_private.is_back_office(), aj_private.is_client(), aj_private.client_record(uuid) to authenticated;

-- Admin owns access control and audit only; operational records belong to Back Office.
drop policy aj_profiles_read on public.aj_profiles;
create policy aj_profiles_read on public.aj_profiles for select to authenticated
 using (id=(select auth.uid()) or (select aj_private.is_admin())
   or ((select aj_private.is_back_office()) and role='client'));
drop policy aj_accounts_read on public.aj_accounts;
create policy aj_accounts_read on public.aj_accounts for select to authenticated
 using (((select aj_private.is_client()) and user_id=(select auth.uid()))
   or ((select aj_private.is_back_office()) and aj_private.client_record(user_id)));
drop policy aj_requests_read on public.aj_requests;
create policy aj_requests_read on public.aj_requests for select to authenticated
 using (((select aj_private.is_client()) and user_id=(select auth.uid()))
   or ((select aj_private.is_back_office()) and aj_private.client_record(user_id)));
drop policy aj_tickets_read on public.aj_tickets;
create policy aj_tickets_read on public.aj_tickets for select to authenticated
 using (((select aj_private.is_client()) and user_id=(select auth.uid()))
   or ((select aj_private.is_back_office()) and aj_private.client_record(user_id)));
drop policy aj_signals_read on public.aj_signals;
create policy aj_signals_read on public.aj_signals for select to authenticated
 using ((select aj_private.is_client()) or (select aj_private.is_back_office()));

create or replace function aj_private.portal_action(p_action text,p_payload jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
 v_user public.aj_profiles%rowtype;
 v_name text;
 v_country text;
 v_label text;
 v_kind text;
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
begin
 if auth.uid() is null then raise exception 'Sign in first.'; end if;
 select * into v_user from public.aj_profiles where id=auth.uid() for update;
 if not found or v_user.status<>'active' then raise exception 'Active portal account required.'; end if;
 if p_payload is null or pg_catalog.jsonb_typeof(p_payload)<>'object' then raise exception 'Invalid request.'; end if;
 if p_action='profile' then
  v_name:=pg_catalog.btrim(coalesce(p_payload->>'name',''));
  v_country:=pg_catalog.btrim(coalesce(p_payload->>'country',''));
  if pg_catalog.char_length(v_name) not between 2 and 80 or pg_catalog.char_length(v_country) not between 1 and 80 then raise exception 'Name and country are required.'; end if;
  update public.aj_profiles set name=v_name,country=v_country where id=v_user.id;
 elsif p_action='account' then
  if v_user.role<>'client' then raise exception 'Client access required.'; end if;
  v_label:=pg_catalog.btrim(coalesce(p_payload->>'label',''));
  if pg_catalog.char_length(v_label) not between 1 and 60 then raise exception 'Enter a valid account name.'; end if;
  if (select count(*) from public.aj_accounts where user_id=v_user.id)>=10 then raise exception 'Maximum 10 demo accounts.'; end if;
  insert into public.aj_accounts(user_id,label) values(v_user.id,v_label);
 elsif p_action='request' then
  if v_user.role<>'client' then raise exception 'Client access required.'; end if;
  v_kind:=coalesce(p_payload->>'kind','');
  v_amount_text:=coalesce(p_payload->>'amount','');
  if v_kind not in ('Deposit','Withdrawal') or v_amount_text !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
  v_amount:=v_amount_text::numeric;
  if v_amount not between 1 and 100000 then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
  insert into public.aj_requests(user_id,kind,amount) values(v_user.id,v_kind,(v_amount*100)::integer);
 elsif p_action='ticket' then
  if v_user.role<>'client' then raise exception 'Client access required.'; end if;
  v_subject:=pg_catalog.btrim(coalesce(p_payload->>'subject',''));
  v_message:=pg_catalog.btrim(coalesce(p_payload->>'message',''));
  if pg_catalog.char_length(v_subject) not between 1 and 100 or pg_catalog.char_length(v_message) not between 1 and 2000 then raise exception 'Enter a subject and a message.'; end if;
  insert into public.aj_tickets(user_id,subject,message) values(v_user.id,v_subject,v_message);
 else
  -- Do not trust the interface, JWT metadata, or requested role.
  -- Staff can operate client records; Admin can manage identity/access only.
  if p_action in ('user-status','user-role') then
   if v_user.role<>'admin' then raise exception 'Administrator access required.'; end if;
  elsif p_action in ('request-status','reply','signal','delete-signal') then
   if v_user.role<>'back_office' then raise exception 'Back Office access required.'; end if;
  else raise exception 'Unknown action.';
  end if;
  if p_action in ('user-status','user-role','request-status','reply','delete-signal') then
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
       then raise exception 'Use a dedicated staff account without existing client activity.'; end if;
   end if;
   update public.aj_profiles set role=v_role where id=v_target;
   v_target_type:='profile'; v_detail:=v_role;
  elsif p_action='request-status' then
   v_status:=coalesce(p_payload->>'status','');
   if v_status not in ('Approved','Rejected') then raise exception 'Invalid request status.'; end if;
   -- Administrative simulation only: no actual funds transfer.
   update public.aj_requests set status=v_status where id=v_target and status='Pending' and aj_private.client_record(user_id);
   if not found then raise exception 'Pending client request not found.'; end if;
   v_target_type:='funding request'; v_detail:=v_status;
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
  insert into public.aj_audit_log(actor_id,actor_name,actor_role,action,target_type,target_id,detail)
  values(v_user.id,v_user.name,v_user.role,p_action,v_target_type,v_target,coalesce(v_detail,''));

 end if;
end;
$$;
revoke execute on function aj_private.portal_action(text,jsonb) from public, anon, authenticated;
grant execute on function aj_private.portal_action(text,jsonb) to authenticated;


commit;
