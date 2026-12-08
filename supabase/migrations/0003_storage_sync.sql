-- Virtual Gallery: what Phase 3 (cloud storage and sync) needs from the database.
--
-- 1. gallery.v: version of the saved JSON shape, so the app can upgrade old rows (docs/DATA-MODEL.md).
-- 2. gallery.updated_at is set by the database on every write, never by the client. The app sends
--    back the value it last saw and writes only if it still matches, so two devices of the owner
--    cannot silently overwrite each other (docs/DECISIONS.md ADR-018).
-- 3. works.thumb_bytes: size of the thumbnail, so the app can show what a first visit downloads.
--
-- No new table, so no new RLS policy: gallery and works keep the rules of 0001_init.sql.
-- Idempotent: safe to run more than once.

alter table public.gallery add column if not exists v int not null default 1;
alter table public.works add column if not exists thumb_bytes bigint;

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- clock_timestamp, not now(): two writes in one transaction still get different values.
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

-- A trigger function cannot be called through the API, but nobody needs to call it directly either.
revoke all on function public.touch_updated_at() from public, anon, authenticated;

drop trigger if exists gallery_touch_updated_at on public.gallery;
create trigger gallery_touch_updated_at
  before insert or update on public.gallery
  for each row execute function public.touch_updated_at();

comment on column public.gallery.v is 'Version of the JSON shape in layout, artworks and pedestals. 1 = the shape of docs/DATA-MODEL.md at Phase 3.';
comment on column public.gallery.updated_at is 'Set by the trigger gallery_touch_updated_at on every write. The app writes only where it still matches the value it loaded, to detect a change from another device.';
comment on column public.works.thumb_bytes is 'Stored size of the thumbnail (images only), for the download budget shown to the owner.';
comment on function public.touch_updated_at() is 'Trigger: stamps gallery.updated_at with the database clock, so a client cannot set or fake it.';
comment on trigger gallery_touch_updated_at on public.gallery is 'Keeps updated_at in the database''s hands; see touch_updated_at().';
