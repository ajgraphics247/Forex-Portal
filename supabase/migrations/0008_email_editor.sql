-- AJ Portal 10. Run once after 0007. Existing queued messages retain their format.
begin;
alter table public.aj_email_templates
 add column event_code text,
 add column is_html boolean not null default false,
 drop constraint aj_email_templates_body_check,
 add constraint aj_email_templates_body_check check(char_length(body) between 1 and 60000);
update public.aj_email_templates
set event_code = code
where event_code is null
  and code in ('welcome','live_created','demo_created','live_approved','live_rejected','kyc_verified','kyc_rejected');
alter table public.aj_email_templates alter column event_code set not null,
 add constraint aj_template_event check(event_code in ('welcome','live_created','demo_created','live_approved','live_rejected','kyc_verified','kyc_rejected'));
alter table public.aj_email_outbox add column is_html boolean not null default false;

create function public.aj_save_template(p jsonb) returns void language plpgsql security definer set search_path='' as $$
declare
 k text:=coalesce(p->>'code',''); ev text:=coalesce(p->>'event_code','');
 title_in text:=btrim(coalesce(p->>'title','')); subj text:=btrim(coalesce(p->>'subject',''));
 msg text:=coalesce(p->>'body',''); actor public.aj_profiles%rowtype;
begin
 select * into actor from public.aj_profiles where id=auth.uid() and role='admin' and status='active' for update;
 if not found then raise exception 'Administrator access required.';end if;
 if length(subj) not between 1 and 180 or subj ~ '[[:cntrl:]]' or length(btrim(msg)) not between 1 and 60000
 or jsonb_typeof(p->'enabled') is distinct from 'boolean' then raise exception 'Enter a valid subject, message and status.';end if;
 if not exists(select 1 from public.aj_email_templates where code=ev and event_code=ev) then raise exception 'Select a valid email event.';end if;
 if length(title_in) not between 1 and 80 or title_in ~ '[[:cntrl:]]' or exists(select 1 from public.aj_email_templates where lower(title)=lower(title_in) and code<>k)
 then raise exception 'Use a unique template name of up to 80 characters.';end if;
 if p->'create'='true'::jsonb then
  if k !~ '^custom_[a-f0-9-]{36}$' then raise exception 'Invalid template identifier.';end if;
  insert into public.aj_email_templates(code,title,event_code,subject,body,enabled,is_html)
  values(k,title_in,ev,subj,msg,(p->>'enabled')::boolean,true);
 else
  update public.aj_email_templates set title=title_in,event_code=ev,subject=subj,body=msg,enabled=(p->>'enabled')::boolean,is_html=true,updated=now()
   where code=k and (code<>event_code or (ev=code and title=title_in));
  if not found then raise exception 'Template not found or built-in event changed.';end if;
 end if;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,actor.role,'admin','save-email-template','email template',k);
end;
$$;
revoke all on function public.aj_save_template(jsonb) from public,anon;
grant execute on function public.aj_save_template(jsonb) to authenticated;

-- Single pass so values supplied by clients cannot introduce more placeholders.
create function aj_private.render_email(src text,vars jsonb,html boolean) returns text
language plpgsql immutable set search_path='' as $$
declare token text[]; val text; output text:=''; pos integer;
begin
 for token in select regexp_matches(src,'[{][{]([a-z_]+)[}][}]','g') loop
  pos:=strpos(src,'{{'||token[1] || '}}');
  val:=coalesce(vars->>token[1],'{{'||token[1]||'}}');
  if html then
   val:=replace(replace(replace(replace(replace(val,'&','&amp;'),'<','&lt;'),'>','&gt;'),'"','&quot;'),'''','&#39;');
  end if;
  output:=output||left(src,pos-1)||val;
  src:=substr(src,pos+length(token[1])+4);
 end loop;
 return output||src;
end;
$$;
revoke execute on function aj_private.render_email(text,jsonb,boolean) from public,anon,authenticated;

create or replace function aj_private.queue_email(p_user uuid,p_code text,p_account text default '',p_type text default '') returns void
language plpgsql security definer set search_path='' as $$
declare t public.aj_email_templates%rowtype; u public.aj_profiles%rowtype; vars jsonb; stamp timestamp:=now() at time zone 'UTC';
begin
 select * into u from public.aj_profiles where id=p_user and role='client';
 if not found or u.email='' then return;end if;
 vars:=jsonb_build_object('client_name',u.name,'first_name',split_part(trim(u.name),' ',1),
 'last_name',regexp_replace(trim(u.name),'^[^ ]+ *',''),'client_email',u.email,'client_id',u.id,
 'client_country',u.country,'client_status',u.status,'registration_date',to_char(u.created at time zone 'UTC','YYYY-MM-DD'),
 'account_name',p_account,'account_type',p_type,'portal_name','AJ Portal',
 'current_date',to_char(stamp,'YYYY-MM-DD'),'current_time',to_char(stamp,'HH24:MI'),'current_year',to_char(stamp,'YYYY'));
 for t in select * from public.aj_email_templates where event_code=p_code and enabled loop
  insert into public.aj_email_outbox(user_id,template_code,recipient,subject,body,is_html)
  values(p_user,t.code,u.email,aj_private.render_email(t.subject,vars,false),aj_private.render_email(t.body,vars,t.is_html),t.is_html);
 end loop;
end;
$$;
create or replace function public.aj_claim_email(p_user uuid default null) returns jsonb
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
 'subject',v_row.subject,'body',v_row.body,'is_html',v_row.is_html,'attempts',v_row.attempts);
end;
$$;
commit;
