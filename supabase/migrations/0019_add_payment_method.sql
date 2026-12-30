-- AJ Portal 10.11. Apply once after 0018, before deploying the new code.
begin;
create function public.aj_add_method(p jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare
 actor public.aj_profiles%rowtype;
 v_label text:=pg_catalog.btrim(coalesce(p->>'name',''));
begin
 select * into actor from public.aj_profiles where id=auth.uid() and role='admin' and status='active' and not invite_pending for update;
 if not found then raise exception 'Administrator required.'; end if;
 if pg_catalog.char_length(v_label) not between 2 and 40 or v_label ~ '[[:cntrl:]]' then raise exception 'Enter a payment name of 2 to 40 characters.'; end if;
 if jsonb_typeof(p->'deposit_enabled') is distinct from 'boolean' or jsonb_typeof(p->'withdrawal_enabled') is distinct from 'boolean' then raise exception 'Invalid method settings.'; end if;
 lock table public.aj_payment_methods in share row exclusive mode;
 if exists(select 1 from public.aj_payment_methods where lower(label)=lower(v_label)) then raise exception 'This payment method already exists.'; end if;
 if (select count(*) from public.aj_payment_methods)>=30 then raise exception 'Maximum 30 payment methods.'; end if;
 insert into public.aj_payment_methods(code,label,position,deposit_enabled,withdrawal_enabled)
  select 'custom_'||replace(gen_random_uuid()::text,'-',''),v_label,coalesce(max(position),0)+1,
   (p->>'deposit_enabled')::boolean,(p->>'withdrawal_enabled')::boolean from public.aj_payment_methods;
 insert into public.aj_audit_log(actor_id,actor_name,actor_role,actor_workspace,action,target_type,detail)
 values(actor.id,actor.name,actor.role,'admin','payment-methods','payment method','Added '||v_label);
end;
$$;
revoke all on function public.aj_add_method(jsonb) from public,anon,authenticated;
grant execute on function public.aj_add_method(jsonb) to authenticated;
commit;
