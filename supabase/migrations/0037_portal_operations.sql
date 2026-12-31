-- AJ Portal: routine operational settings and narrowly scoped staff corrections.
begin;
create table if not exists aj_private.portal_options (
 singleton boolean primary key default true check(singleton),
 countries text[] not null default array['Pakistan','United Arab Emirates','United Kingdom','United States','India','Saudi Arabia','Canada','Australia','South Africa','Nigeria','Malaysia','Other'],
 support_email text not null default '', support_phone text not null default '',
 announcement text not null default '', identity_help text not null default '', address_help text not null default '',
 version timestamptz not null default now()
);
insert into aj_private.portal_options(singleton) values(true) on conflict do nothing;
alter table aj_private.portal_options enable row level security;
revoke all on aj_private.portal_options from public,anon,authenticated;
create or replace function public.aj_portal_options() returns jsonb language sql stable security definer set search_path='' as $$
 select case when exists(select 1 from public.aj_profiles where id=auth.uid() and status='active' and not invite_pending)
 then (to_jsonb(o)-'singleton')||jsonb_build_object('can_edit',aj_private.staff_can('client_view'))
 else jsonb_build_object('countries',o.countries) end from aj_private.portal_options o
$$;
revoke all on function public.aj_portal_options() from public;
grant execute on function public.aj_portal_options() to anon,authenticated;

create or replace function public.aj_manage_operations(op text,p jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
 a public.aj_profiles%rowtype; c public.aj_profiles%rowtype; d public.aj_profile_details%rowtype;
 target uuid; area text:='admin'; subject text; info text; countries_list text[];
 item jsonb; n integer; idx integer:=0; existing jsonb; label_value text; k text;
begin
 select * into a from public.aj_profiles where id=auth.uid() and status='active' and not invite_pending for update;
 if not found or jsonb_typeof(p) is distinct from 'object' then raise exception 'Sign in with an active staff account.'; end if;
 if op='portal-options' then
  if not aj_private.admin_full() then raise exception 'Full administrator required.'; end if;
  if jsonb_typeof(p->'countries') is distinct from 'array' then raise exception 'Enter a country list.'; end if;
  select array_agg(btrim(value) order by ord) into countries_list from jsonb_array_elements_text(p->'countries') with ordinality t(value,ord);
  if coalesce(cardinality(countries_list),0) not between 1 and 300 or exists(select from unnest(countries_list) v where v is null or length(v) not between 1 and 80 or v ~ '[[:cntrl:]]') or
   (select count(distinct lower(v)) from unnest(countries_list) v)<>cardinality(countries_list) then raise exception 'Enter 1–300 distinct country names, up to 80 characters each.';end if;
  foreach k in array array['support_email','support_phone','announcement','identity_help','address_help'] loop
   if jsonb_typeof(p->k) is distinct from 'string' or length(p->>k)>(case k when 'support_email' then 254 when 'support_phone' then 40 else 500 end) then raise exception 'Check the contact and message fields.'; end if;
  end loop;
  if (p->>'support_email'<>'' and p->>'support_email' !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') or p->>'support_phone' !~ '^[0-9+(). -]*$' then raise exception 'Check support contact details.';end if;
  update aj_private.portal_options set countries=countries_list,support_email=btrim(p->>'support_email'),support_phone=btrim(p->>'support_phone'),
   announcement=btrim(p->>'announcement'),identity_help=btrim(p->>'identity_help'),address_help=btrim(p->>'address_help'),version=clock_timestamp()
   where version=(p->>'version')::timestamptz;
  if not found then raise exception 'Portal settings changed. Refresh first.';end if;
  subject:='Portal settings'; info:='Updated client information and country choices';
 elsif op='method-layout' then
  if not aj_private.admin_can('payments') then raise exception 'Payment access required.';end if;
  lock table public.aj_payment_methods in share row exclusive mode;
  select count(*),jsonb_agg(jsonb_build_object('code',code,'label',label) order by position) into n,existing from public.aj_payment_methods;
  if existing is distinct from p->'previous' then raise exception 'Payment names or order changed. Refresh first.';end if;
  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items')<>n or
   (select count(distinct x->>'code') from jsonb_array_elements(p->'items') x)<>n or
   (select count(distinct lower(btrim(x->>'label'))) from jsonb_array_elements(p->'items') x)<>n then raise exception 'Use a unique name for every method.'; end if;
  update public.aj_payment_methods set position=-position,label='__aj_'||gen_random_uuid()::text;
  for item in select value from jsonb_array_elements(p->'items') loop
   idx:=idx+1; label_value:=btrim(item->>'label');
   if length(label_value) not between 2 and 40 or label_value ~ '[[:cntrl:]]' then raise exception 'Use 2–40 characters per payment name.';end if;
   update public.aj_payment_methods set label=label_value,position=idx where code=item->>'code';
   if not found then raise exception 'Unknown payment method.';end if;
  end loop;
  subject:='Payment methods'; info:='Updated names and display order';
 elsif op in ('client-correction','account-rename') then
  if not aj_private.staff_can('client_view') then raise exception 'Record editing permission required.';end if;
  area:='back_office';target:=(p->>'id')::uuid;
  select * into c from public.aj_profiles where id=target and role='client' and not invite_pending for update;
  if not found then raise exception 'Select a client who has completed account setup.';end if;
  if op='account-rename' then
   label_value:=btrim(coalesce(p->>'label',''));
   if length(label_value) not between 1 and 60 or label_value ~ '[[:cntrl:]]' then raise exception 'Enter a valid account label.';end if;
   target:=(p->>'account')::uuid;
   update public.aj_accounts set label=label_value where user_id=c.id and id=target and label=p->>'previous';
   if not found then raise exception 'Account changed. Refresh first.';end if;
   subject:='Trading account';info:='Changed display label';
  else
   select * into d from public.aj_profile_details where user_id=c.id for update;
   if not found or d.updated_at is distinct from (p->>'version')::timestamptz or c.name is distinct from p->>'previousName' or c.country is distinct from p->>'previousCountry' then raise exception 'Client record changed. Refresh first.';end if;
   foreach k in array array['name','country','phone','city','state_region','address_line','postal_code'] loop
    if jsonb_typeof(p->k) is distinct from 'string' or length(p->>k)>(case k when 'phone' then 40 when 'postal_code' then 20 when 'address_line' then 160 else 80 end) then raise exception 'Check the client details.';end if;
   end loop;
   if length(btrim(p->>'name'))<2 or btrim(p->>'country')='' or p->>'phone' !~ '^[0-9+(). -]*$' then raise exception 'Check name, country and phone.'; end if;
   if (c.name<>btrim(p->>'name') or c.country<>btrim(p->>'country')) and exists(select from public.aj_kyc_documents where user_id=c.id and status in ('Approved','Pending')) then raise exception 'Name and country are locked while KYC is pending or approved.';end if;
   update public.aj_profiles set name=btrim(p->>'name'),country=btrim(p->>'country') where id=c.id and (name<>btrim(p->>'name') or country<>btrim(p->>'country'));
   update public.aj_profile_details set phone=btrim(p->>'phone'),city=btrim(p->>'city'),state_region=btrim(p->>'state_region'),postal_code=btrim(p->>'postal_code'),address_line=btrim(p->>'address_line'),updated_at=clock_timestamp() where user_id=c.id;
   subject:='Client';info:='Corrected profile details';
  end if;
 elsif op='signal-edit' then
  if not aj_private.staff_can('signals_manage') then raise exception 'Signal access required.';end if;
  area:='back_office';target:=(p->>'id')::uuid;
  if length(btrim(coalesce(p->>'symbol',''))) not between 1 and 30 or length(btrim(coalesce(p->>'note',''))) not between 1 and 500 or coalesce(p->>'direction','') not in ('Buy','Sell','Watch') then raise exception 'Check instrument, direction and note.';end if;
  update public.aj_signals set symbol=btrim(p->>'symbol'),direction=p->>'direction',note=btrim(p->>'note') where id=target and symbol=p->'previous'->>'symbol' and direction=p->'previous'->>'direction' and note=p->'previous'->>'note';
  if not found then raise exception 'Signal changed. Refresh first.';end if;
  subject:='Demo signal';info:='Edited signal';
 else raise exception 'Unsupported operation.';end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(a.id,a.name,a.role,area,op,subject,target,info);
end $$;
revoke all on function public.aj_manage_operations(text,jsonb) from public,anon;
grant execute on function public.aj_manage_operations(text,jsonb) to authenticated;
commit;
