-- AJ Portal 10.18. Apply after 0024. Explicit registration approval/rejection.
begin;

alter table public.aj_profiles drop constraint aj_profiles_registration_status_check;
alter table public.aj_profiles add constraint aj_profiles_registration_status_check
 check(registration_status in ('Pending','Verified','Rejected'));
alter table public.aj_profiles add column registration_rejection_reason text,
 add column registration_reviewed_at timestamptz;
alter table public.aj_profiles add constraint aj_registration_rejection_reason_check
 check(case when registration_status='Rejected' then
    registration_rejection_reason is not null
    and char_length(registration_rejection_reason) between 1 and 500
    and registration_rejection_reason ~ '[^[:space:]]'
   else registration_rejection_reason is null end);
update public.aj_profiles set registration_reviewed_at=registration_verified_at
 where registration_verified_at is not null;

alter table public.aj_notifications drop constraint aj_notifications_event_type_check;
alter table public.aj_notifications add constraint aj_notifications_event_type_check check(event_type in (
 'kyc_approved','kyc_rejected','live_account_approved','live_account_rejected',
 'demo_deposit_approved','demo_deposit_rejected','demo_withdrawal_approved','demo_withdrawal_rejected',
 'registration_verified','registration_rejected'
));

-- Keep invitation completion atomic, including any legacy registration decision.
create or replace function public.aj_complete_invite() returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from auth.users where id=auth.uid() and email_confirmed_at is not null and invited_at is not null and coalesce(encrypted_password,'')<>'') then raise exception 'Confirm your invitation and set a password first.'; end if;
 update public.aj_profiles set invite_pending=false,registration_source='invited',registration_status='Verified',email_verified=true,
 registration_verified_at=now(),registration_reviewed_at=now(),registration_rejection_reason=null
 where id=auth.uid() and role='client' and status='active' and invite_pending;
 if not found then raise exception 'Pending client invitation not found.'; end if;
end;
$$;

create function public.aj_review_registration(p_target uuid,p_status text,p_reason text,p_expected_status text) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; target public.aj_profiles%rowtype;
 v_reason text:=regexp_replace(coalesce(p_reason,''),'^[[:space:]]+|[[:space:]]+$','','g');
begin
 select * into actor from public.aj_profiles where id=auth.uid();
 if not found or actor.status<>'active' or actor.invite_pending or not aj_private.staff_can('registration_review') then
  raise exception 'Registration verification permission is required.';
 end if;
 if p_target is null or p_target=actor.id then raise exception 'You cannot review your own registration.'; end if;
 if p_status is null or p_status not in ('Approved','Rejected') or p_expected_status is null
  or p_expected_status not in ('Pending','Rejected') or (p_status='Rejected' and p_expected_status<>'Pending') then
  raise exception 'Choose a valid registration decision.';
 end if;
 if p_status='Rejected' and (char_length(v_reason) not between 1 and 500 or v_reason !~ '[^[:space:]]') then
  raise exception 'Enter a rejection reason (1–500 characters).';
 end if;
 -- Lock the row so concurrent reviewers cannot overwrite a decision from an outdated screen.
 select * into target from public.aj_profiles where id=p_target for update;
 if not found or target.role<>'client' or target.status<>'active' or target.invite_pending or target.registration_source<>'self' then
  raise exception 'Pending self-registration not found.';
 end if;
 if target.registration_status<>p_expected_status then raise exception 'Registration status has changed. Refresh before reviewing.'; end if;
 if p_status='Approved' then
  if not target.email_verified or not exists(select 1 from auth.users where id=p_target and email_confirmed_at is not null) then
   raise exception 'The client must confirm their email first.';
  end if;
  update public.aj_profiles set registration_status='Verified',registration_verified_at=now(),
    registration_reviewed_at=now(),registration_rejection_reason=null where id=p_target;
  insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
   values(actor.id,actor.name,actor.role,'back_office','verify-registration','profile',p_target,'Registration verified');
  insert into public.aj_notifications(user_id,event_type,source_id,title,message)
   values(p_target,'registration_verified',p_target,'Account verified','Your account has been approved. You can now upload your KYC documents.')
   on conflict(user_id,event_type,source_id) do nothing;
 else
  update public.aj_profiles set registration_status='Rejected',registration_verified_at=null,
    registration_reviewed_at=now(),registration_rejection_reason=v_reason where id=p_target;
  insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
   values(actor.id,actor.name,actor.role,'back_office','reject-registration','profile',p_target,v_reason);
  insert into public.aj_notifications(user_id,event_type,source_id,title,message)
   values(p_target,'registration_rejected',p_target,'Registration rejected','Your account registration was rejected.'||chr(10)||chr(10)||'Rejection reason: '||v_reason||chr(10)||chr(10)||'Contact support for assistance.')
   on conflict(user_id,event_type,source_id) do nothing;
 end if;
end;
$$;
revoke execute on function public.aj_review_registration(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.aj_review_registration(uuid,text,text,text) to authenticated;

-- The existing API can still approve a pending registration during a rolling deployment.
create or replace function public.aj_verify_registration(p_target uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform public.aj_review_registration(p_target,'Approved',null,'Pending');
end;
$$;
commit;
