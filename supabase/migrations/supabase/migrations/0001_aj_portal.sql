-- AJ Portal: apply once in a new Supabase project via SQL Editor.
-- Everything is created transactionally; no existing data is deleted.
begin;
create schema if not exists aj_private;
revoke all on schema aj_private from public, anon, authenticated;
grant usage on schema aj_private to authenticated;

create table public.aj_profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 email text not null,
 name text not null check (char_length(name) between 2 and 80),
 country text not null check (char_length(country) between 1 and 80),
 role text not null default 'client' check (role in ('client','admin')),
 status text not null default 'active' check (status in ('active','suspended')),
 created timestamptz not null default now()
);
create unique index aj_only_one_admin on public.aj_profiles(role) where role='admin';

create table public.aj_accounts (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.aj_profiles(id) on delete cascade,
 label text not null check (char_length(label) between 1 and 60),
 currency text not null default 'USD' check (currency='USD'),
 balance integer not null default 1000000 check (balance=1000000),
 created timestamptz not null default now()
);
create index aj_accounts_user on public.aj_accounts(user_id);

create table public.aj_requests (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.aj_profiles(id) on delete cascade,
 kind text not null check (kind in ('Deposit','Withdrawal')),
 amount integer not null check (amount between 100 and 10000000),
 status text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
 created timestamptz not null default now()
);
create index aj_requests_user on public.aj_requests(user_id);

create table public.aj_tickets (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.aj_profiles(id) on delete cascade,
 subject text not null check (char_length(subject) between 1 and 100),
 message text not null check (char_length(message) between 1 and 2000),
 reply text not null default '' check (char_length(reply)<=2000),
 status text not null default 'Open' check (status in ('Open','Resolved')),
 created timestamptz not null default now()
);
create index aj_tickets_user on public.aj_tickets(user_id);

create table public.aj_signals (
 id uuid primary key default gen_random_uuid(),
 symbol text not null check (char_length(symbol) between 1 and 30),
 direction text not null check (direction in ('Buy','Sell','Watch')),
 note text not null check (char_length(note) between 1 and 500),
 created timestamptz not null default now()
);

-- Create profiles from trusted Auth identity. Never copy role or status from metadata.
create function aj_private.new_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
 v_name text;
 v_country text;
begin
 v_name := pg_catalog.left(pg_catalog.btrim(coalesce(new.raw_user_meta_data->>'name','')),80);
 if pg_catalog.char_length(v_name)<2 then
  v_name:=pg_catalog.left(pg_catalog.split_part(coalesce(new.email,''),'@',1),80);
 end if;
 if pg_catalog.char_length(v_name)<2 then v_name:='User'; end if;
 v_country:=pg_catalog.left(pg_catalog.btrim(coalesce(new.raw_user_meta_data->>'country','')),80);
 if v_country='' then v_country:='Not specified'; end if;
 insert into public.aj_profiles(id,email,name,country)
 values(new.id,coalesce(new.email,''),v_name,v_country) on conflict(id) do nothing;
 return new;
end;
$$;
revoke execute on function aj_private.new_profile() from public, anon, authenticated;
create trigger aj_on_auth_user_created after insert on auth.users
 for each row execute function aj_private.new_profile();
create function aj_private.sync_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 update public.aj_profiles set email=coalesce(new.email,'') where id=new.id;
 return new;
end;
$$;
revoke execute on function aj_private.sync_email() from public, anon, authenticated;
create trigger aj_on_auth_email_changed after update of email on auth.users
 for each row when (old.email is distinct from new.email) execute function aj_private.sync_email();

-- Backfill Auth users present before installation, never giving them admin rights.
insert into public.aj_profiles(id,email,name,country)
select id,coalesce(email,''),
 case when char_length(btrim(coalesce(raw_user_meta_data->>'name','')))>=2
 then left(btrim(raw_user_meta_data->>'name'),80)
 when char_length(split_part(coalesce(email,''),'@',1))>=2 then left(split_part(email,'@',1),80)
 else 'User' end,
 coalesce(nullif(left(btrim(coalesce(raw_user_meta_data->>'country','')),80),''),'Not specified')
from auth.users on conflict(id) do nothing;

-- Definer helpers live outside the exposed public schema and avoid recursive RLS.
create function aj_private.is_active()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_profiles where id=(select auth.uid()) and status='active')
$$;
create function aj_private.is_admin()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.aj_profiles where id=(select auth.uid()) and status='active' and role='admin')
$$;
revoke execute on function aj_private.is_active(), aj_private.is_admin() from public, anon, authenticated;
grant execute on function aj_private.is_active(), aj_private.is_admin() to authenticated;

alter table public.aj_profiles enable row level security;
alter table public.aj_accounts enable row level security;
alter table public.aj_requests enable row level security;
alter table public.aj_tickets enable row level security;
alter table public.aj_signals enable row level security;
revoke all on public.aj_profiles, public.aj_accounts, public.aj_requests, public.aj_tickets, public.aj_signals from public, anon, authenticated;
grant select on public.aj_profiles, public.aj_accounts, public.aj_requests, public.aj_tickets, public.aj_signals to authenticated;
create policy aj_profiles_read on public.aj_profiles for select to authenticated
 using (id=(select auth.uid()) or (select aj_private.is_admin()));
create policy aj_accounts_read on public.aj_accounts for select to authenticated
 using ((select aj_private.is_active()) and (user_id=(select auth.uid()) or (select aj_private.is_admin())));
create policy aj_requests_read on public.aj_requests for select to authenticated
 using ((select aj_private.is_active()) and (user_id=(select auth.uid()) or (select aj_private.is_admin())));
create policy aj_tickets_read on public.aj_tickets for select to authenticated
 using ((select aj_private.is_active()) and (user_id=(select auth.uid()) or (select aj_private.is_admin())));
create policy aj_signals_read on public.aj_signals for select to authenticated
 using ((select aj_private.is_active()));

-- No direct insert/update/delete privilege for clients or admins.
-- Mutations use a tightly scoped RPC; the caller's identity and role are read from the database.
create function aj_private.portal_action(p_action text,p_payload jsonb)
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
begin
 if auth.uid() is null then raise exception 'Sign in first.'; end if;
 select * into v_user from public.aj_profiles where id=auth.uid() for update;
 if not found or v_user.status<>'active' then raise exception 'Active client account required.'; end if;
 if p_payload is null or pg_catalog.jsonb_typeof(p_payload)<>'object' then raise exception 'Invalid request.'; end if;
 if p_action='profile' then
  v_name:=pg_catalog.btrim(coalesce(p_payload->>'name',''));
  v_country:=pg_catalog.btrim(coalesce(p_payload->>'country',''));
  if pg_catalog.char_length(v_name) not between 2 and 80 or pg_catalog.char_length(v_country) not between 1 and 80 then raise exception 'Name and country are required.'; end if;
  update public.aj_profiles set name=v_name,country=v_country where id=v_user.id;
 elsif p_action='account' then
  v_label:=pg_catalog.btrim(coalesce(p_payload->>'label',''));
  if pg_catalog.char_length(v_label) not between 1 and 60 then raise exception 'Enter a valid account name.'; end if;
  if (select count(*) from public.aj_accounts where user_id=v_user.id)>=10 then raise exception 'Maximum 10 demo accounts.'; end if;
  insert into public.aj_accounts(user_id,label) values(v_user.id,v_label);
 elsif p_action='request' then
  v_kind:=coalesce(p_payload->>'kind','');
  v_amount_text:=coalesce(p_payload->>'amount','');
  if v_kind not in ('Deposit','Withdrawal') or v_amount_text !~ '^[0-9]{1,6}(\.[0-9]{1,2})?$' then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
  v_amount:=v_amount_text::numeric;
  if v_amount not between 1 and 100000 then raise exception 'Enter a valid amount from $1 to $100,000.'; end if;
  insert into public.aj_requests(user_id,kind,amount) values(v_user.id,v_kind,(v_amount*100)::integer);
 elsif p_action='ticket' then
  v_subject:=pg_catalog.btrim(coalesce(p_payload->>'subject',''));
  v_message:=pg_catalog.btrim(coalesce(p_payload->>'message',''));
  if pg_catalog.char_length(v_subject) not between 1 and 100 or pg_catalog.char_length(v_message) not between 1 and 2000 then raise exception 'Enter a subject and a message.'; end if;
  insert into public.aj_tickets(user_id,subject,message) values(v_user.id,v_subject,v_message);
 else
  if v_user.role<>'admin' then raise exception 'Administrator access required.'; end if;
  if p_action in ('user-status','request-status','reply','delete-signal') then
   if coalesce(p_payload->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Invalid record.'; end if;
   v_target:=(p_payload->>'id')::uuid;
  end if;
  if p_action='user-status' then
   v_status:=coalesce(p_payload->>'status','');
   if v_status not in ('active','suspended') or v_target=v_user.id then raise exception 'Invalid user or status.'; end if;
   update public.aj_profiles set status=v_status where id=v_target and role='client';
   if not found then raise exception 'Client not found.'; end if;
  elsif p_action='request-status' then
   v_status:=coalesce(p_payload->>'status','');
   if v_status not in ('Approved','Rejected') then raise exception 'Invalid request status.'; end if;
   -- Administrative simulation only. Never transfer funds or change account balances.
   update public.aj_requests set status=v_status where id=v_target and status='Pending';
   if not found then raise exception 'Pending request not found.'; end if;
  elsif p_action='reply' then
   v_reply:=pg_catalog.btrim(coalesce(p_payload->>'reply',''));
   if pg_catalog.char_length(v_reply) not between 1 and 2000 then raise exception 'Write a valid reply.'; end if;
   update public.aj_tickets set reply=v_reply,status='Resolved' where id=v_target;
   if not found then raise exception 'Ticket not found.'; end if;
  elsif p_action='signal' then
   v_symbol:=pg_catalog.upper(pg_catalog.btrim(coalesce(p_payload->>'symbol','')));
   v_direction:=coalesce(p_payload->>'direction','');
   v_note:=pg_catalog.btrim(coalesce(p_payload->>'note',''));
   if pg_catalog.char_length(v_symbol) not between 1 and 30 or v_direction not in ('Buy','Sell','Watch') or pg_catalog.char_length(v_note) not between 1 and 500 then raise exception 'Enter a symbol, direction and demo note.'; end if;
   insert into public.aj_signals(symbol,direction,note) values(v_symbol,v_direction,v_note);
  elsif p_action='delete-signal' then
   delete from public.aj_signals where id=v_target;
   if not found then raise exception 'Signal not found.'; end if;
  else raise exception 'Unknown action.';
  end if;
 end if;
end;
$$;
revoke execute on function aj_private.portal_action(text,jsonb) from public, anon, authenticated;
grant execute on function aj_private.portal_action(text,jsonb) to authenticated;

-- Invoker wrapper is the only exposed RPC. The privileged implementation remains private.
create function public.aj_portal_action(p_action text,p_payload jsonb)
returns void language sql security invoker set search_path='' as $$
 select aj_private.portal_action(p_action,p_payload)
$$;
revoke execute on function public.aj_portal_action(text,jsonb) from public, anon, authenticated;
grant execute on function public.aj_portal_action(text,jsonb) to authenticated;

commit;
