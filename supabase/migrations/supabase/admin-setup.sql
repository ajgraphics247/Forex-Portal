-- Step 1: find the UUID of YOUR verified email account.
select u.id, u.email, u.email_confirmed_at, p.role
from auth.users u
join public.aj_profiles p on p.id=u.id
order by u.created_at desc;

-- Step 2: replace the all-zero UUID below with the confirmed owner's UUID from step 1.
-- This intentionally does nothing until you replace it.
update public.aj_profiles p
set role='admin'
from auth.users u
where p.id=u.id
  and p.id='00000000-0000-0000-0000-000000000000'::uuid
  and u.email_confirmed_at is not null
  and p.status='active'
returning p.id,p.email,p.role;
