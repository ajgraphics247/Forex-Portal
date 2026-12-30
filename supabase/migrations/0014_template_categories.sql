-- AJ Portal 10.6. Apply once after 0013.
begin;
create table public.aj_template_categories(
 id uuid primary key default gen_random_uuid(),
 name text not null check(name=btrim(name) and char_length(name) between 1 and 60 and lower(name)<>'uncategorized' and name !~ '[[:cntrl:]]'),
 position bigint generated always as identity
);
create unique index aj_template_category_name on public.aj_template_categories(lower(name));
alter table public.aj_template_categories enable row level security;
revoke all on public.aj_template_categories from public,anon,authenticated;
grant select on public.aj_template_categories to authenticated;
create policy aj_template_categories_admin on public.aj_template_categories for select to authenticated using ((select aj_private.is_admin()));
alter table public.aj_email_templates add column category_id uuid references public.aj_template_categories(id) on delete set null;
create index aj_template_members on public.aj_email_templates(category_id);

insert into public.aj_template_categories(name) values ('Account');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='Account') where code in ('email_verification', 'client_invitation', 'welcome', 'profile_updated', 'account_reactivated');
insert into public.aj_template_categories(name) values ('KYC');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='KYC') where code in ('kyc_submitted', 'kyc_document_approved', 'kyc_verified', 'kyc_rejected');
insert into public.aj_template_categories(name) values ('Passwords');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='Passwords') where code in ('password_reset', 'password_changed', 'portal_password_set', 'investor_password_requested', 'investor_password_changed', 'trading_password_requested', 'trading_password_changed');
insert into public.aj_template_categories(name) values ('Tickets');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='Tickets') where code in ('ticket_received', 'ticket_reply', 'ticket_resolved');
insert into public.aj_template_categories(name) values ('Trading accounts');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='Trading accounts') where code in ('live_created', 'live_review_ready', 'live_approved', 'live_rejected');
insert into public.aj_template_categories(name) values ('Withdrawals');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='Withdrawals') where code in ('withdrawal_received', 'withdrawal_approved', 'withdrawal_reviewed', 'withdrawal_rejected');
insert into public.aj_template_categories(name) values ('Deposits');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='Deposits') where code in ('deposit_received', 'deposit_approved', 'deposit_reviewed', 'deposit_rejected');
insert into public.aj_template_categories(name) values ('Demo accounts');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='Demo accounts') where code in ('demo_created', 'demo_funding_status');
insert into public.aj_template_categories(name) values ('General funding');
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='General funding') where code in ('funding_received', 'funding_status');
insert into public.aj_template_categories(name) select 'Custom templates' where exists(select 1 from public.aj_email_templates where category_id is null);
update public.aj_email_templates set category_id=(select id from public.aj_template_categories where name='Custom templates') where category_id is null;

create function public.aj_manage_template_category(p jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; op text:=p->>'operation'; label text:=btrim(coalesce(p->>'name',''));
 src uuid:=nullif(p->>'id','')::uuid; dest uuid:=nullif(p->>'destination','')::uuid;
 previous text; target text; detail_text text; affected integer;
begin
 select * into actor from public.aj_profiles where id=auth.uid() and role='admin' and status='active' and not invite_pending for update;
 if not found then raise exception 'Administrator access required.';end if;
 if op in ('create','rename') then
  if length(label) not between 1 and 60 or lower(label)='uncategorized' or label ~ '[[:cntrl:]]' then
   raise exception 'Use 1–60 characters. Uncategorized is reserved.';end if;
  if exists(select 1 from public.aj_template_categories where lower(name)=lower(label) and (op='create' or id<>src)) then
   raise exception 'That category name is already in use.';end if;
 end if;
 if op in ('rename','delete') then
  select name into previous from public.aj_template_categories where id=src for update;
  if not found or previous is distinct from p->>'previous' then raise exception 'Category changed. Refresh the page.';end if;
 end if;
 if op in ('delete','move') then
  if not (p ? 'destination') then raise exception 'Choose a destination.';end if;
  if dest is not null then
   select name into target from public.aj_template_categories where id=dest;
   if not found then raise exception 'Destination no longer exists.';end if;
  else target:='Uncategorized';end if;
 end if;
 if op='create' then
  insert into public.aj_template_categories(name) values(label) returning id into src;
  detail_text:=label;
 elsif op='rename' then
  update public.aj_template_categories set name=label where id=src;
  detail_text:=previous||' → '||label;
 elsif op='delete' then
  if src=dest then raise exception 'Choose another category.';end if;
  update public.aj_email_templates set category_id=dest where category_id=src;
  get diagnostics affected=row_count;
  if affected is distinct from (p->>'count')::integer then raise exception 'Template count changed. Refresh before deleting.';end if;
  delete from public.aj_template_categories where id=src;
  detail_text:=previous||' → '||target||' ('||affected||')';
 elsif op='move' then
  update public.aj_email_templates set category_id=dest where code=p->>'code' and category_id is not distinct from src;
  if not found then raise exception 'Template changed. Refresh the page.';end if;
  detail_text:=(p->>'code')||' → '||target;
 else raise exception 'Invalid category operation.';end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(actor.id,actor.name,actor.role,'admin','category-'||op,'email category',src,detail_text);
end;
$$;
revoke all on function public.aj_manage_template_category(jsonb) from public,anon;
grant execute on function public.aj_manage_template_category(jsonb) to authenticated;

-- New templates and their initial category are committed together.
create function public.aj_create_categorized_template(p jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare dest uuid:=nullif(p->>'category_id','')::uuid;
begin
 if p->'create' is distinct from 'true'::jsonb then raise exception 'New templates only.';end if;
 perform public.aj_save_template(p);
 if dest is not null then
  if not exists(select 1 from public.aj_template_categories where id=dest) then raise exception 'Category no longer exists.';end if;
  update public.aj_email_templates set category_id=dest where code=p->>'code';
 end if;
end;
$$;
revoke all on function public.aj_create_categorized_template(jsonb) from public,anon;
grant execute on function public.aj_create_categorized_template(jsonb) to authenticated;
commit;
