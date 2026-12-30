-- Apply after 0028. Back Office may verify a self-registered client who never received the email.
begin;
create function public.aj_authorize_manual_verification(p_target uuid,p_reason text) returns text
language plpgsql security definer set search_path='' as $$
declare actor public.aj_profiles%rowtype; target public.aj_profiles%rowtype;
 v_reason text:=pg_catalog.btrim(coalesce(p_reason,''));
begin
 select * into actor from public.aj_profiles where id=auth.uid();
 if not found or actor.status<>'active' or actor.invite_pending or not aj_private.staff_can('registration_review') then
  raise exception 'Registration verification permission is required.';
 end if;
 if p_target=actor.id then raise exception 'You cannot verify your own account.'; end if;
 if pg_catalog.char_length(v_reason) not between 5 and 500 then raise exception 'Describe how you confirmed the client (5-500 characters).'; end if;
 select * into target from public.aj_profiles where id=p_target for update;
 if not found or target.role<>'client' or target.status<>'active' or target.invite_pending or target.registration_source<>'self' then
  raise exception 'Self-registered client not found.';
 end if;
 if target.email_verified then raise exception 'This email is already verified. Use Approve instead.'; end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
  values(actor.id,actor.name,actor.role,'back_office','manual-email-verify','profile',p_target,v_reason);
 return target.registration_status;
end;
$$;
revoke execute on function public.aj_authorize_manual_verification(uuid,text) from public,anon,authenticated;
grant execute on function public.aj_authorize_manual_verification(uuid,text) to authenticated;
commit;
