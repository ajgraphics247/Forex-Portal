-- AJ Portal 10.15: apply once after 0021.
-- In-app decisions and a virtual wallet calculated from settled demo records.
-- Real deposits, withdrawals and live account balances remain disabled.
begin;

create table public.aj_notifications (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.aj_profiles(id) on delete cascade,
 event_type text not null check(event_type in (
  'kyc_approved','kyc_rejected','live_account_approved','live_account_rejected',
  'demo_deposit_approved','demo_deposit_rejected','demo_withdrawal_approved','demo_withdrawal_rejected'
 )),
 source_id uuid not null,
 title text not null check(char_length(title) between 1 and 100),
 message text not null check(char_length(message) between 1 and 1000),
 read_at timestamptz,
 created timestamptz not null default now(),
 unique(user_id,event_type,source_id)
);
create index aj_notifications_recent on public.aj_notifications(user_id,created desc,id desc);
create index aj_notifications_unread on public.aj_notifications(user_id) where read_at is null;
alter table public.aj_notifications enable row level security;
revoke all on public.aj_notifications from public,anon,authenticated;
grant select on public.aj_notifications to authenticated;
create policy aj_notifications_own on public.aj_notifications for select to authenticated
 using(user_id=(select auth.uid()) and (select aj_private.is_client()));

-- Each existing demo account contributes its original virtual starting balance.
-- Approved requests are immutable settlement records. Sum them once, rather than
-- changing a trading account's balance or applying a credit again on refresh.
create function aj_private.demo_wallet_balance(p_user uuid) returns bigint
language sql stable security definer set search_path='' as $$
 select
  coalesce((select sum(balance::bigint) from public.aj_accounts where user_id=p_user and account_type='demo'),0)
  + coalesce((select sum(case when kind='Deposit' then amount::bigint else -amount::bigint end)
      from public.aj_requests where user_id=p_user and account_type='demo' and status='Approved'),0)
$$;
revoke execute on function aj_private.demo_wallet_balance(uuid) from public,anon,authenticated;

-- Serialize approval of demo funding for each wallet; new withdrawals cannot
-- exceed available virtual funds. Existing approved records remain untouched.
create function aj_private.guard_demo_funding_approval() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.account_type='demo' and new.status='Approved' and old.status is distinct from new.status then
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('aj-demo-wallet:'||new.user_id::text,0));
  if new.kind='Withdrawal' and new.amount>aj_private.demo_wallet_balance(new.user_id) then
   raise exception 'Insufficient demo balance to approve this withdrawal.';
  end if;
 end if;
 return new;
end;
$$;
revoke execute on function aj_private.guard_demo_funding_approval() from public,anon,authenticated;
create trigger aj_demo_funding_approval before update of status on public.aj_requests
 for each row execute function aj_private.guard_demo_funding_approval();

-- Notifications are written in the same transaction as the authorized decision:
-- a rejected/rolled-back operation never produces a notification.
create function aj_private.notify_client_decision() returns trigger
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
  if new.status='Approved' then body:=body||' Your demo balance has been updated.'; end if;
 else return new;
 end if;
 if new.status='Rejected' and coalesce(new.reason,'')<>'' then body:=body||' Reason: '||new.reason; end if;
 insert into public.aj_notifications(user_id,event_type,source_id,title,message)
 values(new.user_id,event_key,new.id,heading,pg_catalog.left(body,1000))
 on conflict(user_id,event_type,source_id) do nothing;
 return new;
end;
$$;
revoke execute on function aj_private.notify_client_decision() from public,anon,authenticated;
create trigger aj_notify_kyc after update of status on public.aj_kyc_documents
 for each row execute function aj_private.notify_client_decision();
create trigger aj_notify_live_account after update of status on public.aj_accounts
 for each row execute function aj_private.notify_client_decision();
create trigger aj_notify_funding after update of status on public.aj_requests
 for each row execute function aj_private.notify_client_decision();

-- Explicitly scoped to the signed-in, active user; no arbitrary recipient ID.
-- The latest 100 notices are returned, plus the count of all unread notices.
create function public.aj_my_client_updates() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_user uuid:=auth.uid();
begin
 if not aj_private.is_client() then raise exception 'Active portal account required.'; end if;
 return jsonb_build_object(
  'demoBalance',aj_private.demo_wallet_balance(v_user),
  'unreadCount',(select count(*) from public.aj_notifications where user_id=v_user and read_at is null),
  'notifications',coalesce((select jsonb_agg(to_jsonb(n) order by n.created desc,n.id desc)
      from (select id,event_type,title,message,read_at,created from public.aj_notifications
            where user_id=v_user order by created desc,id desc limit 100) n),'[]'::jsonb)
 );
end;
$$;

create function public.aj_mark_notifications_read(p_id uuid,p_all boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not aj_private.is_client() then raise exception 'Active portal account required.'; end if;
 if p_all is null or (p_all and p_id is not null) or (not p_all and p_id is null) then raise exception 'Choose a notification or mark all as read.'; end if;
 update public.aj_notifications set read_at=now()
 where user_id=auth.uid() and read_at is null and (p_all or id=p_id);
end;
$$;
revoke execute on function public.aj_my_client_updates(),public.aj_mark_notifications_read(uuid,boolean) from public,anon,authenticated;
grant execute on function public.aj_my_client_updates(),public.aj_mark_notifications_read(uuid,boolean) to authenticated;

commit;
