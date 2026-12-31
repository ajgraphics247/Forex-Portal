-- Apply after 0034. Only source choices are stored here. Credentials stay on the server.
begin;
create table if not exists public.aj_market_sources (
 kind text primary key check(kind in ('quotes','calendar')),
 enabled boolean not null default false,
 updated_at timestamptz not null default now()
);
alter table public.aj_market_sources enable row level security;
revoke all on public.aj_market_sources from public,anon,authenticated;
insert into public.aj_market_sources(kind) values('quotes'),('calendar') on conflict do nothing;
create or replace function public.aj_market_access() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('manage',aj_private.admin_can('platform'),
 'quotes',(select enabled from public.aj_market_sources where kind='quotes'),
 'calendar',(select enabled from public.aj_market_sources where kind='calendar'))
 from public.aj_profiles where id=auth.uid() and status='active' and not invite_pending
$$;
create or replace function public.aj_set_market_source(p_kind text,p_enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=auth.uid() for update;
 if not found or actor.status<>'active' or actor.invite_pending or actor.role<>'admin' or not aj_private.admin_can('platform') then raise exception 'Platform administrator required'; end if;
 update public.aj_market_sources set enabled=p_enabled,updated_at=now() where kind=p_kind;
 if not found then raise exception 'Invalid source'; end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,actor.role,'admin','market-source',p_kind,case when p_enabled then 'External API' else 'Free data' end);
end $$;
revoke all on function public.aj_market_access(),public.aj_set_market_source(text,boolean) from public,anon;
grant execute on function public.aj_market_access(),public.aj_set_market_source(text,boolean) to authenticated;
commit;
