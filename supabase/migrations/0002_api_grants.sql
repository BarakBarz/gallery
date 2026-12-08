-- Virtual Gallery: table privileges for signed-in users.
--
-- Why: newer Supabase projects no longer grant table privileges to the API roles by default.
-- Without these grants every signed-in request is refused before RLS is even consulted, so the
-- admin could not read or write the gallery (found by supabase/tests/security_checks.sql on the
-- real project, checks 44 to 51).
--
-- Safe because RLS (0001_init.sql) still decides row by row: these grants only let the request
-- reach the policies. Signed-out visitors (anon) stay without any privilege.
-- public.admins gets no grant on purpose: the app must never read or write it.

grant select, insert, update, delete on public.gallery, public.works, public.viewers, public.invites to authenticated;
revoke all on public.admins from authenticated;
