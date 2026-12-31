-- Run after 0037. The singleton stores only the current optimized images.
begin;
create table if not exists aj_private.portal_branding(
 singleton boolean primary key default true check(singleton),
 company text not null default 'AJ Portal' check(length(company) between 1 and 80 and company !~ '[[:cntrl:]]'),
 color text not null default '#195ee8' check(color ~ '^#[0-9A-Fa-f]{6}$'),
 logo text check(length(logo) between 40 and 400000 and logo ~ '^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$'),
 icon text check(length(icon) between 40 and 40000 and icon ~ '^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$'),
 version uuid not null default gen_random_uuid()
);
alter table aj_private.portal_branding enable row level security;
revoke all on aj_private.portal_branding from public,anon,authenticated;
insert into aj_private.portal_branding(singleton) values(true) on conflict do nothing;
create or replace function public.aj_brand() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('company',company,'color',color,'logo',logo is not null,'icon',icon is not null,'version',version)
 from aj_private.portal_branding where singleton
$$;
create or replace function public.aj_brand_image(p_kind text,p_version uuid) returns text language sql stable security definer set search_path='' as $$
 select case p_kind when 'logo' then logo when 'icon' then icon end from aj_private.portal_branding where version=p_version
$$;
create or replace function public.aj_brand_save(p_version uuid,p_company text,p_color text,p_logo text,p_icon text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=auth.uid() and status='active' and role='admin' and not invite_pending for update;
 if not found or not aj_private.admin_full() then raise exception 'Full administrator required.';end if;
 update aj_private.portal_branding set company=btrim(p_company),color=lower(p_color),
 logo=case when p_logo is null then logo else nullif(p_logo,'') end,
 icon=case when p_icon is null then icon else nullif(p_icon,'') end,
 version=gen_random_uuid() where version=p_version;
 if not found then raise exception 'Branding changed. Reload before saving.';end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,actor.role,'admin','brand-save','Portal settings','Updated portal branding');
 return public.aj_brand();
end $$;
revoke all on function public.aj_brand(),public.aj_brand_image(text,uuid),public.aj_brand_save(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.aj_brand(),public.aj_brand_image(text,uuid) to anon,authenticated;
grant execute on function public.aj_brand_save(uuid,text,text,text,text) to authenticated;
commit;
