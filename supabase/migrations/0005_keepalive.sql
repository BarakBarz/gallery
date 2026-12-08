-- Virtual Gallery: what Phase 5 (hardening) needs from the database.
--
-- keepalive(): a function the scheduled GitHub workflow .github/workflows/keepalive.yml calls every
-- three days, signed out, so the free Supabase project is not paused after a week without use
-- (SPEC.md section 7). It runs a real query in the database, which is what counts as activity, and
-- it answers only `true`: it reads no table, so it reveals nothing about the gallery or who is in it.
--
-- This is the one function anon may call (docs/DECISIONS.md ADR-025). Every other function stays
-- closed to signed-out callers, and the tables keep their RLS policies.
--
-- Idempotent: safe to run more than once.

create or replace function public.keepalive()
returns boolean
language sql stable security invoker
set search_path = ''
as $$
  select true
$$;

revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;

comment on function public.keepalive() is 'Answers true and touches no table. Called signed out every three days by the keep-alive workflow so the free project is not paused for inactivity. The only function anon may execute (ADR-025).';
