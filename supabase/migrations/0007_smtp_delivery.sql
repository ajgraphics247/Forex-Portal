-- AJ Portal V9 - durable SMTP outbox. Apply once after 0006.
begin;
alter table public.aj_email_outbox drop constraint aj_email_outbox_status_check;
alter table public.aj_email_outbox add constraint aj_email_outbox_status_check
 check(status in ('Queued','Sending','Sent','Failed','Skipped','Held','Needs review'));
alter table public.aj_email_outbox
 add column attempts integer not null default 0 check(attempts>=0),
 add column next_attempt_at timestamptz not null default now(),
 add column last_attempt_at timestamptz,
 add column sent_at timestamptz,
 add column last_error text,
 add column claim_token uuid,
 add column claim_until timestamptz;
-- Do not unexpectedly send historical onboarding messages to real clients upon upgrade.
update public.aj_email_outbox set status='Held',last_error='Historical notification: review before sending.' where status='Queued';
create index aj_email_due on public.aj_email_outbox(next_attempt_at,created,id) where status='Queued';
create index aj_email_stale on public.aj_email_outbox(claim_until) where status='Sending';

-- Claim one eligible message atomically. No client/admin session can invoke the worker.
-- An expired lease is ambiguous (SMTP may already have accepted it), so do not auto-resend.
create function public.aj_claim_email(p_user uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_row public.aj_email_outbox%rowtype;
begin
 update public.aj_email_outbox set status='Needs review',last_error='Delivery outcome unknown: review before retrying.',claim_token=null,claim_until=null
 where status='Sending' and claim_until<now();
 -- Skip messages that can no longer safely be delivered, including changed addresses.
 update public.aj_email_outbox o set status='Skipped',last_error='Recipient or template is no longer eligible.'
 where o.status='Queued' and (p_user is null or o.user_id=p_user) and
 (not exists(select 1 from public.aj_profiles p join auth.users u on u.id=p.id
    where p.id=o.user_id and p.role='client' and p.status='active' and lower(p.email)=lower(o.recipient) and lower(u.email)=lower(o.recipient))
  or not exists(select 1 from public.aj_email_templates t where t.code=o.template_code and t.enabled));
 select o.id into v_id from public.aj_email_outbox o
 join public.aj_profiles p on p.id=o.user_id
 join auth.users u on u.id=p.id
 join public.aj_email_templates t on t.code=o.template_code
 where o.status='Queued' and o.next_attempt_at<=now() and (p_user is null or o.user_id=p_user)
  and p.role='client' and p.status='active' and not p.invite_pending
  and u.email_confirmed_at is not null and lower(p.email)=lower(o.recipient) and lower(u.email)=lower(o.recipient)
  and t.enabled
 order by o.next_attempt_at,o.created,case when o.template_code='welcome' then 0 else 1 end,o.id
 limit 1 for update of o skip locked;
 if not found then return null; end if;
 update public.aj_email_outbox set status='Sending',attempts=attempts+1,last_attempt_at=now(),
 claim_token=gen_random_uuid(),claim_until=now()+interval '10 minutes',last_error=null
 where id=v_id returning * into v_row;
 return jsonb_build_object('id',v_row.id,'claim_token',v_row.claim_token,'recipient',v_row.recipient,
 'subject',v_row.subject,'body',v_row.body,'attempts',v_row.attempts);
end;
$$;
revoke execute on function public.aj_claim_email(uuid) from public,anon,authenticated;
grant execute on function public.aj_claim_email(uuid) to service_role;

-- Only the current claim owner can finish it. Store safe error categories, never SMTP replies/credentials.
create function public.aj_finish_email(p_id uuid,p_token uuid,p_result text,p_error text default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_row public.aj_email_outbox%rowtype; v_status text; v_error text;
begin
 if p_result is null or p_result not in ('sent','retry','failed','uncertain') then raise exception 'Invalid delivery result.'; end if;
 select * into v_row from public.aj_email_outbox where id=p_id and status='Sending' and claim_token=p_token for update;
 if not found then return false; end if;
 v_status:=case p_result when 'sent' then 'Sent' when 'retry' then case when v_row.attempts>=5 then 'Failed' else 'Queued' end
  when 'uncertain' then 'Needs review' else 'Failed' end;
 v_error:=case when p_result='sent' then null when p_result='uncertain' then 'Delivery outcome unknown: review before retrying.'
 when p_error in ('SMTP authentication failed.','SMTP TLS or certificate error.','SMTP rejected recipient or message.','SMTP temporarily unavailable.','SMTP connection failed.','Invalid email message.') then p_error
 else 'SMTP delivery failed.' end;
 update public.aj_email_outbox set status=v_status,sent_at=case when v_status='Sent' then now() else null end,
 next_attempt_at=case when v_status='Queued' then now()+case v_row.attempts when 1 then interval '1 minute' when 2 then interval '5 minutes' when 3 then interval '15 minutes' else interval '1 hour' end else next_attempt_at end,
 last_error=v_error,claim_token=null,claim_until=null where id=p_id;
 return true;
end;
$$;
revoke execute on function public.aj_finish_email(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.aj_finish_email(uuid,uuid,text,text) to service_role;

-- Admin-only manual retry/release. Never requeue an already-sent message.
create function public.aj_retry_email(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_actor public.aj_profiles%rowtype;
begin
 select * into v_actor from public.aj_profiles where id=auth.uid() and role='admin' and status='active' and not invite_pending;
 if not found then raise exception 'Administrator access required.'; end if;
 update public.aj_email_outbox set status='Queued',attempts=0,next_attempt_at=now(),last_error=null,
 claim_token=null,claim_until=null where id=p_id and status in ('Held','Failed','Needs review');
 if not found then raise exception 'Message cannot be retried.'; end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(v_actor.id,v_actor.name,'admin','admin','retry-email','email outbox',p_id,'Manual email retry/release');
end;
$$;
revoke execute on function public.aj_retry_email(uuid) from public,anon,authenticated;
grant execute on function public.aj_retry_email(uuid) to authenticated;

-- Admin test messages are sent only to the signed-in, verified administrator address, once per minute.
create table public.aj_smtp_test_limits(user_id uuid primary key references public.aj_profiles(id) on delete cascade,last_test timestamptz not null);
alter table public.aj_smtp_test_limits enable row level security;
revoke all on public.aj_smtp_test_limits from public,anon,authenticated;
create function public.aj_reserve_smtp_test() returns text
language plpgsql security definer set search_path='' as $$
declare v_actor public.aj_profiles%rowtype; v_email text; v_reserved uuid;
begin
 select * into v_actor from public.aj_profiles where id=auth.uid() and role='admin' and status='active' and not invite_pending;
 if not found then raise exception 'Administrator access required.'; end if;
 select u.email into v_email from auth.users u where u.id=v_actor.id and u.email_confirmed_at is not null and lower(u.email)=lower(v_actor.email);
 if not found or coalesce(v_email,'')='' then raise exception 'A verified administrator email is required.'; end if;
 insert into public.aj_smtp_test_limits(user_id,last_test) values(v_actor.id,now())
 on conflict(user_id) do update set last_test=excluded.last_test where public.aj_smtp_test_limits.last_test<now()-interval '1 minute'
 returning user_id into v_reserved;
 if not found then raise exception 'Wait one minute before sending another test email.'; end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,target_id,detail)
 values(v_actor.id,v_actor.name,'admin','admin','smtp-test','mail server',null,'SMTP test requested');
 return v_email;
end;
$$;
revoke execute on function public.aj_reserve_smtp_test() from public,anon,authenticated;
grant execute on function public.aj_reserve_smtp_test() to authenticated;
commit;
