-- Run after 0035. Only the portal server handles encrypted credentials.
begin;
alter table public.aj_market_sources add column if not exists sealed text;
create or replace function public.aj_read_market_settings() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_object_agg(kind,jsonb_build_object('enabled',enabled,'sealed',sealed,'version',updated_at))
 from public.aj_market_sources
$$;
create or replace function public.aj_store_market_settings(p_actor uuid,p_kind text,p_version timestamptz,p_action text,p_sealed text)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=p_actor and role='admin' and status='active' and not invite_pending for update;
 if not found or exists(select 1 from public.aj_admin_limits where user_id=p_actor and not ('platform'=any(sections))) then
  raise exception 'Platform administrator required';
 end if;
 if p_action is null or p_action not in ('save','enable','disable','remove') or
    (p_action in ('save','enable') and coalesce(length(p_sealed),0) not between 40 and 24000) then
  raise exception 'Invalid market settings';
 end if;
 update public.aj_market_sources
 set enabled=case when p_action='save' then enabled else p_action='enable' end,
     sealed=case when p_action='disable' then sealed when p_action='remove' then null else p_sealed end,
     updated_at=clock_timestamp()
 where kind=p_kind and updated_at=p_version;
 if not found then raise exception 'Reload settings before saving'; end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,actor.role,'admin','market-source',p_kind,p_action);
end $$;
revoke all on function public.aj_read_market_settings(),public.aj_store_market_settings(uuid,text,timestamptz,text,text) from public,anon,authenticated;
grant execute on function public.aj_read_market_settings(),public.aj_store_market_settings(uuid,text,timestamptz,text,text) to service_role;
-- Retire the previous direct switch. Activation now requires a successful server test.
revoke execute on function public.aj_set_market_source(text,boolean) from public,anon,authenticated;
commit;
