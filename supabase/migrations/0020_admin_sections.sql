-- AJ Portal 10.12. Apply once after 0019, before deploying the new code.
-- Selectable Admin access. An admin with no row in aj_admin_limits keeps full access.
begin;
create table public.aj_admin_limits(
 user_id uuid primary key references public.aj_profiles(id) on delete cascade,
 sections text[] not null check(cardinality(sections)>0 and sections <@ array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log']::text[]),
 permissions text[] not null check(permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage']::text[])
);
alter table public.aj_admin_limits enable row level security;
revoke all on public.aj_admin_limits from public,anon,authenticated;
grant select on public.aj_admin_limits to authenticated;

create function aj_private.admin_full() returns boolean language sql stable security definer set search_path='' as $$
 select aj_private.is_admin() and not exists(select 1 from public.aj_admin_limits where user_id=auth.uid())
$$;
create function aj_private.admin_can(p_section text) returns boolean language sql stable security definer set search_path='' as $$
 select aj_private.is_admin() and not exists(select 1 from public.aj_admin_limits where user_id=auth.uid() and not (p_section=any(sections)))
$$;
revoke execute on function aj_private.admin_full(),aj_private.admin_can(text) from public,anon,authenticated;
grant execute on function aj_private.admin_full(),aj_private.admin_can(text) to authenticated;

-- Back Office controls of a limited admin are the ones selected for them.
create or replace function aj_private.staff_can(p_permission text) returns boolean language sql stable security definer set search_path='' as $$
 select (aj_private.is_admin() and not exists(select 1 from public.aj_admin_limits where user_id=auth.uid() and not (p_permission=any(permissions))))
 or exists(select 1 from public.aj_staff_permissions a join public.aj_profiles p on p.id=a.user_id where p.id=auth.uid() and p.role='back_office' and p.status='active' and p_permission=any(a.permissions))
$$;
create or replace function public.aj_my_permissions() returns text[] language sql stable security definer set search_path='' as $$
 select case when aj_private.is_admin() then coalesce((select permissions from public.aj_admin_limits where user_id=auth.uid()),array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage']::text[])
 else coalesce((select a.permissions from public.aj_staff_permissions a join public.aj_profiles p on p.id=a.user_id where p.id=auth.uid() and p.role='back_office' and p.status='active'),array[]::text[]) end
$$;
create function public.aj_my_admin_sections() returns jsonb language sql stable security definer set search_path='' as $$
 select case when not aj_private.is_admin() then jsonb_build_object('full',false,'sections','[]'::jsonb)
 else jsonb_build_object('full',aj_private.admin_full(),'sections',to_jsonb(coalesce((select sections from public.aj_admin_limits where user_id=auth.uid()),array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log']::text[]))) end
$$;
revoke execute on function public.aj_my_admin_sections() from public,anon,authenticated;
grant execute on function public.aj_my_admin_sections() to authenticated;

create policy aj_admin_limits_read on public.aj_admin_limits for select to authenticated
 using (user_id=auth.uid() or (select aj_private.admin_can('staff_access')));

-- Reading: restrictive policies narrow the existing admin policies.
create policy aj_audit_section on public.aj_audit_log as restrictive for select to authenticated using (not aj_private.is_admin() or aj_private.admin_can('audit_log'));
create policy aj_outbox_section on public.aj_email_outbox as restrictive for select to authenticated using (not aj_private.is_admin() or aj_private.admin_can('email_outbox'));
create policy aj_templates_section on public.aj_email_templates as restrictive for select to authenticated using (not aj_private.is_admin() or aj_private.admin_can('email_templates'));
create policy aj_categories_section on public.aj_template_categories as restrictive for select to authenticated using (not aj_private.is_admin() or aj_private.admin_can('email_templates'));

-- Writing: triggers also cover the security definer functions.
create function aj_private.guard_admin_section() returns trigger language plpgsql security definer set search_path='' as $$
declare v_section text:=tg_argv[0];
begin
 if v_section='integration' then
  v_section:=case new.category when 'mail' then 'mail_server' else new.category end;
 end if;
 if aj_private.is_admin() and not aj_private.admin_can(v_section) then raise exception 'Your Admin access does not include this section.'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end;
$$;
create trigger aj_guard_templates before insert or update or delete on public.aj_email_templates for each row execute function aj_private.guard_admin_section('email_templates');
create trigger aj_guard_categories before insert or update or delete on public.aj_template_categories for each row execute function aj_private.guard_admin_section('email_templates');
create trigger aj_guard_methods before insert or update or delete on public.aj_payment_methods for each row execute function aj_private.guard_admin_section('payments');
create trigger aj_guard_integrations before insert or update on public.aj_integrations for each row execute function aj_private.guard_admin_section('integration');
create trigger aj_guard_staff before insert or update or delete on public.aj_staff_permissions for each row execute function aj_private.guard_admin_section('staff_access');
create trigger aj_guard_retry before update of status on public.aj_email_outbox for each row
 when (new.status='Queued' and old.status in ('Held','Failed','Needs review')) execute function aj_private.guard_admin_section('email_outbox');

create function aj_private.guard_admin_profile() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if aj_private.is_admin() and not aj_private.admin_full() then
  if old.role='admin' or new.role='admin' then raise exception 'Only a full admin can change Admin access.'; end if;
  if new.role is distinct from old.role and not aj_private.admin_can('staff_access') then raise exception 'Your Admin access does not include staff access.'; end if;
  if new.status is distinct from old.status and not aj_private.admin_can(case when old.role='client' then 'user_management' else 'staff_access' end) then raise exception 'Your Admin access does not include this account.'; end if;
 end if;
 if old.role='admin' and new.role<>'admin' then delete from public.aj_admin_limits where user_id=new.id; end if;
 return new;
end;
$$;
create trigger aj_guard_profile before update of role,status on public.aj_profiles for each row execute function aj_private.guard_admin_profile();
revoke execute on function aj_private.guard_admin_section(),aj_private.guard_admin_profile() from public,anon,authenticated;

create function public.aj_set_admin_access(p_target uuid,p_sections text[],p_permissions text[]) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; target public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=auth.uid() for update;
 if not found or actor.status<>'active' or actor.invite_pending or not aj_private.admin_full() then raise exception 'Only a full admin can change Admin access.'; end if;
 if p_target is null or p_target=actor.id then raise exception 'You cannot change your own access.'; end if;
 if coalesce(cardinality(p_sections),0)=0 or p_permissions is null or not (p_sections <@ array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log']::text[]) or not (p_permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage']::text[]) then raise exception 'Select valid Admin and Back Office controls.'; end if;
 select * into target from public.aj_profiles where id=p_target for update;
 if not found or target.status<>'active' or target.invite_pending or not exists(select 1 from auth.users where id=p_target and email_confirmed_at is not null) then raise exception 'Staff must have an active, email-verified account.'; end if;
 delete from public.aj_staff_permissions where user_id=p_target;
 update public.aj_profiles set role='admin' where id=p_target;
 if p_sections @> array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log']::text[] and p_permissions @> array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage']::text[] then
  delete from public.aj_admin_limits where user_id=p_target;
 else
  insert into public.aj_admin_limits(user_id,sections,permissions) values(p_target,p_sections,p_permissions)
   on conflict(user_id) do update set sections=excluded.sections,permissions=excluded.permissions;
 end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(actor.id,actor.name,actor.role,'admin','user-role','profile',p_target,'admin');
end;
$$;
revoke execute on function public.aj_set_admin_access(uuid,text[],text[]) from public,anon,authenticated;
grant execute on function public.aj_set_admin_access(uuid,text[],text[]) to authenticated;
commit;
