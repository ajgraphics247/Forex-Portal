-- AJ Portal 10.13. Apply after 0020 before assigning additional admins.
-- 0001 enforced a single admin. The granular access functions from 0020
-- already enforce active, verified accounts, full-admin delegation and
-- no self-promotion. Remove only the obsolete one-admin constraint.
begin;
drop index if exists public.aj_only_one_admin;
commit;
