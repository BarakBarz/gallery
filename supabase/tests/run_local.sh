#!/usr/bin/env bash
# Run every migration and the security checks against a THROWAWAY local Postgres.
# Usage: PGURL=postgres://postgres:postgres@localhost:5432/postgres supabase/tests/run_local.sh
# Never point PGURL at the real Supabase project: this script installs a stand-in for
# Supabase's own schemas (supabase_stub.sql) and adds a fake admin.
# Exits non-zero if any check fails or is skipped. Used by CI (.github/workflows/pages.yml).
set -euo pipefail
cd "$(dirname "$0")/../.."
run() { psql "$PGURL" -v ON_ERROR_STOP=1 -q "$@"; }

run -f supabase/tests/supabase_stub.sql
# Twice, to prove the migrations can be re-run safely (they are idempotent where practical).
for pass in 1 2; do
  for f in supabase/migrations/*.sql; do PGOPTIONS="-c client_min_messages=warning" run -f "$f"; done
done
run -c "insert into auth.users (email) values ('Local-Admin@example.invalid') returning null" >/dev/null
run -c "insert into public.admins (user_id) select id from auth.users where email = 'Local-Admin@example.invalid'"

out=$(run -At -F' | ' -f supabase/tests/security_checks.sql)
echo "$out"
if grep -qE '\| (FAIL|SKIP)$' <<<"$out"; then
  echo "Security checks: FAILED" >&2
  exit 1
fi
echo "Security checks: all $(wc -l <<<"$out") passed"
