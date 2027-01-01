#!/usr/bin/env bash
# Rehearses the production upgrade on a throwaway local PostgreSQL: a database at migration 22 with students' data in it gets
# migrations 23 and 24, then both are rolled back and applied again. Then the same for migration 25 (synchronization), which gives
# every existing project its file ids and first revisions. The data has to stay the same at every step.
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

# ------------------------------------------------------------------ migration 25
M25="$(ls "$S"/migrations/20261227002500_*.sql)"; R25="$(ls "$S"/rollback/20261227002500_*.sql)"
q() { psql "$URL" -v ON_ERROR_STOP=1 -X -q -t -A -c "$1"; }
expect() { if [[ "$(q "$2")" == t ]]; then echo "ok - $1"; else echo "FAILED - $1"; exit 1; fi; }
# Older and stranger projects: a schematic, one in the trash, one with a share link, two files with the same text, an empty file, other alphabets.
psql "$URL" -v ON_ERROR_STOP=1 -X -q >/dev/null <<'SQL'
select set_config('request.jwt.claims', '{"sub": "00000000-0000-4000-8000-00000000aa01", "role": "authenticated"}', false);
insert into public.chip_lab_designs (user_id, client_id, name, kind, language, files) values ('00000000-0000-4000-8000-00000000aa01', 's1', 'Half adder', 'logic-circuit', 'semitree-circuit', '{"circuit.json": "{}"}');
insert into public.chip_lab_designs (user_id, client_id, name, files, deleted_at) values ('00000000-0000-4000-8000-00000000aa01', 't1', 'In the trash', '{"a.v": "module a; endmodule"}', now());
insert into public.chip_lab_designs (user_id, client_id, name, files) values ('00000000-0000-4000-8000-00000000aa01', 'u1', 'गिनती', '{"a.v": "same", "b.v": "same", "empty.v": "", "hi.v": "// नमस्ते\r\n"}');
select public.create_chip_lab_share(id) from public.chip_lab_designs where client_id = 'd1' and user_id = '00000000-0000-4000-8000-00000000aa01' limit 1;
SQL
BEFORE="$(print)"; ROWS="$(q "select md5(string_agg(to_jsonb(d)::text, '' order by id)) from public.chip_lab_designs d")"
rows_same() { [[ "$(q "select md5(string_agg(to_jsonb(d)::text, '' order by id)) from public.chip_lab_designs d")" == "$ROWS" ]] && echo "ok - $1: no project row changed, dates and revisions included" || { echo "FAILED - $1: a project row changed"; exit 1; }; }
echo "Before migration 25:"; echo "$BEFORE" | cut -d'|' -f1,2 | sed 's/^/  /'
run "$M25"; same "migration 25"; rows_same "migration 25"; verify verify_chip_lab_sync.sql; record "migration 25"
expect "every project has one manifest, at the revision it had" "select count(*) = 33 and bool_and(m.reason = 'initial' and m.revision = d.revision) from public.chip_lab_designs d join public.chip_lab_manifests m on m.project_id = d.id"
expect "every file has an id and one revision with the hash of its bytes" "select count(*) = (select count(*) from public.chip_lab_file_revisions) and bool_and((select r.sha256 = encode(sha256(convert_to(k.value, 'UTF8')), 'hex') and r.bytes = octet_length(k.value) from public.chip_lab_files f join public.chip_lab_file_revisions r on r.id = f.head_revision_id where f.project_id = d.id and f.path = k.key)) from public.chip_lab_designs d, jsonb_each_text(d.files) k"
IDS="$(q "select md5(string_agg(id::text || head_revision_id::text, '' order by id)) from public.chip_lab_files")"; SCHEMA="$(schema)"
psql "$URL" -v ON_ERROR_STOP=1 -q -X -1 -f "$M25" >/dev/null 2>&1 || { echo "FAILED - 25 can't be run again"; exit 1; }
[[ "$(schema)" == "$SCHEMA" && "$(q "select md5(string_agg(id::text || head_revision_id::text, '' order by id)) from public.chip_lab_files")" == "$IDS" ]] && echo "ok - running 25 again changes nothing, and every file keeps its id" || { echo "FAILED - running 25 again changed something"; exit 1; }
# Migration 25 undone and applied again, with work done in between by the old website.
run "$R25"; same "25 undone"; rows_same "25 undone"; record "25 undone"; verify verify_chip_lab_simulation_studio.sql; verify verify_chip_lab_release_hardening.sql; verify verify_chip_lab_project_workspace.sql
expect "nothing of 25 is left" "select count(*) = 0 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.proname ~ 'chip_lab_(sync|source_unused|sha256|manifest_json|add_file_revision)'"
q "select set_config('request.jwt.claims', '{\"sub\": \"00000000-0000-4000-8000-00000000aa02\", \"role\": \"authenticated\"}', false); select public.chip_lab_save_design(id, revision, 'save', p_files => '{\"z.v\": \"z\"}') from public.chip_lab_designs where user_id = '00000000-0000-4000-8000-00000000aa02' and client_id = 'd1'" >/dev/null
run "$M25"; verify verify_chip_lab_sync.sql; record "25 applied again after the old website saved"

# ------------------------------------------------------------------ 25 after the college migrations
# They were run first in production. Both orders have to give the same database, and a working copy for a course stays out of it.
LATER=(); for f in "$S"/migrations/*.sql; do [[ "$(basename "$f")" > "20261227002500_z" ]] && LATER+=("$f"); done
if (( ${#LATER[@]} )); then
  for db in in_order last; do # 25 by its number, and after all the others
    q "create database $db" >/dev/null
    (
      URL="postgresql://postgres@/$db?host=$WORK&port=54331"
      # The API roles are there already: they belong to the server, not to one database.
      psql "$URL" -q -X -f "$S/local/supabase-shim.sql" >/dev/null 2>&1
      for f in "$S"/migrations/*.sql; do [[ "$f" == "$M25" && "$db" == last ]] || run "$f"; done
      if [[ "$db" == last ]]; then
        psql "$URL" -v ON_ERROR_STOP=1 -X -q >/dev/null <<'SQL'
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-4000-8000-00000000aa01', 'student@example.test', '{}');
insert into public.chip_lab_designs (user_id, client_id, name, files, origin) values
  ('00000000-0000-4000-8000-00000000aa01', 'd1', 'Own', '{"a.v": "a"}', 'chip-lab'), ('00000000-0000-4000-8000-00000000aa01', 'a1', 'Exam task', '{"a.v": "a"}', 'assignment');
SQL
        run "$M25"
        expect "run last, 25 records a student's own project and not the copy for a course" "select array_agg(d.client_id) = '{d1}' from public.chip_lab_manifests m join public.chip_lab_designs d on d.id = m.project_id"
      fi
      run "$S/seed/course_content.sql"
      # "TO DO" is what an administrator still has to set up, such as the evaluation worker.
      for v in "$S"/verify/*.sql; do
        if psql "$URL" -X -t -A -F "|" -f "$v" | grep -qvE "\|(OK|TO DO)$"; then echo "FAILED - $(basename "$v") with 25 $db"; exit 1; fi
      done
      echo "ok - every check script says OK with 25 $db"
    )
  done
  # Columns added to chip_lab_runs, and rights, are listed in the order they came; that order means nothing.
  of() { "${AS[@]}" "$PG_BIN/pg_dump" -h "$WORK" -p 54331 -U postgres -s "$1" | grep -vE '^\\(un)?restrict' | sed 's/,$//' | sort; }
  [[ "$(of in_order)" == "$(of last)" ]] && echo "ok - 25 before or after the college migrations gives the same database" || { echo "FAILED - the order of 25 makes a difference"; diff <(of in_order) <(of last) | head -40; exit 1; }
fi
