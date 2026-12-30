begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('aj-promotional-banners','aj-promotional-banners',true,3145728,array['image/png','image/jpeg','image/webp','image/gif'])
on conflict(id) do update set public=true,file_size_limit=3145728,allowed_mime_types=excluded.allowed_mime_types;
create policy banner_image_upload on storage.objects for insert to authenticated
with check (bucket_id='aj-promotional-banners' and aj_private.staff_can('ib_review') and (storage.foldername(name))[1]=auth.uid()::text);
commit;
