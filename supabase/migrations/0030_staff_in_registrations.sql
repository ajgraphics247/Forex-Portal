-- Apply after 0029. Lets Back Office staff who handle clients or registrations list staff accounts too.
begin;
create policy aj_profiles_read_staff on public.aj_profiles for select to authenticated
 using (role in ('back_office','admin')
  and (select public.aj_my_permissions()) && array['client_view','registration_review']::text[]);
commit;
