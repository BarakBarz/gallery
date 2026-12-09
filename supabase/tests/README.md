# Database tests

| File | What it is | Where it runs |
|---|---|---|
| `security_checks.sql` | Checks 1 to 5 of SPEC.md section 9: signed out (including that `keepalive()` is the only function a signed-out caller may run), signed in but not approved, removed viewer, approved viewer, admin, and every `redeem_invite` and `redeem_invite_status` case (each refusal reason, no use spent by someone already approved, a removed viewer restored only by a valid link, the 24-hour default expiry). One result row per check. Leaves nothing behind (all test rows are rolled back). | The real project (SQL editor) and CI |
| `supabase_stub.sql` | A tiny stand-in for Supabase's own `auth` and `storage` schemas and API roles, so the migrations can run on plain Postgres. Like newer Supabase projects, it gives the API roles no table rights by default. | Local and CI only. **Never in the real project.** |
| `run_local.sh` | Stub, all migrations (twice, to prove they can be re-run), a fake admin, then the checks. Fails on any FAIL or SKIP. | Local and CI only (`PGURL` must be a throwaway database) |

## In the real project (the owner)
1. Supabase dashboard, SQL Editor, New query.
2. Paste the whole of `security_checks.sql`, Run.
3. Every row must say `PASS`. Failures are listed first. If the admin rows say `SKIP`, the admin bootstrap has not run yet.

Run it after every migration. The checks impersonate the `anon` and `authenticated` roles with made-up `example.invalid` emails, the same way the API does (docs/DECISIONS.md ADR-014); the only real identity used is the first admin, read-only.

## Locally
```
PGURL=postgresql://postgres:postgres@localhost:5432/postgres supabase/tests/run_local.sh
```
Use an empty, throwaway database (for example `docker run --rm -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16`).
