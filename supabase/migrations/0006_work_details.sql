-- Virtual Gallery: date and description of a work (menus stage 3, SPEC.md section 10, Phase 10).
--
-- 1. works.made_on: the day the work was made, optional. The plaque still shows works.year.
-- 2. works.description: a few words about the work, shown when it is opened. At most 1000
--    characters, so a row stays small (the works list is read on every visit).
--
-- No new table, so no new RLS policy: works keeps the rules of 0001_init.sql (read: admin or
-- viewer, write: admin). Both columns have safe defaults, so the app from before this migration
-- keeps working. Idempotent: safe to run more than once.

alter table public.works add column if not exists made_on date;
alter table public.works add column if not exists description text not null default '';

alter table public.works drop constraint if exists works_description_length;
alter table public.works add constraint works_description_length check (char_length(description) <= 1000);

comment on column public.works.made_on is 'Day the work was made (optional). Client Work.dt as YYYY-MM-DD.';
comment on column public.works.description is 'Free text about the work, at most 1000 characters. Client Work.ds.';
comment on constraint works_description_length on public.works is 'Keeps every description at most 1000 characters, so the works list stays small to download.';
