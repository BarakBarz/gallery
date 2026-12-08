-- Virtual Gallery: initial schema, access control and storage policies.
-- Run in the Supabase SQL editor (or via `supabase db push`). Idempotent where practical.
-- DRAFT: written without access to a live Supabase project. Test every policy
-- with the checks listed in SPEC.md section 9 before trusting it.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- tables

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- Approved viewers, keyed by verified email (always lower-case).
create table if not exists public.viewers (
  email      text primary key check (email = lower(email)),
  added_via  uuid,
  created_at timestamptz not null default now(),
  revoked    boolean not null default false
);

-- Invite links. Only the SHA-256 hash of the token is stored.
create table if not exists public.invites (
  id          uuid primary key default gen_random_uuid(),
  token_hash  text not null unique,
  label       text,
  expires_at  timestamptz not null,
  max_uses    int not null default 5 check (max_uses between 1 and 100),
  uses        int not null default 0 check (uses >= 0),
  revoked     boolean not null default false,
  created_at  timestamptz not null default now()
);

-- One row holding the whole gallery state (layout, hung artworks, pedestals).
-- Same JSON shapes as the client state S.L, S.a, S.p. Single admin, so no merge logic.
create table if not exists public.gallery (
  id         int primary key default 1 check (id = 1),
  layout     jsonb not null,
  artworks   jsonb not null default '[]'::jsonb,
  pedestals  jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- Library of uploaded works. id is the client-generated id used by artworks/pedestals.
create table if not exists public.works (
  id         text primary key,
  name       text not null default '',
  year       text not null default '',
  kind       text not null check (kind in ('image', 'model')),
  path       text not null,          -- object path inside bucket "gallery"
  thumb_path text,                   -- images only
  ratio      numeric,                -- width / height, images only
  bytes      bigint,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------- helper functions

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.admins a where a.user_id = (select auth.uid()))
$$;

create or replace function public.is_viewer()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.viewers v
    where v.email = lower(coalesce((select auth.jwt()) ->> 'email', ''))
      and not v.revoked
  )
$$;

-- 'admin' | 'viewer' | 'none', for the client to choose which screen to show.
create or replace function public.my_role()
returns text
language sql stable security definer
set search_path = ''
as $$
  select case when public.is_admin() then 'admin'
              when public.is_viewer() then 'viewer'
              else 'none' end
$$;

-- Redeem an invite token for the signed-in user's verified email.
-- Returns true when the caller is (now) an approved viewer.
create or replace function public.redeem_invite(p_token text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_email text := lower(coalesce((select auth.jwt()) ->> 'email', ''));
  v_inv   public.invites%rowtype;
begin
  if v_email = '' or p_token is null or length(p_token) < 20 then
    return false;
  end if;

  select * into v_inv
  from public.invites
  where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
  for update;

  if not found or v_inv.revoked or v_inv.expires_at < now() then
    return false;
  end if;

  -- Already approved: nothing to consume.
  if exists (select 1 from public.viewers where email = v_email and not revoked) then
    return true;
  end if;

  if v_inv.uses >= v_inv.max_uses then
    return false;
  end if;

  insert into public.viewers (email, added_via)
  values (v_email, v_inv.id)
  on conflict (email) do update set revoked = false, added_via = excluded.added_via;

  update public.invites set uses = uses + 1 where id = v_inv.id;
  return true;
end;
$$;

revoke all on function public.is_admin()            from public, anon;
revoke all on function public.is_viewer()           from public, anon;
revoke all on function public.my_role()             from public, anon;
revoke all on function public.redeem_invite(text)   from public, anon;
grant execute on function public.is_admin()          to authenticated;
grant execute on function public.is_viewer()         to authenticated;
grant execute on function public.my_role()           to authenticated;
grant execute on function public.redeem_invite(text) to authenticated;

-- ------------------------------------------------------------ row security

alter table public.admins  enable row level security;   -- no policies: unreachable from the API
alter table public.viewers enable row level security;
alter table public.invites enable row level security;
alter table public.gallery enable row level security;
alter table public.works   enable row level security;

drop policy if exists viewers_admin_all on public.viewers;
create policy viewers_admin_all on public.viewers
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists invites_admin_all on public.invites;
create policy invites_admin_all on public.invites
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists gallery_read on public.gallery;
create policy gallery_read on public.gallery
  for select to authenticated
  using (public.is_admin() or public.is_viewer());

drop policy if exists gallery_write on public.gallery;
create policy gallery_write on public.gallery
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists works_read on public.works;
create policy works_read on public.works
  for select to authenticated
  using (public.is_admin() or public.is_viewer());

drop policy if exists works_write on public.works;
create policy works_write on public.works
  for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Table privileges: signed-out visitors get nothing.
revoke all on public.admins, public.viewers, public.invites, public.gallery, public.works from anon;

-- ----------------------------------------------------------------- storage

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'gallery', 'gallery', false, 30 * 1024 * 1024,
  array['image/jpeg', 'image/webp', 'image/png', 'model/gltf-binary', 'application/octet-stream']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists gallery_obj_read on storage.objects;
create policy gallery_obj_read on storage.objects
  for select to authenticated
  using (bucket_id = 'gallery' and (public.is_admin() or public.is_viewer()));

drop policy if exists gallery_obj_insert on storage.objects;
create policy gallery_obj_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'gallery' and public.is_admin());

drop policy if exists gallery_obj_update on storage.objects;
create policy gallery_obj_update on storage.objects
  for update to authenticated
  using (bucket_id = 'gallery' and public.is_admin())
  with check (bucket_id = 'gallery' and public.is_admin());

drop policy if exists gallery_obj_delete on storage.objects;
create policy gallery_obj_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'gallery' and public.is_admin());

-- ------------------------------------------------------- admin bootstrap
-- After the owner signs in with Google ONCE, run this in the SQL editor
-- (replace the email). Nothing in the app can grant admin.
--
--   insert into public.admins (user_id)
--   select id from auth.users where email = 'OWNER@example.com';
