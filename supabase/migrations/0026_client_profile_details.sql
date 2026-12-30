-- AJ Portal 10.19. Apply after 0025. Existing accounts and verification state are preserved.
begin;

-- Keep optional contact details separate from the general staff registration/approval directory.
create table public.aj_profile_details (
 user_id uuid primary key references public.aj_profiles(id) on delete cascade,
 phone text not null default '' check(char_length(phone)<=40),
 city text not null default '' check(char_length(city)<=80),
 state_region text not null default '' check(char_length(state_region)<=80),
 postal_code text not null default '' check(char_length(postal_code)<=20),
 address_line text not null default '' check(char_length(address_line)<=160),
 referral_code text not null unique default ('AJ-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,16))) check(referral_code ~ '^AJ-[A-F0-9]{16}$'),
 referred_by_code text references public.aj_profile_details(referral_code) on delete set null,
 updated_at timestamptz not null default now(),
 check(referred_by_code is null or referred_by_code<>referral_code)
);
alter table public.aj_profile_details enable row level security;
revoke all on public.aj_profile_details from public,anon,authenticated;
grant select on public.aj_profile_details to authenticated;
create policy aj_profile_details_read on public.aj_profile_details for select to authenticated
 using ((user_id=auth.uid() and (select aj_private.is_client())) or
  ((select aj_private.staff_can('client_view')) and exists(select 1 from public.aj_profiles p where p.id=user_id and p.role='client')));
insert into public.aj_profile_details(user_id) select id from public.aj_profiles;
create function aj_private.create_profile_details() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.aj_profile_details(user_id) values(new.id) on conflict(user_id) do nothing;
 return new;
end;
$$;
revoke execute on function aj_private.create_profile_details() from public,anon,authenticated;
create trigger aj_create_profile_details after insert on public.aj_profiles
 for each row execute function aj_private.create_profile_details();

create function aj_private.update_profile_details(p_payload jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
 v_user uuid:=auth.uid(); v_details public.aj_profile_details%rowtype; v_code text; v_field text;
 v_max integer;
begin
 -- Reuse the existing own-profile lock, active-account check, name/country rules and email trigger.
 perform aj_private.portal_action('profile',p_payload);
 select * into v_details from public.aj_profile_details where user_id=v_user for update;
 if not found then raise exception 'Profile details are unavailable. Contact support.'; end if;
 foreach v_field in array array['phone','city','state_region','postal_code','address_line','referred_by_code'] loop
  if p_payload ? v_field then
   v_max:=case v_field when 'phone' then 40 when 'postal_code' then 20 when 'address_line' then 160 when 'referred_by_code' then 32 else 80 end;
   if jsonb_typeof(p_payload->v_field) is distinct from 'string' or char_length(btrim(p_payload->>v_field))>v_max then
    raise exception 'Invalid or excessively long profile field: %.',v_field;
   end if;
  end if;
 end loop;
 if p_payload ? 'phone' and btrim(p_payload->>'phone')<>'' and btrim(p_payload->>'phone') !~ '^[0-9+(). -]+$' then
  raise exception 'Use a valid phone number format.';
 end if;
 v_code:=upper(btrim(coalesce(p_payload->>'referred_by_code','')));
 if v_code<>'' then
  if v_details.referred_by_code is not null and v_code<>v_details.referred_by_code then
   raise exception 'A recorded referral cannot be changed.';
  end if;
  if v_details.referred_by_code is null then
   if v_code=v_details.referral_code or not exists(
    select 1 from public.aj_profile_details d join public.aj_profiles p on p.id=d.user_id
     where d.referral_code=v_code and p.status='active' and not p.invite_pending and d.user_id<>v_user
   ) then raise exception 'Enter a valid referral code from another active portal account.'; end if;
   v_details.referred_by_code:=v_code;
  end if;
 end if;
 update public.aj_profile_details set
  phone=case when p_payload ? 'phone' then btrim(p_payload->>'phone') else v_details.phone end,
  city=case when p_payload ? 'city' then btrim(p_payload->>'city') else v_details.city end,
  state_region=case when p_payload ? 'state_region' then btrim(p_payload->>'state_region') else v_details.state_region end,
  postal_code=case when p_payload ? 'postal_code' then btrim(p_payload->>'postal_code') else v_details.postal_code end,
  address_line=case when p_payload ? 'address_line' then btrim(p_payload->>'address_line') else v_details.address_line end,
  referred_by_code=v_details.referred_by_code,updated_at=now()
 where user_id=v_user;
end;
$$;
revoke execute on function aj_private.update_profile_details(jsonb) from public,anon,authenticated;
grant execute on function aj_private.update_profile_details(jsonb) to authenticated;

-- Retain account-linked funding behavior from 0023 and all prior action authorization.
create or replace function public.aj_portal_action(p_action text,p_payload jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if p_action='profile' then perform aj_private.update_profile_details(p_payload);
 elsif p_action='request' then perform aj_private.submit_account_funding(p_payload);
 else perform aj_private.portal_action(p_action,p_payload);
 end if;
end;
$$;
commit;
