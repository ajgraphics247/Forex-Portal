-- AJ Portal 10.16: apply once after 0022.
-- New funding requests must identify an eligible trading account owned by the requester.
-- Approval, posting to the selected demo account and notification are one transaction.
-- Historical unassigned requests stay in the virtual wallet; they are not guessed or re-posted.
begin;

alter table public.aj_accounts drop constraint aj_accounts_type_balance_status_check;
alter table public.aj_accounts alter column balance type bigint;
alter table public.aj_accounts add constraint aj_accounts_type_balance_status_check check(
 (account_type='demo' and balance between 0 and 1000000000000 and status='Ready') or
 (account_type='live' and balance=0 and status in ('Pending','Reviewed','Approved','Rejected'))
);
alter table public.aj_accounts add constraint aj_accounts_funding_identity unique(id,user_id,account_type);

alter table public.aj_requests add column account_id uuid;
alter table public.aj_requests add column account_label text;
alter table public.aj_requests add constraint aj_requests_account_label_check
 check ((account_id is null and account_label is null) or (account_id is not null and account_label is not null and char_length(account_label) between 1 and 60));
alter table public.aj_requests add constraint aj_requests_account_owner_type_fk
 foreign key(account_id,user_id,account_type) references public.aj_accounts(id,user_id,account_type) deferrable initially immediate;
create index aj_requests_funding_account on public.aj_requests(account_id);

-- The selected account's identity and label are server-validated and recorded.
-- The trigger also closes the old RPC path that did not supply an account ID.
create function aj_private.link_funding_account() returns trigger
language plpgsql security definer set search_path='' as $$
declare a public.aj_accounts%rowtype;
begin
 if tg_op='UPDATE' then
  if new.account_id is distinct from old.account_id or new.account_label is distinct from old.account_label
     or new.user_id is distinct from old.user_id or new.account_type is distinct from old.account_type
     or new.kind is distinct from old.kind or new.amount is distinct from old.amount
     or new.method_code is distinct from old.method_code then
   raise exception 'A submitted funding request cannot change its account, amount or method.';
  end if;
  return new;
 end if;
 if new.account_id is null then raise exception 'Select a trading account.'; end if;
 select * into a from public.aj_accounts where id=new.account_id and user_id=new.user_id
  and account_type=new.account_type and ((account_type='demo' and status='Ready') or (account_type='live' and status='Approved')) for share;
 if not found then raise exception 'Select an eligible trading account in your current account mode.'; end if;
 if new.account_type='demo' and new.kind='Withdrawal' and new.amount>a.balance then
  raise exception 'Insufficient balance in the selected demo account.';
 end if;
 if new.status<>'Pending' then raise exception 'New funding requests must be pending.'; end if;
 new.account_label:=a.label;
 return new;
end;
$$;
revoke execute on function aj_private.link_funding_account() from public,anon,authenticated;
create trigger aj_link_funding_account before insert or update on public.aj_requests
 for each row execute function aj_private.link_funding_account();

-- Keep the existing portal RPC interface while intercepting just the new request flow.
-- All other actions continue to use the previous, permission-checked implementation.
create function aj_private.submit_account_funding(p_payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
 v_user public.aj_profiles%rowtype;
 v_mode text; v_kind text; v_amount_text text; v_amount numeric; v_account uuid;
begin
 if auth.uid() is null then raise exception 'Sign in first.'; end if;
 select * into v_user from public.aj_profiles where id=auth.uid() for update;
 if not found or v_user.status<>'active' or v_user.invite_pending then raise exception 'Active portal account required.'; end if;
 if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Invalid request.'; end if;
 v_mode:=coalesce(p_payload->>'account_type','demo');
 if v_mode not in ('demo','live') then raise exception 'Invalid account type.'; end if;
 if coalesce(p_payload->>'account_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Select a trading account.'; end if;
 v_account:=(p_payload->>'account_id')::uuid;
 v_kind:=coalesce(p_payload->>'kind',''); v_amount_text:=coalesce(p_payload->>'amount','');
 if v_kind not in ('Deposit','Withdrawal') or v_amount_text !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
 v_amount:=v_amount_text::numeric;
 if v_amount not between 1 and 100000 then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
 if v_mode='live' and not aj_private.kyc_verified(v_user.id) then raise exception 'KYC approval is required before submitting a live funding inquiry.'; end if;
 perform 1 from public.aj_payment_methods where code=p_payload->>'method_code'
  and (case when v_kind='Deposit' then deposit_enabled else withdrawal_enabled end) for share;
 if not found then raise exception 'Select an available funding method.'; end if;
 insert into public.aj_requests(user_id,kind,amount,account_type,method_code,account_id)
  values(v_user.id,v_kind,(v_amount*100)::integer,v_mode,p_payload->>'method_code',v_account);
end;
$$;
revoke execute on function aj_private.submit_account_funding(jsonb) from public,anon,authenticated;
grant execute on function aj_private.submit_account_funding(jsonb) to authenticated;

create or replace function public.aj_portal_action(p_action text,p_payload jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p_action='request' then perform aj_private.submit_account_funding(p_payload);
 else perform aj_private.portal_action(p_action,p_payload);
 end if;
end;
$$;
revoke execute on function public.aj_portal_action(text,jsonb) from public,anon,authenticated;
grant execute on function public.aj_portal_action(text,jsonb) to authenticated;

-- Selected-account credits/debits are included in account.balance. Only historical
-- (unlinked) approved funding contributes a separate wallet adjustment.
create function aj_private.legacy_demo_funding(p_user uuid) returns bigint
language sql stable security definer set search_path='' as $$
 select coalesce(sum(case when kind='Deposit' then amount::bigint else -amount::bigint end),0)
 from public.aj_requests where user_id=p_user and account_type='demo' and status='Approved' and account_id is null
$$;
revoke execute on function aj_private.legacy_demo_funding(uuid) from public,anon,authenticated;

create or replace function aj_private.demo_wallet_balance(p_user uuid) returns bigint
language sql stable security definer set search_path='' as $$
 select coalesce((select sum(balance) from public.aj_accounts where user_id=p_user and account_type='demo'),0)
  + aj_private.legacy_demo_funding(p_user)
$$;

-- Never apply an approved request again, and serialize all settlements for a wallet.
-- The transaction takes the account row lock before changing its balance; any
-- failed approval rolls back both balance and status, including queued notices.
create or replace function aj_private.guard_demo_funding_approval() returns trigger
language plpgsql security definer set search_path='' as $$
declare b bigint; delta bigint;
begin
 if old.status is distinct from new.status and old.status<>'Pending' then
  raise exception 'This funding request has already been decided.';
 end if;
 if new.account_type='demo' and new.status='Approved' and old.status='Pending' then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('aj-demo-wallet:'||new.user_id::text,0));
  if new.account_id is not null then
   select balance into b from public.aj_accounts where id=new.account_id and user_id=new.user_id and account_type='demo' and status='Ready' for update;
   if not found then raise exception 'Selected demo account is no longer available.'; end if;
   if new.kind='Withdrawal' and new.amount>b then
    raise exception 'Insufficient balance in the selected demo account.';
   end if;
   delta:=case when new.kind='Deposit' then new.amount::bigint else -new.amount::bigint end;
   if b+delta>1000000000000 then raise exception 'Selected demo account balance limit reached.'; end if;
  end if;
  if new.kind='Withdrawal' and new.amount>aj_private.demo_wallet_balance(new.user_id) then
   raise exception 'Insufficient demo wallet balance to approve this withdrawal.';
  end if;
  if new.account_id is not null then
   update public.aj_accounts set balance=b+delta where id=new.account_id and user_id=new.user_id and account_type='demo';
  end if;
 end if;
 return new;
end;
$$;

-- The balance snapshot exposes the legacy adjustment so the UI can explain why
-- existing aggregate wallet funds may differ from individual account balances.
create or replace function public.aj_my_client_updates() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_user uuid:=auth.uid();
begin
 if not aj_private.is_client() then raise exception 'Active portal account required.'; end if;
 return jsonb_build_object(
  'demoBalance',aj_private.demo_wallet_balance(v_user),
  'legacyFundingBalance',aj_private.legacy_demo_funding(v_user),
  'unreadCount',(select count(*) from public.aj_notifications where user_id=v_user and read_at is null),
  'notifications',coalesce((select jsonb_agg(to_jsonb(n) order by n.created desc,n.id desc)
      from (select id,event_type,title,message,read_at,created from public.aj_notifications
            where user_id=v_user order by created desc,id desc limit 100) n),'[]'::jsonb)
 );
end;
$$;

-- Keep the prior KYC/live decision logic, extending demo funding notifications
-- to identify the selected trading account without revealing staff identities.
create or replace function aj_private.notify_client_decision() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 event_key text; label text; heading text; body text; decision text;
begin
 if old.status is not distinct from new.status or new.status not in ('Approved','Rejected') then return new; end if;
 decision:=lower(new.status);
 if tg_table_name='aj_kyc_documents' then
  if old.status<>'Pending' then return new; end if;
  label:=case new.kind when 'identity' then 'Identity document' else 'Proof of address' end;
  event_key:='kyc_'||decision;
  heading:=label||' '||decision;
  body:='Your '||lower(label)||' has been '||decision||'.';
  if new.status='Approved' then
   -- Avoid losing the final-verification notice during overlapping reviews.
   perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('aj-kyc:'||new.user_id::text,0));
   if aj_private.kyc_verified(new.user_id) then
    heading:='KYC verified';
    body:=body||' Your KYC verification is complete.';
   else
    body:=body||' Check the KYC verification page for any remaining requirements.';
   end if;
  end if;
 elsif tg_table_name='aj_accounts' then
  if new.account_type<>'live' or old.status not in ('Pending','Reviewed') then return new; end if;
  event_key:='live_account_'||decision;
  heading:='Live Account '||decision;
  body:='Your Live Account application ('||new.label||') has been '||decision||'.';
 elsif tg_table_name='aj_requests' then
  if new.account_type<>'demo' or old.status<>'Pending' then return new; end if;
  event_key:='demo_'||lower(new.kind)||'_'||decision;
  heading:='Demo '||lower(new.kind)||' '||decision;
  body:='Your virtual '||lower(new.kind)||' of USD '||pg_catalog.to_char(new.amount::numeric/100,'FM999,999,990.00')||' has been '||decision||'.';
  if new.account_id is not null then
   body:=body||' Trading account: '||new.account_label||' (#'||left(new.account_id::text,8)||').';
   if new.status='Approved' then body:=body||' The selected demo account balance has been updated.'; end if;
  elsif new.status='Approved' then body:=body||' Your demo wallet balance has been updated.'; end if;
 else return new;
 end if;
 if new.status='Rejected' and coalesce(new.reason,'')<>'' then body:=body||' Reason: '||new.reason; end if;
 insert into public.aj_notifications(user_id,event_type,source_id,title,message)
 values(new.user_id,event_key,new.id,heading,pg_catalog.left(body,1000))
 on conflict(user_id,event_type,source_id) do nothing;
 return new;
end;
$$;

commit;
