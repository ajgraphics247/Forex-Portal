begin;
alter table public.aj_profiles drop constraint if exists aj_profiles_status_check;
alter table public.aj_profiles add constraint aj_profiles_status_check check
 (status in ('active','suspended') or (role='client' and status in ('inactive','blocked')));

create table if not exists aj_private.client_bios (
 user_id uuid primary key references public.aj_profiles(id) on delete cascade,
 dob date, gender text check(length(gender)<=50),
 nationality text check(length(nationality)<=80), occupation text check(length(occupation)<=120),
 experience text check(experience in ('Beginner','Intermediate','Professional')),
 risk text check(risk in ('Low','Medium','High')),
 manager uuid references public.aj_profiles(id) on delete set null,
 version uuid not null default gen_random_uuid()
);
alter table aj_private.client_bios enable row level security;
revoke all on aj_private.client_bios from public,anon,authenticated;

create or replace function public.aj_client_bio(target uuid, changes jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.aj_profiles%rowtype; c public.aj_profiles%rowtype;
 b aj_private.client_bios%rowtype; manager_id uuid; new_status text;
 can_status boolean:=aj_private.admin_can('user_management');
begin
 select * into actor from public.aj_profiles where id=auth.uid() and status='active' and not invite_pending;
 if not found or not coalesce(aj_private.staff_can('client_view'),false) then raise exception 'Client records permission required.'; end if;
 if changes is not null then
  select * into c from public.aj_profiles where id=target and role='client' for update;
 else
  select * into c from public.aj_profiles where id=target and role='client';
 end if;
 if c.id is null then raise exception 'Client not found.'; end if;
 select * into b from aj_private.client_bios where user_id=target;
 if changes is not null then
  if jsonb_typeof(changes)<>'object' or b.version is distinct from (changes->>'version')::uuid
   or c.status is distinct from changes->>'previous' then raise exception 'Client record changed. Reopen the tab.'; end if;
  new_status:=coalesce(changes->>'status',c.status);
  if new_status<>c.status then
   if not coalesce(can_status,false) then raise exception 'User Management permission required.'; end if;
   if new_status not in ('active','inactive','suspended','blocked') then raise exception 'Invalid status.'; end if;
   update public.aj_profiles set status=new_status where id=target;
  end if;
  if changes ? 'manager' then
   manager_id:=nullif(changes->>'manager','')::uuid;
   if manager_id is not null then
    perform 1 from public.aj_profiles where id=manager_id and role in ('admin','back_office') and status='active' and not invite_pending for share;
    if not found then raise exception 'Choose an active staff member.'; end if;
   end if;
   b.manager:=manager_id;
  end if;
  if changes ? 'dob' then b.dob:=nullif(changes->>'dob','')::date; end if;
  if b.dob is not null and (not isfinite(b.dob) or b.dob>current_date or b.dob<date '1900-01-01') then raise exception 'Check the date of birth.'; end if;
  if changes ? 'gender' then b.gender:=nullif(btrim(changes->>'gender'),''); end if;
  if changes ? 'nationality' then b.nationality:=nullif(btrim(changes->>'nationality'),''); end if;
  if changes ? 'occupation' then b.occupation:=nullif(btrim(changes->>'occupation'),''); end if;
  if changes ? 'experience' then b.experience:=nullif(changes->>'experience',''); end if;
  if changes ? 'risk' then b.risk:=nullif(changes->>'risk',''); end if;
  insert into aj_private.client_bios(user_id,dob,gender,nationality,occupation,experience,risk,manager)
   values(target,b.dob,b.gender,b.nationality,b.occupation,b.experience,b.risk,b.manager)
   on conflict(user_id) do update set dob=excluded.dob,gender=excluded.gender,nationality=excluded.nationality,
    occupation=excluded.occupation,experience=excluded.experience,risk=excluded.risk,manager=excluded.manager,version=excluded.version
   returning * into b;
  insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
   values(actor.id,actor.name,actor.role,'back_office','client-bio','Client',target,
    case when c.status<>new_status then 'Status changed from '||c.status||' to '||new_status
    when changes ? 'manager' then 'Manager assignment updated' else 'Personal information updated' end);
  c.status:=new_status;
 end if;
 return (to_jsonb(b)-'user_id')||jsonb_build_object('status',c.status,'can_status',can_status,
  'last_login',(select last_sign_in_at from auth.users where id=target),
  'manager_name',(select name from public.aj_profiles where id=b.manager and role in ('admin','back_office') and status='active' and not invite_pending),
  'staff',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'email',email) order by name,id)
   from public.aj_profiles where role in ('admin','back_office') and status='active' and not invite_pending),'[]'::jsonb));
end $$;
revoke all on function public.aj_client_bio(uuid,jsonb) from public,anon;
grant execute on function public.aj_client_bio(uuid,jsonb) to authenticated;
commit;
