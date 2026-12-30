begin;
drop policy if exists banner_admin on public.aj_promotional_banners;
create policy banner_staff on public.aj_promotional_banners for all to authenticated using (aj_private.staff_can('ib_review')) with check (aj_private.staff_can('ib_review'));
commit;
