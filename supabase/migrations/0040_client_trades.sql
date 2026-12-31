begin;
create table if not exists aj_private.client_trades (
 account_id uuid references public.aj_accounts(id) on delete cascade,
 ticket text check(ticket ~ '^[A-Za-z0-9._-]{1,40}$'),
 symbol text not null check(symbol ~ '^[A-Z0-9._/#-]{1,30}$'),
 side text not null check(side in ('Buy','Sell')),
 volume numeric not null check(volume>0 and volume<100000000 and scale(volume)<=8),
 price numeric not null check(price>0 and price<1000000000000 and scale(price)<=10),
 sl numeric check(sl>=0 and sl<1000000000000 and scale(sl)<=10),
 tp numeric check(tp>=0 and tp<1000000000000 and scale(tp)<=10),
 pnl numeric not null check(abs(pnl)<1000000000 and scale(pnl)<=2),
 opened timestamptz not null check(isfinite(opened)),
 closed timestamptz check(isfinite(closed) and closed>=opened),
 imported timestamptz not null default now(),
 primary key(account_id,ticket)
);
alter table aj_private.client_trades enable row level security;
revoke all on aj_private.client_trades from public,anon,authenticated;

create or replace function public.aj_client_trades(target uuid, account uuid default null, items jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.aj_profiles%rowtype;
 allowed boolean:=coalesce(aj_private.admin_full(),false);
begin
 select * into actor from public.aj_profiles where id=auth.uid() and status='active' and not invite_pending;
 if not found or not coalesce(aj_private.staff_can('client_view'),false) then raise exception 'Client records access required.'; end if;
 if not exists(select from public.aj_profiles where id=target and role='client') then raise exception 'Client not found.'; end if;
 if items is not null then
  if not allowed then raise exception 'Full administrator required to import trades.'; end if;
  if jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 250 then raise exception 'Import 1 to 250 trades at a time.'; end if;
  perform 1 from public.aj_accounts where id=account and user_id=target and
   ((account_type='demo' and status='Ready') or (account_type='live' and status='Approved')) for update;
  if not found then raise exception 'Select an approved live or ready demo account belonging to this client.'; end if;
  insert into aj_private.client_trades as t(account_id,ticket,symbol,side,volume,price,sl,tp,pnl,opened,closed)
  select account,x.ticket,x.symbol,x.side,x.volume,x.price,x.sl,x.tp,x.pnl,x.opened,x.closed
   from jsonb_to_recordset(items) x(ticket text,symbol text,side text,volume numeric,price numeric,sl numeric,tp numeric,pnl numeric,opened timestamptz,closed timestamptz)
  on conflict(account_id,ticket) do update set symbol=excluded.symbol,side=excluded.side,volume=excluded.volume,
   price=excluded.price,sl=excluded.sl,tp=excluded.tp,pnl=excluded.pnl,opened=excluded.opened,closed=excluded.closed,imported=now()
   where t.closed is null or excluded.closed is not null;
  if exists(select from aj_private.client_trades where account_id=account and imported=now() and (opened>now() or closed>now())) then raise exception 'Trade times cannot be in the future.'; end if;
  insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
   values(actor.id,actor.name,actor.role,'back_office','client-trades','Trading account',account,'Trade report imported, rows submitted: '||jsonb_array_length(items));
 end if;
 return jsonb_build_object('can_import',allowed,'rows',coalesce((
  select jsonb_agg(to_jsonb(t)||jsonb_build_object('price',t.price::text,'sl',t.sl::text,'tp',t.tp::text,'volume',t.volume::text)
   order by coalesce(t.closed,t.opened) desc,t.ticket,t.account_id)
  from aj_private.client_trades t join public.aj_accounts a on a.id=t.account_id where a.user_id=target
 ),'[]'::jsonb));
end $$;
revoke all on function public.aj_client_trades(uuid,uuid,jsonb) from public,anon;
grant execute on function public.aj_client_trades(uuid,uuid,jsonb) to authenticated;
commit;
