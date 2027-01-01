#!/usr/bin/env bash
# Runs the Supabase migrations and the security tests on a throwaway local PostgreSQL.
#
#   npm run db:test              # temporary cluster, removed afterwards
#   DATABASE_URL=postgres://... npm run db:test   # an existing empty database (e.g. `supabase start`)
#
# With DATABASE_URL set to a Supabase local stack (`supabase db reset` first), the shim is skipped,
# because Supabase already has auth, storage and the API roles.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MIGRATIONS="$ROOT/supabase/migrations"
TESTS="$ROOT/supabase/tests"
PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
PORT="${PGPORT_TEST:-54329}"

run_sql() { # file
  psql "$URL" -v ON_ERROR_STOP=1 -q -X -f "$1"
}

if [[ -n "${DATABASE_URL:-}" ]]; then
  URL="$DATABASE_URL"
  SHIM=0
else
  [[ -x "$PG_BIN/initdb" ]] || { echo "PostgreSQL server binaries not found (set PG_BIN)." >&2; exit 2; }
  WORK="$(mktemp -d)"
  AS=()
  if [[ "$(id -u)" == "0" ]]; then
    chown postgres "$WORK"
    AS=(runuser -u postgres --)
  fi
  cleanup() { "${AS[@]}" "$PG_BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
  trap cleanup EXIT
  "${AS[@]}" "$PG_BIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
  "${AS[@]}" "$PG_BIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
  URL="postgresql://postgres@/postgres?host=$WORK&port=$PORT"
  SHIM=1
fi

echo "Database: ${DATABASE_URL:+external}${DATABASE_URL:-temporary local PostgreSQL ($("$PG_BIN/postgres" --version))}"
if [[ "$SHIM" == 1 ]]; then
  run_sql "$ROOT/supabase/local/supabase-shim.sql"
fi
for f in "$MIGRATIONS"/*.sql; do
  echo "  migrate $(basename "$f")"
  run_sql "$f"
done
echo "  seed    course_content.sql"
run_sql "$ROOT/supabase/seed/course_content.sql"
echo "  verify  verify_phase8.sql"
BAD="$(psql "$URL" -X -t -A -F "|" -f "$ROOT/supabase/seed/verify_phase8.sql" | grep -vc "|OK$" || true)"
if [[ "$BAD" != "0" ]]; then echo "    FAILED: verify_phase8 has rows that are not OK"; psql "$URL" -X -f "$ROOT/supabase/seed/verify_phase8.sql"; exit 1; fi
for v in "$ROOT"/supabase/verify/*.sql; do
  echo "  verify  $(basename "$v")"
  # "TO DO" is a step for the live project only (a platform administrator, a running worker), not a fault.
  BAD="$(psql "$URL" -X -t -A -F "|" -f "$v" | grep -vc "|OK$\||TO DO$" || true)"
  if [[ "$BAD" != "0" ]]; then echo "    FAILED: $(basename "$v") has rows that are not OK"; psql "$URL" -X -f "$v"; exit 1; fi
done
status=0
for f in "$TESTS"/*.sql; do
  echo "  test    $(basename "$f")"
  if ! psql "$URL" -v ON_ERROR_STOP=1 -q -X -t -A -o /dev/null -f "$f" 2>&1 | sed -E 's/^psql:[^ ]+ (NOTICE|ERROR):  /\1 /; s/^NOTICE //; s/^/    /'; then status=1; echo "    FAILED"; fi
done
if [[ "${GEN_TYPES:-0}" == 1 ]]; then
  node "$ROOT/scripts/db/gen-types.mjs" "$URL"
fi
exit $status
