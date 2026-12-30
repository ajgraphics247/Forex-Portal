begin;
create table public.aj_promotional_banners (
 id uuid primary key default gen_random_uuid(),
 title text not null check(char_length(title) between 1 and 120),
 image_url text not null check(char_length(image_url)<=2000 and image_url ~ '^https://[^[:space:]]+$'),
 active boolean not null default true,
 created timestamptz not null default now()
);
alter table public.aj_promotional_banners enable row level security;
revoke all on public.aj_promotional_banners from public,anon,authenticated;
grant select,insert,update,delete on public.aj_promotional_banners to authenticated;
create policy banner_admin on public.aj_promotional_banners for all to authenticated using (aj_private.admin_can('referrals')) with check (aj_private.admin_can('referrals'));
create policy banner_ib on public.aj_promotional_banners for select to authenticated using (active and (public.aj_my_ib()->>'approved')::boolean);
commit;
