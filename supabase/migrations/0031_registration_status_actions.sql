-- Apply after 0030. Back Office can move a client between Approved, Rejected and Pending.
begin;
create function public.aj_set_registration_status(p_target uuid,p_status text,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; target public.aj_profiles%rowtype;
 v_reason text:=pg_catalog.btrim(coalesce(p_reason,'')); v_new text;
begin
 select * into actor from public.aj_profiles where id=auth.uid();
 if not found or actor.status<>'active' or actor.invite_pending or not aj_private.staff_can('registration_review') then
  raise exception 'Registration verification permission is required.';
 end if;
 if p_target=actor.id then raise exception 'You cannot review your own registration.'; end if;
 v_new:=case p_status when 'Approved' then 'Verified' when 'Rejected' then 'Rejected' when 'Pending' then 'Pending' end;
 if v_new is null then raise exception 'Choose Approve, Reject or Pending.'; end if;
 if v_new='Rejected' and pg_catalog.char_length(v_reason) not between 1 and 500 then raise exception 'Enter a rejection reason (1-500 characters).'; end if;
 select * into target from public.aj_profiles where id=p_target for update;
 if not found or target.role<>'client' or target.status<>'active' or target.invite_pending then raise exception 'Active client not found.'; end if;
 if target.registration_status=v_new then raise exception 'The client already has this status.'; end if;
 if v_new='Verified' and not exists(select 1 from auth.users where id=p_target and email_confirmed_at is not null) then
  raise exception 'The client email must be verified first.';
 end if;
 update public.aj_profiles set registration_status=v_new,
  registration_verified_at=case when v_new='Verified' then pg_catalog.now() end,
  registration_reviewed_at=case when v_new<>'Pending' then pg_catalog.now() end,
  registration_rejection_reason=case when v_new='Rejected' then v_reason end
  where id=p_target;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
  values(actor.id,actor.name,actor.role,'back_office',
   case v_new when 'Verified' then 'verify-registration' when 'Rejected' then 'reject-registration' else 'reset-registration' end,
   'profile',p_target,case when v_new='Rejected' then v_reason else v_new end);
 delete from public.aj_notifications where user_id=p_target and event_type in ('registration_verified','registration_rejected');
 if v_new<>'Pending' then
  insert into public.aj_notifications(user_id,event_type,source_id,title,message)
   values(p_target,case when v_new='Verified' then 'registration_verified' else 'registration_rejected' end,p_target,
    case when v_new='Verified' then 'Account verified' else 'Registration rejected' end,
    case when v_new='Verified' then 'Your account has been approved. You can now upload your KYC documents.'
     else 'Your account registration was rejected. Reason: '||v_reason end);
 end if;
end;
$$;
revoke execute on function public.aj_set_registration_status(uuid,text,text) from public,anon,authenticated;
grant execute on function public.aj_set_registration_status(uuid,text,text) to authenticated;
commit;
