-- AJ Portal 10.20. Apply after 0026. Referral attribution and a separate, non-paying commission ledger.
begin;
alter table public.aj_admin_limits drop constraint aj_admin_limits_sections_check;
alter table public.aj_admin_limits add constraint aj_admin_limits_sections_check
 check(cardinality(sections)>0 and sections <@ array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log','referrals']::text[]);

create or replace function public.aj_my_admin_sections() returns jsonb language sql stable security definer set search_path='' as $$
 select case when not aj_private.is_admin() then jsonb_build_object('full',false,'sections','[]'::jsonb)
 else jsonb_build_object('full',aj_private.admin_full(),'sections',to_jsonb(coalesce((select sections from public.aj_admin_limits where user_id=auth.uid()),array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log','referrals']::text[]))) end
$$;

create or replace function public.aj_set_admin_access(p_target uuid,p_sections text[],p_permissions text[]) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; target public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=auth.uid() for update;
 if not found or actor.status<>'active' or actor.invite_pending or not aj_private.admin_full() then raise exception 'Only a full admin can change Admin access.'; end if;
 if p_target is null or p_target=actor.id then raise exception 'You cannot change your own access.'; end if;
 if coalesce(cardinality(p_sections),0)=0 or p_permissions is null or not (p_sections <@ array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log','referrals']::text[]) or not (p_permissions <@ array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review']::text[]) then raise exception 'Select valid Admin and Back Office controls.'; end if;
 select * into target from public.aj_profiles where id=p_target for update;
 if not found or target.status<>'active' or target.invite_pending or not exists(select 1 from auth.users where id=p_target and email_confirmed_at is not null) then raise exception 'Staff must have an active, email-verified account.'; end if;
 delete from public.aj_staff_permissions where user_id=p_target;
 update public.aj_profiles set role='admin' where id=p_target;
 if p_sections @> array['user_management','staff_access','email_templates','email_outbox','platform','mail_server','payments','analytics','audit_log','referrals']::text[] and p_permissions @> array['client_view','client_create','account_create','account_review','kyc_review','funding_review','support_manage','signals_manage','registration_review']::text[] then
  delete from public.aj_admin_limits where user_id=p_target;
 else
  insert into public.aj_admin_limits(user_id,sections,permissions) values(p_target,p_sections,p_permissions)
   on conflict(user_id) do update set sections=excluded.sections,permissions=excluded.permissions;
 end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(actor.id,actor.name,actor.role,'admin','user-role','profile',p_target,'admin');
end;
$$;

create table public.aj_referral_settings (
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 milestone text not null default 'live' check(milestone in ('registration','kyc','live')),
 reward_cents bigint not null default 0 check(reward_cents between 0 and 10000000),
 updated_at timestamptz not null default now(),
 check(not enabled or reward_cents>0)
);
insert into public.aj_referral_settings(singleton) values(true);

create table public.aj_referrals (
 id uuid primary key default gen_random_uuid(),
 referred_id uuid not null unique references public.aj_profiles(id) on delete cascade,
 referrer_id uuid not null references public.aj_profiles(id) on delete cascade,
 source text not null check(source in ('link','profile','legacy')),
 created timestamptz not null default now(),
 check(referred_id<>referrer_id)
);
create index aj_referrals_referrer on public.aj_referrals(referrer_id,created desc);
-- Preserve the immutable monetary record even if a user is removed from Auth.
create table public.aj_referral_commissions (
 id uuid primary key default gen_random_uuid(),
 referral_id uuid not null unique,
 referred_id uuid unique references public.aj_profiles(id) on delete set null,
 referrer_id uuid references public.aj_profiles(id) on delete set null,
 amount_cents bigint not null check(amount_cents between 1 and 10000000),
 milestone text not null check(milestone in ('registration','kyc','live')),
 status text not null default 'Pending' check(status in ('Pending','Approved','Rejected')),
 reason text not null default '' check(char_length(reason)<=500),
 created timestamptz not null default now(),
 reviewed_at timestamptz,
 reviewed_by uuid references public.aj_profiles(id) on delete set null,
 check(status<>'Rejected' or reason ~ '[^[:space:]]')
);
create index aj_referral_commissions_referrer on public.aj_referral_commissions(referrer_id,created desc);
alter table public.aj_referral_settings enable row level security;
alter table public.aj_referrals enable row level security;
alter table public.aj_referral_commissions enable row level security;
-- Only the carefully scoped RPCs below can read or modify these records.
revoke all on public.aj_referral_settings,public.aj_referrals,public.aj_referral_commissions from public,anon,authenticated;

alter table public.aj_notifications drop constraint aj_notifications_event_type_check;
alter table public.aj_notifications add constraint aj_notifications_event_type_check check(event_type in (
 'kyc_approved','kyc_rejected','live_account_approved','live_account_rejected',
 'demo_deposit_approved','demo_deposit_rejected','demo_withdrawal_approved','demo_withdrawal_rejected',
 'registration_verified','registration_rejected','referral_commission_pending','referral_commission_approved','referral_commission_rejected'
));

-- Previous manually recorded referral codes remain attributed; no automatic historical rewards on installation.
insert into public.aj_referrals(referred_id,referrer_id,source,created)
 select d.user_id,r.user_id,'legacy',d.updated_at from public.aj_profile_details d
 join public.aj_profile_details r on r.referral_code=d.referred_by_code
 where d.user_id<>r.user_id on conflict(referred_id) do nothing;

create function aj_private.referral_cycle(p_referrer uuid,p_referred uuid) returns boolean
language sql stable security definer set search_path='' as $$
 with recursive chain(id) as (
  select p_referrer union select r.referrer_id from public.aj_referrals r join chain c on r.referred_id=c.id
 ) select exists(select 1 from chain where id=p_referred)
$$;

create function aj_private.eligible_referral_code(p_code text) returns uuid
language sql stable security definer set search_path='' as $$
 select d.user_id from public.aj_profile_details d join public.aj_profiles p on p.id=d.user_id
 where d.referral_code=upper(btrim(coalesce(p_code,''))) and p.role='client' and p.status='active' and p.email_verified and not p.invite_pending
$$;
create function public.aj_validate_referral_code(p_code text) returns boolean
language sql stable security definer set search_path='' as $$
 select aj_private.eligible_referral_code(p_code) is not null
$$;
revoke execute on function public.aj_validate_referral_code(text) from public,anon,authenticated;
grant execute on function public.aj_validate_referral_code(text) to service_role;

create function aj_private.referral_eligible(p_referrer uuid,p_referred uuid,p_milestone text) returns boolean
language sql stable security definer set search_path='' as $$
 select p_referrer is not null and p_referred is not null and p_referrer<>p_referred
 and not aj_private.referral_cycle(p_referrer,p_referred)
 and exists(select 1 from public.aj_profiles p where p.id=p_referrer and p.role='client' and p.status='active' and p.email_verified and not p.invite_pending)
 and exists(select 1 from public.aj_profiles p where p.id=p_referred and p.role='client' and p.status='active' and p.email_verified and not p.invite_pending and p.registration_status='Verified')
 and case p_milestone when 'registration' then true
 when 'kyc' then aj_private.kyc_verified(p_referred)
 when 'live' then aj_private.kyc_verified(p_referred) and exists(select 1 from public.aj_accounts where user_id=p_referred and account_type='live' and status='Approved')
 else false end
$$;

create function aj_private.accrue_referral(p_referred uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare s public.aj_referral_settings%rowtype; r public.aj_referrals%rowtype; cid uuid;
begin
 select * into r from public.aj_referrals where referred_id=p_referred;
 if not found or exists(select 1 from public.aj_referral_commissions where referral_id=r.id or referred_id=p_referred) then return false; end if;
 select * into s from public.aj_referral_settings where singleton for share;
 if not s.enabled or not aj_private.referral_eligible(r.referrer_id,r.referred_id,s.milestone) then return false; end if;
 insert into public.aj_referral_commissions(referral_id,referrer_id,referred_id,amount_cents,milestone)
 values(r.id,r.referrer_id,r.referred_id,s.reward_cents,s.milestone) on conflict do nothing returning id into cid;
 if cid is null then return false; end if;
 insert into public.aj_notifications(user_id,event_type,source_id,title,message)
 values(r.referrer_id,'referral_commission_pending',cid,'Referral commission pending','A referred client qualified for a USD '||to_char(s.reward_cents::numeric/100,'FM999999990.00')||' commission. It is awaiting review; no payment has been processed.')
 on conflict(user_id,event_type,source_id) do nothing;
 return true;
end;
$$;

create function aj_private.record_referral() returns trigger
language plpgsql security definer set search_path='' as $$
declare ref uuid; existing uuid; source_kind text;
begin
 if new.referred_by_code is null then return new; end if;
 if tg_op='UPDATE' and new.referred_by_code is not distinct from old.referred_by_code then return new; end if;
 ref:=aj_private.eligible_referral_code(new.referred_by_code);
 if ref is null or ref=new.user_id then raise exception 'Enter a valid referral code from another active client.'; end if;
 -- Serialize graph changes; prevent circular referral attribution, even from concurrent profile edits.
 perform pg_advisory_xact_lock(270020);
 select referrer_id into existing from public.aj_referrals where referred_id=new.user_id;
 if found then
  if existing<>ref then raise exception 'A recorded referral cannot be changed.';end if;
  return new;
 end if;
 if aj_private.referral_cycle(ref,new.user_id) then raise exception 'Circular referral attribution is not permitted.';end if;
 source_kind:=case when tg_op='INSERT' then 'link' else 'profile' end;
 insert into public.aj_referrals(referred_id,referrer_id,source) values(new.user_id,ref,source_kind);
 perform aj_private.accrue_referral(new.user_id);
 return new;
end;
$$;
create trigger aj_record_referral after insert or update of referred_by_code on public.aj_profile_details
 for each row execute function aj_private.record_referral();

-- Link attribution is read only at creation. Later editable Auth metadata cannot change it.
create or replace function aj_private.create_profile_details() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_code text;
begin
 select upper(btrim(coalesce(u.raw_user_meta_data->>'aj_referral_code',''))) into v_code from auth.users u where u.id=new.id and u.invited_at is null;
 if v_code is not null and aj_private.eligible_referral_code(v_code) is not null then
  insert into public.aj_profile_details(user_id,referred_by_code) values(new.id,v_code) on conflict(user_id) do nothing;
 else
  insert into public.aj_profile_details(user_id) values(new.id) on conflict(user_id) do nothing;
 end if;
 return new;
end;
$$;

create function aj_private.referral_milestone_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='aj_profiles' then
  perform aj_private.accrue_referral(new.id);
 elsif tg_table_name='aj_accounts' then
  if new.account_type='live' and new.status='Approved' then perform aj_private.accrue_referral(new.user_id); end if;
 elsif new.status='Approved' then perform aj_private.accrue_referral(new.user_id);
 end if;
 return new;
end;
$$;
create trigger aj_referral_registration_change after update of registration_status,email_verified,status,invite_pending,role on public.aj_profiles for each row execute function aj_private.referral_milestone_change();
create trigger aj_referral_kyc_change after insert or update of status on public.aj_kyc_documents for each row execute function aj_private.referral_milestone_change();
create trigger aj_referral_live_change after insert or update of status on public.aj_accounts for each row execute function aj_private.referral_milestone_change();

create function public.aj_save_referral_settings(p_enabled boolean,p_milestone text,p_reward_cents bigint) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype;
begin
 if not aj_private.admin_can('referrals') then raise exception 'Referral administration permission is required.'; end if;
 select * into actor from public.aj_profiles where id=auth.uid();
 if p_enabled is null or p_milestone is null or p_milestone not in ('registration','kyc','live') or p_reward_cents is null or p_reward_cents not between 0 and 10000000 or (p_enabled and p_reward_cents=0) then raise exception 'Choose a valid milestone and a positive USD reward to enable commissions.';end if;
 update public.aj_referral_settings set enabled=p_enabled,milestone=p_milestone,reward_cents=p_reward_cents,updated_at=now() where singleton;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,actor.role,'admin','referral-settings','referral program',jsonb_build_object('enabled',p_enabled,'milestone',p_milestone,'reward_cents',p_reward_cents)::text);
end;
$$;

create function public.aj_reconcile_referrals() returns integer
language plpgsql security definer set search_path='' as $$
declare v_row record; n integer:=0; actor public.aj_profiles%rowtype;
begin
 if not aj_private.admin_can('referrals') then raise exception 'Referral administration permission is required.';end if;
 if not exists(select 1 from public.aj_referral_settings where singleton and enabled) then raise exception 'Enable commissions first.';end if;
 select * into actor from public.aj_profiles where id=auth.uid();
 for v_row in select rr.referred_id from public.aj_referrals rr where not exists(select 1 from public.aj_referral_commissions c where c.referral_id=rr.id or c.referred_id=rr.referred_id) order by rr.created,rr.id loop
  if aj_private.accrue_referral(v_row.referred_id) then n:=n+1;end if;
 end loop;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,actor.role,'admin','referral-reconcile','referral program',n::text||' eligible commissions recorded');
 return n;
end;
$$;

create function public.aj_review_referral_commission(p_id uuid,p_status text,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare c public.aj_referral_commissions%rowtype; actor public.aj_profiles%rowtype; v_reason text:=regexp_replace(coalesce(p_reason,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
 if not aj_private.admin_can('referrals') then raise exception 'Referral administration permission is required.';end if;
 select * into actor from public.aj_profiles where id=auth.uid();
 if p_status is null or p_status not in ('Approved','Rejected') then raise exception 'Choose a valid commission decision.';end if;
 if p_status='Rejected' and (char_length(v_reason) not between 1 and 500 or v_reason !~ '[^[:space:]]') then raise exception 'Enter a rejection reason (1–500 characters).';end if;
 select * into c from public.aj_referral_commissions where id=p_id for update;
 if not found or c.status<>'Pending' then raise exception 'Pending commission not found. Refresh before reviewing.';end if;
 if actor.id=c.referrer_id or actor.id=c.referred_id then raise exception 'You cannot review your own referral commission.';end if;
 if p_status='Approved' and not aj_private.referral_eligible(c.referrer_id,c.referred_id,c.milestone) then raise exception 'The referral no longer meets the recorded eligibility rule.';end if;
 update public.aj_referral_commissions set status=p_status,reason=case when p_status='Rejected' then v_reason else '' end,reviewed_at=now(),reviewed_by=actor.id where id=c.id;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(actor.id,actor.name,actor.role,'admin','referral-review','referral commission',c.id,p_status||case when p_status='Rejected' then ': '||v_reason else '' end);
 if c.referrer_id is not null then
  insert into public.aj_notifications(user_id,event_type,source_id,title,message)
  values(c.referrer_id,'referral_commission_'||lower(p_status),c.id,'Referral commission '||lower(p_status),
  case when p_status='Approved' then 'Your USD '||to_char(c.amount_cents::numeric/100,'FM999999990.00')||' referral commission was approved in the ledger. No payment has been processed.' else 'Your referral commission was rejected. Reason: '||v_reason end)
  on conflict(user_id,event_type,source_id) do nothing;
 end if;
end;
$$;

-- Same result shape for both workspaces; client output contains no emails, IDs of other clients, or reviewer data.
create function aj_private.referral_dashboard(p_referrer uuid,p_admin boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.aj_referral_settings%rowtype; total bigint; pending bigint; approved bigint; rejected bigint; v_rows jsonb;
begin
 select * into s from public.aj_referral_settings where singleton;
 select count(*) into total from public.aj_referrals r where p_admin or r.referrer_id=p_referrer;
 select coalesce(sum(amount_cents) filter(where status='Pending'),0),coalesce(sum(amount_cents) filter(where status='Approved'),0),coalesce(sum(amount_cents) filter(where status='Rejected'),0)
 into pending,approved,rejected from public.aj_referral_commissions where p_admin or referrer_id=p_referrer;
 select coalesce(jsonb_agg(to_jsonb(x) order by x.created desc,x.reference),'[]'::jsonb) into v_rows from (
  select left(coalesce(r.id,c.referral_id)::text,8) as reference,
    case when p_admin then coalesce(to_jsonb(c.id),'null'::jsonb) else 'null'::jsonb end as commission_id,
    case when p_admin then coalesce(rp.name,'Unavailable') else null end as referrer_name,
    case when p_admin then coalesce(rp.email,'') else null end as referrer_email,
    case when p_admin then coalesce(p.name,'Unavailable') else coalesce(split_part(btrim(p.name),' ',1),'Unavailable') end as client_name,
    case when p_admin then coalesce(p.email,'') else null end as client_email,
    coalesce(r.source,'historical') as source,coalesce(r.created,c.created) as created,
    coalesce(p.registration_status,'Unavailable') as registration_status,
    case when p.id is null then 'Unavailable' when aj_private.kyc_verified(p.id) then 'Verified'
     when exists(select 1 from public.aj_kyc_documents d where d.user_id=p.id and d.status='Pending') then 'Pending'
     when exists(select 1 from public.aj_kyc_documents d where d.user_id=p.id and d.status='Rejected') then 'Rejected' else 'Not submitted' end as kyc_status,
    case when p.id is null then 'Unavailable' when exists(select 1 from public.aj_accounts a where a.user_id=p.id and a.account_type='live' and a.status='Approved') then 'Approved'
     when exists(select 1 from public.aj_accounts a where a.user_id=p.id and a.account_type='live' and a.status in ('Pending','Reviewed')) then 'Pending'
     when exists(select 1 from public.aj_accounts a where a.user_id=p.id and a.account_type='live' and a.status='Rejected') then 'Rejected' else 'Not applied' end as live_status,
    coalesce(c.status,'Not earned') as commission_status,coalesce(c.amount_cents,0) as amount_cents,c.milestone,c.reason,c.reviewed_at,
    (c.id is not null and c.status='Pending' and aj_private.referral_eligible(c.referrer_id,c.referred_id,c.milestone)) as eligible
  from public.aj_referrals r full join public.aj_referral_commissions c on c.referral_id=r.id
  left join public.aj_profiles p on p.id=coalesce(r.referred_id,c.referred_id)
  left join public.aj_profiles rp on rp.id=coalesce(r.referrer_id,c.referrer_id)
  where p_admin or coalesce(r.referrer_id,c.referrer_id)=p_referrer
  order by coalesce(r.created,c.created) desc,coalesce(r.id,c.referral_id) limit 5000
 ) x;
 return jsonb_build_object('settings',jsonb_build_object('enabled',s.enabled,'milestone',s.milestone,'reward_cents',s.reward_cents),'total',total,'pending',pending,'approved',approved,'rejected',rejected,'rows',v_rows);
end;
$$;
create function public.aj_my_referrals() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not aj_private.is_client() then raise exception 'Active account required.';end if;
 return aj_private.referral_dashboard(auth.uid(),false)||jsonb_build_object('can_share',exists(select 1 from public.aj_profiles p where p.id=auth.uid() and p.role='client' and p.status='active' and p.email_verified and not p.invite_pending));
end;
$$;
create function public.aj_admin_referrals() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not aj_private.admin_can('referrals') then raise exception 'Referral administration permission is required.';end if;
 return aj_private.referral_dashboard(null,true);
end;
$$;

revoke execute on function aj_private.referral_cycle(uuid,uuid),aj_private.eligible_referral_code(text),aj_private.referral_eligible(uuid,uuid,text),aj_private.accrue_referral(uuid),aj_private.record_referral(),aj_private.referral_milestone_change(),aj_private.referral_dashboard(uuid,boolean) from public,anon,authenticated;
revoke execute on function public.aj_save_referral_settings(boolean,text,bigint),public.aj_reconcile_referrals(),public.aj_review_referral_commission(uuid,text,text),public.aj_my_referrals(),public.aj_admin_referrals() from public,anon,authenticated;
grant execute on function public.aj_save_referral_settings(boolean,text,bigint),public.aj_reconcile_referrals(),public.aj_review_referral_commission(uuid,text,text),public.aj_my_referrals(),public.aj_admin_referrals() to authenticated;
commit;
