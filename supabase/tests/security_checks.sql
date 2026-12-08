-- Security checks 1 to 5 of SPEC.md section 9, run inside the database.
--
-- How to run: Supabase dashboard, SQL Editor, New query, paste this whole file, Run.
-- Run it AFTER every migration (0001, 0002, 0003, 0004, 0005...) and AFTER the admin bootstrap (otherwise the admin rows say SKIP).
-- The result is one table, one row per check, with PASS or FAIL. Nothing is left behind: all
-- test rows are created inside a block that is rolled back at the end.
--
-- How it works: for each check it switches to the role the API would use (anon for signed-out
-- visitors, authenticated for signed-in ones) and sets the JWT claims the API would set
-- (request.jwt.claims), exactly like a real request through PostgREST. So RLS, grants and the
-- helper functions are exercised as they are in production. The identities used are made up
-- (example.invalid addresses), except the admin, which is the first row of public.admins.
--
-- What this does not cover: the HTTP layer itself (signed URLs, the sign-in screens), which is
-- checked from the browser; see supabase/tests/README.md.

create temp table if not exists gallery_check_results (
  n      int,
  spec   text,
  who    text,
  what   text,
  expect text,
  got    text,
  result text
);
truncate gallery_check_results;

do $checks$
declare
  -- Fixture identities. Emails end in .invalid so they can never belong to a real person.
  c_stranger text := 'check-stranger@example.invalid';
  c_viewer   text := 'check-viewer@example.invalid';
  c_revoked  text := 'check-revoked@example.invalid';
  c_newcomer text := 'check-newcomer@example.invalid';
  -- Fixture invite tokens (only their hashes go in the table, as in the real flow).
  c_tok_valid   text := 'check-token-valid-000000000000000000000';
  c_tok_expired text := 'check-token-expired-0000000000000000000';
  c_tok_revoked text := 'check-token-revoked-0000000000000000000';
  c_tok_full    text := 'check-token-full-000000000000000000000';
  c_tok_restore text := 'check-token-restore-0000000000000000000';
  c_tok_unknown text := 'check-token-unknown-0000000000000000000';

  v_admin_id    uuid;
  v_admin_email text;
  v_cases       text[][];
  v_results     text[][] := '{}';
  v_claims      text;
  v_role        text;
  v_got         text;
  v_err         text;
  v_pass        boolean;
  i             int;

  -- Hash exactly like the app and redeem_invite do: hex SHA-256 of the token text.
  h_valid   text := encode(extensions.digest(c_tok_valid, 'sha256'), 'hex');
  h_expired text := encode(extensions.digest(c_tok_expired, 'sha256'), 'hex');
  h_revoked text := encode(extensions.digest(c_tok_revoked, 'sha256'), 'hex');
  h_full    text := encode(extensions.digest(c_tok_full, 'sha256'), 'hex');
  h_restore text := encode(extensions.digest(c_tok_restore, 'sha256'), 'hex');
begin
  select a.user_id, lower(u.email) into v_admin_id, v_admin_email
  from public.admins a join auth.users u on u.id = a.user_id
  limit 1;

  begin -- everything in this block is rolled back at the end
    -- ---------------------------------------------------------------- fixtures
    insert into public.gallery (id, layout) values (1, '{"rooms":[],"doors":[]}') on conflict (id) do nothing;
    insert into public.works (id, kind, path) values ('zz-check-work', 'image', 'works/zz-check-work/x.webp');
    insert into public.viewers (email) values (c_viewer);
    insert into public.viewers (email, revoked) values (c_revoked, true);
    insert into public.invites (token_hash, label, expires_at, max_uses, uses, revoked) values
      (h_valid,   'check valid',   now() + interval '1 day', 5, 0, false),
      (h_expired, 'check expired', now() - interval '1 hour', 5, 0, false),
      (h_revoked, 'check revoked', now() + interval '1 day', 5, 0, true),
      (h_full,    'check full',    now() + interval '1 day', 1, 1, false),
      (h_restore, 'check restore', now() + interval '1 day', 5, 0, false);
    insert into storage.objects (bucket_id, name) values ('gallery', 'zz-check/file.webp');

    -- ------------------------------------------------------------------ cases
    -- {spec check, who, description, SQL returning one value, expectation}
    -- Expectations: a literal value; '>=1'; 'error' (must be refused); 'error|0' (refused or no rows).
    v_cases := array[
      -- 1. Signed out
      ['1', 'anon', 'read gallery',        'select count(*) from public.gallery', 'error|0'],
      ['1', 'anon', 'read works',          'select count(*) from public.works', 'error|0'],
      ['1', 'anon', 'read viewers',        'select count(*) from public.viewers', 'error|0'],
      ['1', 'anon', 'read invites',        'select count(*) from public.invites', 'error|0'],
      ['1', 'anon', 'read admins',         'select count(*) from public.admins', 'error|0'],
      ['1', 'anon', 'read storage files',  'select count(*) from storage.objects where bucket_id = ''gallery''', 'error|0'],
      ['1', 'anon', 'call my_role',        'select public.my_role()', 'error'],
      ['1', 'anon', 'call redeem_invite',  format('select public.redeem_invite(%L)', c_tok_valid), 'error'],
      ['1', 'anon', 'call redeem_invite_status', format('select public.redeem_invite_status(%L)', c_tok_valid), 'error'],
      ['1', 'anon', 'write gallery',       'with x as (update public.gallery set updated_at = now() returning 1) select count(*) from x', 'error|0'],
      ['1', 'anon', 'keep-alive answers true (and nothing else)', 'select public.keepalive()', 'true'],
      ['1', 'anon', 'keep-alive is the only function anon may call', $q$select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')$q$, 'keepalive'],
      -- 2. Signed in, not approved
      ['2', 'stranger', 'my_role is none',      'select public.my_role()', 'none'],
      ['2', 'stranger', 'read gallery',         'select count(*) from public.gallery', '0'],
      ['2', 'stranger', 'read works',           'select count(*) from public.works', '0'],
      ['2', 'stranger', 'read viewers',         'select count(*) from public.viewers', '0'],
      ['2', 'stranger', 'read invites',         'select count(*) from public.invites', '0'],
      ['2', 'stranger', 'read admins',          'select count(*) from public.admins', 'error|0'],
      ['2', 'stranger', 'read storage files',   'select count(*) from storage.objects where bucket_id = ''gallery''', '0'],
      ['2', 'stranger', 'insert works',         'with x as (insert into public.works (id, kind, path) values (''zz-x'', ''image'', ''x'') returning 1) select count(*) from x', 'error'],
      ['2', 'stranger', 'update gallery',       'with x as (update public.gallery set updated_at = now() returning 1) select count(*) from x', 'error|0'],
      ['2', 'stranger', 'add self as viewer',   format('with x as (insert into public.viewers (email) values (%L) returning 1) select count(*) from x', c_stranger), 'error'],
      ['2', 'stranger', 'create an invite',     'with x as (insert into public.invites (token_hash, expires_at) values (''zz'', now() + interval ''1 day'') returning 1) select count(*) from x', 'error'],
      ['2', 'stranger', 'make self admin',      'with x as (insert into public.admins (user_id) select (auth.jwt() ->> ''sub'')::uuid returning 1) select count(*) from x', 'error'],
      ['2', 'stranger', 'upload a file',        'with x as (insert into storage.objects (bucket_id, name) values (''gallery'', ''zz-check/evil.webp'') returning 1) select count(*) from x', 'error'],
      ['2', 'revoked',  'removed viewer: my_role is none', 'select public.my_role()', 'none'],
      ['2', 'revoked',  'removed viewer: read gallery',    'select count(*) from public.gallery', '0'],
      -- 3. Approved viewer
      ['3', 'viewer', 'my_role is viewer',      'select public.my_role()', 'viewer'],
      ['3', 'viewer', 'read gallery',           'select count(*) from public.gallery', '1'],
      ['3', 'viewer', 'read works',             'select count(*) from public.works', '>=1'],
      ['3', 'viewer', 'read storage files',     'select count(*) from storage.objects where bucket_id = ''gallery''', '>=1'],
      ['3', 'viewer', 'read viewers',           'select count(*) from public.viewers', '0'],
      ['3', 'viewer', 'read invites',           'select count(*) from public.invites', '0'],
      ['3', 'viewer', 'insert gallery',         'with x as (insert into public.gallery (id, layout) values (1, ''{}'') on conflict (id) do update set layout = ''{}'' returning 1) select count(*) from x', 'error'],
      ['3', 'viewer', 'update gallery',         'with x as (update public.gallery set layout = ''{}'' returning 1) select count(*) from x', 'error|0'],
      ['3', 'viewer', 'delete gallery',         'with x as (delete from public.gallery returning 1) select count(*) from x', 'error|0'],
      ['3', 'viewer', 'insert works',           'with x as (insert into public.works (id, kind, path) values (''zz-x'', ''image'', ''x'') returning 1) select count(*) from x', 'error'],
      ['3', 'viewer', 'update works',           'with x as (update public.works set name = ''x'' returning 1) select count(*) from x', 'error|0'],
      ['3', 'viewer', 'delete works',           'with x as (delete from public.works returning 1) select count(*) from x', 'error|0'],
      ['3', 'viewer', 'create an invite',       'with x as (insert into public.invites (token_hash, expires_at) values (''zz'', now() + interval ''1 day'') returning 1) select count(*) from x', 'error'],
      ['3', 'viewer', 'upload a file',          'with x as (insert into storage.objects (bucket_id, name) values (''gallery'', ''zz-check/evil.webp'') returning 1) select count(*) from x', 'error'],
      ['3', 'viewer', 'change a file',          'with x as (update storage.objects set name = ''zz-check/moved'' where bucket_id = ''gallery'' returning 1) select count(*) from x', 'error|0'],
      ['3', 'viewer', 'delete a file',          'with x as (delete from storage.objects where bucket_id = ''gallery'' returning 1) select count(*) from x', 'error|0'],
      ['3', 'viewer', 'remove another viewer',  format('with x as (update public.viewers set revoked = true where email = %L returning 1) select count(*) from x', c_revoked), 'error|0'],
      ['3', 'viewer', 'revoke an invite',       'with x as (update public.invites set revoked = true returning 1) select count(*) from x', 'error|0'],
      ['3', 'viewer', 'make self admin',        'with x as (insert into public.admins (user_id) select (auth.jwt() ->> ''sub'')::uuid returning 1) select count(*) from x', 'error'],
      ['3', 'viewer-upper', 'upper-case email in token still matches', 'select public.my_role()', 'viewer'],
      -- 4. Admin
      ['4', 'admin', 'my_role is admin',        'select public.my_role()', 'admin'],
      ['4', 'admin', 'read gallery',            'select count(*) from public.gallery', '1'],
      ['4', 'admin', 'read works',              'select count(*) from public.works', '>=1'],
      ['4', 'admin', 'read viewers',            'select count(*) from public.viewers', '>=1'],
      ['4', 'admin', 'read invites',            'select count(*) from public.invites', '>=1'],
      ['4', 'admin', 'update gallery',          'with x as (update public.gallery set updated_at = now() returning 1) select count(*) from x', '1'],
      ['4', 'admin', 'insert works',            'with x as (insert into public.works (id, kind, path) values (''zz-check-2'', ''model'', ''x'') returning 1) select count(*) from x', '1'],
      ['4', 'admin', 'create an invite',        'with x as (insert into public.invites (token_hash, expires_at) values (''zz-check-hash'', now() + interval ''1 day'') returning 1) select count(*) from x', '1'],
      ['4', 'admin', 'new invite lives 24 hours by the database clock', 'with x as (insert into public.invites (token_hash) values (''zz-check-default'') returning expires_at) select (expires_at between now() + interval ''23 hours 59 minutes'' and now() + interval ''24 hours 1 minute'')::text from x', 'true'],
      ['4', 'admin', 'revoke an invite',        format('with x as (update public.invites set revoked = true where token_hash = %L returning 1) select count(*) from x', 'zz-check-hash'), '1'],
      ['4', 'admin', 'remove a viewer',         format('with x as (update public.viewers set revoked = true where email = %L returning 1) select count(*) from x', c_viewer), '1'],
      ['4', 'admin', 'read storage files',      'select count(*) from storage.objects where bucket_id = ''gallery''', '>=1'],
      ['4', 'admin', 'upload a file',           'with x as (insert into storage.objects (bucket_id, name) values (''gallery'', ''zz-check/admin.webp'') returning 1) select count(*) from x', '1'],
      ['4', 'admin', 'database stamps updated_at, client value ignored', 'with x as (update public.gallery set updated_at = ''2000-01-01'' returning updated_at) select (updated_at > ''2001-01-01'')::text from x', 'true'],
      ['4', 'admin', 'write based on an old updated_at changes nothing', 'with x as (update public.gallery set layout = layout where updated_at = ''2000-01-01'' returning 1) select count(*) from x', '0'],
      ['4', 'admin', 'cannot grant admin (table closed to the app)', 'with x as (insert into public.admins (user_id) values (gen_random_uuid()) returning 1) select count(*) from x', 'error'],
      -- 5. redeem_invite
      ['5', 'newcomer', 'unknown token',        format('select public.redeem_invite(%L)', c_tok_unknown), 'false'],
      ['5', 'newcomer', 'short token',          'select public.redeem_invite(''abc'')', 'false'],
      ['5', 'newcomer', 'expired token',        format('select public.redeem_invite(%L)', c_tok_expired), 'false'],
      ['5', 'newcomer', 'revoked token',        format('select public.redeem_invite(%L)', c_tok_revoked), 'false'],
      ['5', 'newcomer', 'full token',           format('select public.redeem_invite(%L)', c_tok_full), 'false'],
      ['5', 'newcomer', 'reason: unknown token',  format('select public.redeem_invite_status(%L)', c_tok_unknown), 'invalid'],
      ['5', 'newcomer', 'reason: short token',    'select public.redeem_invite_status(''abc'')', 'invalid'],
      ['5', 'newcomer', 'reason: expired token',  format('select public.redeem_invite_status(%L)', c_tok_expired), 'expired'],
      ['5', 'newcomer', 'reason: revoked token',  format('select public.redeem_invite_status(%L)', c_tok_revoked), 'revoked'],
      ['5', 'newcomer', 'reason: full token',     format('select public.redeem_invite_status(%L)', c_tok_full), 'full'],
      ['5', 'newcomer', 'still no access after failures', 'select public.my_role()', 'none'],
      ['5', 'newcomer', 'valid token',          format('select public.redeem_invite(%L)', c_tok_valid), 'true'],
      ['5', 'newcomer', 'now a viewer',         'select public.my_role()', 'viewer'],
      ['5', 'newcomer', 'same person again',    format('select public.redeem_invite(%L)', c_tok_valid), 'true'],
      ['5', 'newcomer', 'now approved, full token: ok, nothing consumed', format('select public.redeem_invite_status(%L)', c_tok_full), 'ok'],
      ['5', 'owner-db', 'one use consumed, not two', format('select uses from public.invites where token_hash = %L', h_valid), '1'],
      ['5', 'owner-db', 'failed tries changed nothing', format('select sum(uses) from public.invites where token_hash in (%L, %L, %L)', h_expired, h_revoked, h_full), '1'],
      ['5', 'revoked',  'removed viewer + expired token stays removed', format('select public.redeem_invite_status(%L)', c_tok_expired), 'expired'],
      ['5', 'revoked',  'removed viewer + new valid token', format('select public.redeem_invite(%L)', c_tok_restore), 'true'],
      ['5', 'revoked',  'removed viewer is restored', 'select public.my_role()', 'viewer'],
      ['5', 'owner-db', 'full token still at its limit', format('select uses from public.invites where token_hash = %L', h_full), '1'],
      ['5', 'no-email', 'signed in without an email', format('select public.redeem_invite_status(%L)', c_tok_valid), 'no_email']
    ];

    for i in 1 .. array_length(v_cases, 1) loop
      v_got := null;
      v_err := null;
      v_role := 'authenticated';
      v_claims := null;
      case v_cases[i][2]
        when 'anon'         then v_role := 'anon'; v_claims := '{"role":"anon"}';
        when 'stranger'     then v_claims := json_build_object('sub', gen_random_uuid(), 'email', c_stranger, 'role', 'authenticated')::text;
        when 'viewer'       then v_claims := json_build_object('sub', gen_random_uuid(), 'email', c_viewer, 'role', 'authenticated')::text;
        when 'viewer-upper' then v_claims := json_build_object('sub', gen_random_uuid(), 'email', upper(c_viewer), 'role', 'authenticated')::text;
        when 'revoked'      then v_claims := json_build_object('sub', gen_random_uuid(), 'email', c_revoked, 'role', 'authenticated')::text;
        when 'newcomer'     then v_claims := json_build_object('sub', gen_random_uuid(), 'email', c_newcomer, 'role', 'authenticated')::text;
        when 'admin'        then v_claims := json_build_object('sub', v_admin_id, 'email', v_admin_email, 'role', 'authenticated')::text;
        when 'no-email'     then v_claims := json_build_object('sub', gen_random_uuid(), 'role', 'authenticated')::text;
        when 'owner-db'     then v_role := null; -- read the true state, as the database owner
      end case;

      if v_cases[i][2] = 'admin' and v_admin_id is null then
        v_results := v_results || array[[v_cases[i][1], v_cases[i][2], v_cases[i][3], v_cases[i][5], 'no admin yet', 'SKIP']];
        continue;
      end if;

      begin -- one sub-transaction per case: a refused statement undoes only itself
        if v_role is not null then
          perform set_config('request.jwt.claims', v_claims, true);
          execute format('set local role %I', v_role);
        end if;
        execute v_cases[i][4] into v_got;
        reset role;
      exception when others then
        v_err := sqlerrm;
      end;
      reset role; -- back to the owner before recording, whatever happened

      v_pass := case
        when v_cases[i][5] = 'error'   then v_err is not null
        when v_cases[i][5] = 'error|0' then v_err is not null or v_got = '0'
        when v_cases[i][5] = '>=1'     then v_err is null and v_got::numeric >= 1
        else v_err is null and v_got = v_cases[i][5]
      end;
      v_results := v_results || array[[
        v_cases[i][1], v_cases[i][2], v_cases[i][3], v_cases[i][5],
        coalesce(v_got, 'refused: ' || v_err), case when v_pass then 'PASS' else 'FAIL' end
      ]];
    end loop;

    raise exception using errcode = 'P0001', message = 'gallery-checks-rollback';
  exception when others then
    if sqlerrm <> 'gallery-checks-rollback' then raise; end if;
  end;

  -- Outside the rolled-back block, so the results survive.
  for i in 1 .. array_length(v_results, 1) loop
    insert into gallery_check_results values (
      i, v_results[i][1], v_results[i][2], v_results[i][3], v_results[i][4], v_results[i][5], v_results[i][6]
    );
  end loop;
end
$checks$;

select n, spec as "check", who, what, expect, got, result
from gallery_check_results
order by (result = 'PASS'), n;
