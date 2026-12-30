-- AJ Portal v5: administrator can enter Back Office without signing out.
-- Apply once after 0003. Client and Back Office staff roles stay restricted.
-- Admin identity is retained and staff operations are separately audited.
begin;
alter table public.aj_audit_log add column actor_workspace text;
update public.aj_audit_log set actor_workspace=actor_role;
alter table public.aj_audit_log alter column actor_workspace set not null;
alter table public.aj_audit_log add constraint aj_audit_workspace_check check(actor_workspace in ('admin','back_office'));

-- Invoker helper used to verify the upgrade before the admin interface opens Back Office.
create function public.aj_back_office_access()
returns boolean language sql stable security invoker set search_path='' as $$
 select aj_private.is_back_office() or aj_private.is_admin()
$$;
revoke execute on function public.aj_back_office_access() from public,anon,authenticated;
grant execute on function public.aj_back_office_access() to authenticated;

drop policy aj_accounts_read on public.aj_accounts;
create policy aj_accounts_read on public.aj_accounts for select to authenticated
 using (((select aj_private.is_client()) and user_id=(select auth.uid()))
  or ((select public.aj_back_office_access()) and aj_private.client_record(user_id)));
drop policy aj_requests_read on public.aj_requests;
create policy aj_requests_read on public.aj_requests for select to authenticated
 using (((select aj_private.is_client()) and user_id=(select auth.uid()))
  or ((select public.aj_back_office_access()) and aj_private.client_record(user_id)));
drop policy aj_tickets_read on public.aj_tickets;
create policy aj_tickets_read on public.aj_tickets for select to authenticated
 using (((select aj_private.is_client()) and user_id=(select auth.uid()))
  or ((select public.aj_back_office_access()) and aj_private.client_record(user_id)));
drop policy aj_signals_read on public.aj_signals;
create policy aj_signals_read on public.aj_signals for select to authenticated
 using ((select aj_private.is_client()) or (select public.aj_back_office_access()));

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
  if v_mode='live' and not exists(select 1 from public.aj_accounts where user_id=v_user.id and account_type='live' and status='Reviewed') then raise exception 'A reviewed live account application is required before submitting a funding inquiry.'; end if;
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
  elsif p_action in ('request-status','review-live-account','reply','signal','delete-signal') then
   if v_user.role not in ('back_office','admin') then raise exception 'Back Office access required.'; end if;
  else raise exception 'Unknown action.';
  end if;
  if p_action in ('user-status','user-role','request-status','review-live-account','reply','delete-signal') then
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
  elsif p_action='review-live-account' then
   v_status:=coalesce(p_payload->>'status','');
   if v_status not in ('Reviewed','Rejected') then raise exception 'Invalid application status.'; end if;
   -- A reviewed application is not an activated brokerage account.
   update public.aj_accounts set status=v_status where id=v_target and account_type='live' and status='Pending' and aj_private.client_record(user_id);
   if not found then raise exception 'Pending live account application not found.'; end if;
   v_target_type:='live account application'; v_detail:=v_status;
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
