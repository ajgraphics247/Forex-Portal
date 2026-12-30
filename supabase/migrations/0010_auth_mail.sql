-- Run once after 0009. No credentials, addresses, tokens or email bodies stored.
begin;
create table aj_private.auth_mail_limits (
 bucket text primary key,
 started timestamptz not null,
 hits integer not null
);
alter table aj_private.auth_mail_limits enable row level security;
revoke all on aj_private.auth_mail_limits from public,anon,authenticated,service_role;
create index aj_mail_limit_age on aj_private.auth_mail_limits(started);
create function public.aj_allow_auth_mail(p_recipient text,p_network text,p_kind text)
returns boolean language plpgsql security definer set search_path='' as $$
declare k text; n integer; limit_count integer; window_size interval;
begin
 if p_kind not in ('signup','recovery','invite') or p_kind is null
  or coalesce(p_recipient,'') !~ '^[a-f0-9]{64}$' or coalesce(p_network,'') !~ '^[a-f0-9]{64}$'
 then return false;end if;
 delete from aj_private.auth_mail_limits where started<now()-interval '1 day';
 foreach k in array array['net:'||p_network,'hour:'||p_recipient,p_kind||':'||p_recipient] loop
  window_size:=case when k like 'net:%' then interval '10 minutes' when k like 'hour:%' then interval '1 hour' else interval '60 seconds' end;
  limit_count:=case when k like 'net:%' then 30 when k like 'hour:%' then 6 else 1 end;
  insert into aj_private.auth_mail_limits as t(bucket,started,hits) values(k,now(),1)
   on conflict(bucket) do update set
    hits=case when t.started<=now()-window_size then 1 else t.hits+1 end,
    started=case when t.started<=now()-window_size then now() else t.started end
   returning hits into n;
  if n>limit_count then return false;end if;
 end loop;
 return true;
end;
$$;
revoke all on function public.aj_allow_auth_mail(text,text,text) from public,anon,authenticated;
grant execute on function public.aj_allow_auth_mail(text,text,text) to service_role;
commit;
