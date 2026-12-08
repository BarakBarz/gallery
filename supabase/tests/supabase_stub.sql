-- Minimal stand-in for the parts of a Supabase database that our migration and checks touch.
-- FOR LOCAL TESTING ONLY, on a throwaway Postgres. Never run this in the real Supabase project:
-- there these schemas, roles and functions already exist and are owned by Supabase.
--
-- It mimics: the anon / authenticated / service_role roles, the default grants Supabase gives
-- them on the public schema, auth.users, auth.uid(), auth.jwt(), storage.buckets and
-- storage.objects (with RLS on). See supabase/tests/README.md for how it is used.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists extensions;
create schema if not exists auth;
create schema if not exists storage;
grant usage on schema public, extensions, auth, storage to anon, authenticated, service_role;

-- No default grants on new tables in public, like newer Supabase projects: the migrations must
-- grant what the app needs explicitly (0002_api_grants.sql). Older projects did grant everything
-- by default; the checks accept both where it makes no difference (refused, or zero rows).

create table if not exists auth.users (
  id    uuid primary key default gen_random_uuid(),
  email text
);

-- Same definitions as Supabase: read the claims PostgREST puts in request.jwt.claims.
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')
  )::jsonb
$$;

create table if not exists storage.buckets (
  id                 text primary key,
  name               text not null,
  public             boolean default false,
  file_size_limit    bigint,
  allowed_mime_types text[]
);

create table if not exists storage.objects (
  id        uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name      text,
  owner     uuid
);
alter table storage.objects enable row level security;
grant all on storage.objects to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;
