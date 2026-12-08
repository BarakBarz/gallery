-- Virtual Gallery: initial schema, access control and storage policies.
-- Run in the Supabase SQL editor (or via `supabase db push`). Idempotent where practical.
-- Tested before first use against a local stand-in (supabase/tests/supabase_stub.sql) with
-- supabase/tests/security_checks.sql; run that check file again in the real project after applying.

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

-- ------------------------------------------------------------- comments
-- Kept next to the schema so the rule behind each object is visible in the Supabase dashboard.

comment on table public.admins is 'Owner accounts. Granted only by SQL in the Supabase console; RLS on with no policies, so the app can neither read nor write it.';
comment on column public.admins.user_id is 'auth.users id of an admin.';
comment on table public.viewers is 'Approved viewers, matched on the verified, lower-case email in the JWT. Admin only.';
comment on column public.viewers.email is 'Lower-case email; the check constraint keeps it that way so matching is exact.';
comment on column public.viewers.added_via is 'Invite that admitted (or re-admitted) this viewer. Informational; no foreign key so deleting an invite keeps the viewer.';
comment on column public.viewers.revoked is 'True when the admin removed this viewer. Only a new valid invite sets it back to false.';
comment on table public.invites is 'Invite links. Only the SHA-256 hash of the token is stored; the token itself exists only in the link. Admin only.';
comment on column public.invites.token_hash is 'Hex SHA-256 of the token text from the #invite= fragment.';
comment on column public.invites.uses is 'How many distinct people this link admitted; never exceeds max_uses.';
comment on table public.gallery is 'The whole gallery state in one row (id = 1): layout, hung artworks, pedestals. Same JSON shapes as the client state. Read: admin or viewer. Write: admin.';
comment on column public.gallery.layout is 'Client state.L: {rooms[], doors[]}.';
comment on column public.gallery.artworks is 'Client state.a: hung artworks.';
comment on column public.gallery.pedestals is 'Client state.p: pedestals with models.';
comment on table public.works is 'Library of uploaded works. Read: admin or viewer. Write: admin.';
comment on column public.works.id is 'Client-generated id, the same one used by artworks (w) and pedestals (m).';
comment on column public.works.path is 'Object path inside the private bucket "gallery", immutable (works/<id>/<contenthash>.<ext>).';
comment on column public.works.thumb_path is 'Path of the 400 px thumbnail; images only.';
comment on column public.works.ratio is 'Width / height of the image; images only.';
comment on column public.works.bytes is 'Stored size, for the egress and storage budget.';

comment on function public.is_admin() is 'True when the caller''s auth.uid() is in public.admins. Security definer so policies can use it without exposing the table.';
comment on function public.is_viewer() is 'True when the caller''s verified JWT email is an approved, non-revoked viewer.';
comment on function public.my_role() is 'admin, viewer or none: tells the client which screen to show. Not a security control by itself; RLS is.';
comment on function public.redeem_invite(text) is 'Turns a valid invite token into viewer access for the caller''s email. Does not consume a use for someone already approved. Returns false and changes nothing for expired, revoked, full or unknown tokens.';

comment on policy viewers_admin_all on public.viewers is 'Only an admin can list, add, remove or restore viewers.';
comment on policy invites_admin_all on public.invites is 'Only an admin can create, list or revoke invites.';
comment on policy gallery_read on public.gallery is 'Admins and approved viewers can read the gallery.';
comment on policy gallery_write on public.gallery is 'Only an admin can change the gallery.';
comment on policy works_read on public.works is 'Admins and approved viewers can read the works list.';
comment on policy works_write on public.works is 'Only an admin can add, change or delete works.';
comment on policy gallery_obj_read on storage.objects is 'Admins and approved viewers can read files in the gallery bucket (through signed URLs).';
comment on policy gallery_obj_insert on storage.objects is 'Only an admin can upload to the gallery bucket.';
comment on policy gallery_obj_update on storage.objects is 'Only an admin can change files in the gallery bucket.';
comment on policy gallery_obj_delete on storage.objects is 'Only an admin can delete files in the gallery bucket.';

-- ------------------------------------------------------- admin bootstrap
-- After the owner signs in with Google ONCE, run this in the SQL editor
-- (replace the email). Nothing in the app can grant admin.
--
--   insert into public.admins (user_id)
--   select id from auth.users where email = 'OWNER@example.com';
