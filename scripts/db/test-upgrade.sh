#!/usr/bin/env bash
# Rehearses the production upgrade on a throwaway local PostgreSQL: a database at migration 22 with students' data in it gets
# migrations 23 and 24, then both are rolled back and applied again. The data has to stay the same at every step.
#
#   npm run db:test-upgrade
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
S="$ROOT/supabase"
PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[[ -x "$PG_BIN/initdb" ]] || { echo "PostgreSQL server binaries not found (set PG_BIN)." >&2; exit 2; }
WORK="$(mktemp -d)"
AS=()
if [[ "$(id -u)" == "0" ]]; then chown postgres "$WORK"; AS=(runuser -u postgres --); fi
cleanup() { "${AS[@]}" "$PG_BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
"${AS[@]}" "$PG_BIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${AS[@]}" "$PG_BIN/pg_ctl" -D "$WORK/data" -o "-p 54331 -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
URL="postgresql://postgres@/postgres?host=$WORK&port=54331"
run() { psql "$URL" -v ON_ERROR_STOP=1 -q -X -f "$1" >/dev/null; }
print() { psql "$URL" -v ON_ERROR_STOP=1 -X -t -A -f "$S/rollback/chip_lab_data_fingerprint.sql"; }
same() { if [[ "$(print)" == "$BEFORE" ]]; then echo "ok - $1: every design, version, run and file is unchanged"; else echo "FAILED - $1: the data changed"; diff <(echo "$BEFORE") <(print) || true; exit 1; fi; }
verify() { if psql "$URL" -X -t -A -F "|" -f "$S/verify/$1" | grep -qv "|OK$"; then echo "FAILED - $1"; exit 1; else echo "ok - $1"; fi; }
record() { # what the run says, as a student
  psql "$URL" -v ON_ERROR_STOP=1 -X -q -t -A >/dev/null <<SQL
begin;
set local role authenticated;
set local request.jwt.claims to '{"sub": "00000000-0000-4000-8000-00000000aa01", "role": "authenticated"}';
select public.chip_lab_record_run((select id from public.chip_lab_designs where client_id = 'd1'), '{"kind": "simulate", "engine": "e", "engine_version": "1", "status": "completed", "verdict": "PASS", "duration_ms": 5}');
select public.chip_lab_save_design((select id from public.chip_lab_designs where client_id = 'd1'), (select revision from public.chip_lab_designs where client_id = 'd1'), 'save', p_files => '{"a.v": "module a; endmodule"}');
rollback;
SQL
  echo "ok - $1: a student can save and record a run"
}

run "$S/local/supabase-shim.sql"
for f in "$S"/migrations/*.sql; do [[ "$(basename "$f")" < "20261222" ]] && run "$f"; done
run "$S/seed/course_content.sql"
psql "$URL" -v ON_ERROR_STOP=1 -X -q >/dev/null <<'SQL'
insert into auth.users (id, email, raw_user_meta_data)
  select ('00000000-0000-4000-8000-00000000aa0' || i)::uuid, 'student' || i || '@example.test', '{}' from generate_series(1, 5) i;
do $$
declare u integer; n integer; me uuid; d uuid;
begin
  for u in 1..5 loop
    me := ('00000000-0000-4000-8000-00000000aa0' || u)::uuid;
    perform set_config('request.jwt.claims', json_build_object('sub', me, 'role', 'authenticated')::text, true);
    for n in 1..6 loop
      insert into public.chip_lab_designs (user_id, client_id, name, files, top_module)
        values (me, 'd' || n, 'Design ' || n, jsonb_build_object('rtl/a.v', 'module a; // ' || repeat(md5(random()::text), 40) || E'\nendmodule', 'tb/a_tb.v', 'module a_tb; endmodule'), 'a') returning id into d;
      perform public.chip_lab_save_design(d, 1, 'save', p_files => jsonb_build_object('rtl/a.v', 'module a; endmodule // ' || md5(random()::text)));
      perform public.chip_lab_record_run(d, jsonb_build_object('kind', 'compile', 'engine', 'e', 'engine_version', '1', 'status', 'success', 'duration_ms', 9, 'files_sha256', repeat('a', 64)));
      perform public.chip_lab_record_run(d, jsonb_build_object('kind', 'simulate', 'engine', 'e', 'engine_version', '1', 'status', 'timeout', 'duration_ms', 15000,
        'assertions', '[{"file": "tb/a_tb.v", "line": 3, "kind": "immediate", "status": "passed", "pass_count": 1}]'::jsonb));
      insert into storage.objects (bucket_id, name, metadata) values ('chip-lab-logs', me || '/' || d || '/' || gen_random_uuid() || '.log', '{"size": 100}');
    end loop;
  end loop;
end $$;
SQL
BEFORE="$(print)"
echo "At migration 22:"; echo "$BEFORE" | cut -d'|' -f1,2 | sed 's/^/  /'
run "$S"/migrations/20261222002300_*.sql; same "migration 23"; verify verify_chip_lab_simulation_studio.sql
run "$S"/migrations/20261223002400_*.sql; same "migration 24"; verify verify_chip_lab_release_hardening.sql; record "migration 24"
# Run twice by mistake, in the SQL Editor's way (the whole file as one transaction) and in both orders.
schema() { "${AS[@]}" "$PG_BIN/pg_dump" -h "$WORK" -p 54331 -U postgres -s postgres | grep -vE '^\\(un)?restrict'; }
SCHEMA="$(schema)"
for again in 20261222002300 20261223002400 20261223002400 20261222002300; do psql "$URL" -v ON_ERROR_STOP=1 -q -X -1 -f "$S"/migrations/${again}_*.sql >/dev/null 2>&1 || { echo "FAILED - $again can't be run again"; exit 1; }; done
[[ "$(schema)" == "$SCHEMA" ]] && echo "ok - running 23 and 24 again changes nothing in the database" || { echo "FAILED - running them again changed the database"; diff <(echo "$SCHEMA") <(schema) | head -40; exit 1; }
same "23 and 24 run again"; verify verify_chip_lab_simulation_studio.sql; verify verify_chip_lab_release_hardening.sql; record "23 and 24 run again"
N="$(psql "$URL" -X -t -A -c "select count(*) from private.chip_lab_job_events")"
[[ "$N" == 60 ]] && echo "ok - the 60 earlier runs are in the job log" || { echo "FAILED - job log has $N earlier runs"; exit 1; }
if run "$S"/rollback/20261222002300_*.sql 2>/dev/null; then echo "FAILED - 23 could be undone before 24"; exit 1; else echo "ok - 23 can't be undone before 24"; fi
run "$S"/rollback/20261223002400_*.sql; same "24 undone"; record "24 undone"
LEFT="$(psql "$URL" -X -t -A -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname ~ 'chip_lab_(health|failed_jobs|job|storage|unused|log_job|keep_replaced)'")"
[[ "$LEFT" == 0 ]] && echo "ok - nothing of 24 is left" || { echo "FAILED - $LEFT functions left"; exit 1; }
run "$S"/rollback/20261222002300_*.sql; same "23 undone"; record "23 undone"
sed -n '/^-- -* 3\. recording a run/,$p' "$S"/migrations/20261222002300_*.sql > "$WORK/again.sql"; run "$WORK/again.sql"
run "$S"/migrations/20261223002400_*.sql; same "both applied again"
verify verify_chip_lab_simulation_studio.sql; verify verify_chip_lab_release_hardening.sql; record "both applied again"
