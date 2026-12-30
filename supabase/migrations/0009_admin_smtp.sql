-- Run once after 0008. The portal server seals SMTP settings before storage.
begin;
create table aj_private.smtp_settings (
 singleton boolean primary key default true check(singleton),
 sealed text not null check(length(sealed) between 40 and 24000),
 updated timestamptz not null default now()
);
alter table aj_private.smtp_settings enable row level security;
revoke all on aj_private.smtp_settings from public,anon,authenticated,service_role;

create function public.aj_read_smtp() returns jsonb language sql security definer set search_path='' as $$
 select jsonb_build_object('sealed',sealed,'updated',updated) from aj_private.smtp_settings where singleton;
$$;
create function public.aj_store_smtp(p_actor uuid,p_sealed text,p_version timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=p_actor and role='admin' and status='active' and not invite_pending for update;
 if not found then raise exception 'Administrator access required.'; end if;
 if (select updated from aj_private.smtp_settings where singleton) is distinct from p_version then
  raise exception 'Settings changed. Reload the panel and try again.';
 end if;
 insert into aj_private.smtp_settings(singleton,sealed) values(true,p_sealed)
 on conflict(singleton) do update set sealed=excluded.sealed,updated=clock_timestamp();
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,actor.role,'admin','smtp-save','mail server','Updated SMTP configuration');
end;
$$;
revoke all on function public.aj_read_smtp(),public.aj_store_smtp(uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.aj_read_smtp(),public.aj_store_smtp(uuid,text,timestamptz) to service_role;
commit;
