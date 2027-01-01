#!/usr/bin/env bash
# Rehearses applying the academic platform (migrations 26 to 28) to a database that is in use, on a throwaway local PostgreSQL:
# a database at migration 24 with students' work in it, without the project_progress table (the hosted database lacks it), gets
# the three files as one paste in the SQL Editor (one transaction). Then: a second run, the rollback's refusal, the rollback, and
# applying again. The students' data and, after the rollback, the whole schema have to be exactly what they were.
#
#   npm run db:test-academic-upgrade
set -euo pipefail
S="$(cd "$(dirname "$0")/../.." && pwd)/supabase"
PG_BIN="${PG_BIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
[[ -x "$PG_BIN/initdb" ]] || { echo "PostgreSQL server binaries not found (set PG_BIN)." >&2; exit 2; }
WORK="$(mktemp -d)"
AS=()
if [[ "$(id -u)" == "0" ]]; then chown postgres "$WORK"; AS=(runuser -u postgres --); fi
cleanup() { "${AS[@]}" "$PG_BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
"${AS[@]}" "$PG_BIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
"${AS[@]}" "$PG_BIN/pg_ctl" -D "$WORK/data" -o "-p 54333 -k $WORK -c listen_addresses=''" -l "$WORK/log" -w start >/dev/null
URL="postgresql://postgres@/postgres?host=$WORK&port=54333"
fail() { echo "FAILED - $1"; exit 1; }
run() { psql "$URL" -v ON_ERROR_STOP=1 -q -X -1 -f "$1" >"$WORK/out" 2>&1; }
ask() { psql "$URL" -v ON_ERROR_STOP=1 -q -X -t -A -c "$1"; }
schema() { "${AS[@]}" "$PG_BIN/pg_dump" -h "$WORK" -p 54333 -U postgres -s postgres | grep -vE '^\\(un)?restrict'; }
print() { psql "$URL" -v ON_ERROR_STOP=1 -X -t -A -f "$S/rollback/chip_lab_data_fingerprint.sql"
          ask "select 'accounts', count(*), md5(string_agg(u::text || p::text, '' order by u.id)) from auth.users u join public.profiles p on p.id = u.id
               union all select 'quiz attempts', count(*), md5(string_agg(a::text, '' order by a.id)) from public.quiz_attempts a
               union all select 'quizzes', count(*), md5(string_agg(q::text || k::text, '' order by q.id)) from public.quizzes q join public.quiz_answer_keys k on k.quiz_id = q.id"; }
same() { [[ "$(print)" == "$BEFORE" ]] && echo "ok - $1: accounts, profiles, designs, versions, runs and quiz attempts are unchanged" || fail "$1: the data changed"; }
verify() { local bad; bad="$(psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_academic_platform.sql")"; [[ "$(grep -c '|OK$' <<<"$bad")" == "$(wc -l <<<"$bad")" ]] && echo "ok - $1: the check script says OK for all $(wc -l <<<"$bad") rows" || { echo "$bad"; fail "$1: check script"; }; }

psql "$URL" -v ON_ERROR_STOP=1 -q -X -f "$S/local/supabase-shim.sql" >/dev/null 2>&1
for f in "$S"/migrations/*.sql; do [[ "$(basename "$f")" < 20261227 ]] && psql "$URL" -v ON_ERROR_STOP=1 -q -X -f "$f" >/dev/null 2>&1; done
psql "$URL" -v ON_ERROR_STOP=1 -q -X -f "$S/seed/course_content.sql" >/dev/null 2>&1
psql "$URL" -v ON_ERROR_STOP=1 -q -X <<'SQL' >/dev/null
drop table public.project_progress cascade;
insert into auth.users (id, email, raw_user_meta_data) select ('00000000-0000-4000-8000-00000000ab0' || i)::uuid, 'student' || i || '@example.test', '{"full_name": "Student Name"}' from generate_series(1, 5) i;
do $$
declare u integer; me uuid; d uuid;
begin
  for u in 1..5 loop
    me := ('00000000-0000-4000-8000-00000000ab0' || u)::uuid;
    perform set_config('request.jwt.claims', json_build_object('sub', me, 'role', 'authenticated')::text, true);
    insert into public.chip_lab_designs (user_id, client_id, name, files, top_module) values (me, 'd', 'Design ' || u, '{"rtl/a.v": "module a; endmodule"}', 'a') returning id into d;
    perform public.chip_lab_save_design(d, 1, 'save', p_files => jsonb_build_object('rtl/a.v', 'module a; endmodule // ' || u));
    perform public.chip_lab_record_run(d, '{"kind": "compile", "engine": "e", "engine_version": "1", "status": "success", "duration_ms": 9}');
    perform public.submit_quiz_attempt((select id from public.quizzes order by id limit 1), '{}'::jsonb, 30);
  end loop;
end $$;
SQL
BEFORE="$(print)"; CLEAN="$(schema)"
cat "$S"/migrations/202612310026*.sql "$S"/migrations/202612310027*.sql "$S"/migrations/202612310028*.sql > "$WORK/all.sql"
run "$WORK/all.sql" || { cat "$WORK/out"; fail "the three files as one transaction"; }
same "applied"; verify "applied"
FULL="$(schema)"
if run "$WORK/all.sql"; then fail "a second run was accepted"; fi
grep -q "already here" "$WORK/out" && [[ "$(schema)" == "$FULL" ]] && echo "ok - a second run is refused with a plain message and changes nothing" || fail "second run"
ask "insert into public.institutions (name, country, status) values ('Test College', 'India', 'approved')"
if run "$S"/rollback/20261231002800_*.sql; then fail "the rollback deleted a college without being told to"; fi
[[ "$(ask 'select count(*) from public.institutions')" == 1 ]] && echo "ok - the rollback refuses while there is a college" || fail "rollback guard"
{ echo "set local semitree.delete_academic_data = 'yes';"; cat "$S"/rollback/20261231002800_*.sql; } > "$WORK/undo.sql"
run "$WORK/undo.sql" || { cat "$WORK/out"; fail "rollback"; }
same "undone"
[[ "$(schema)" == "$CLEAN" ]] && echo "ok - after the rollback the whole schema is what it was before" || { diff <(echo "$CLEAN") <(schema) | head -30; fail "the rollback left something"; }
run "$WORK/all.sql" || { cat "$WORK/out"; fail "applying again"; }
same "applied again"; verify "applied again"

# Migration 29 (college onboarding) on top, with a waiting and an approved college from before it; then its rollback.
ask "insert into public.institutions (id, name, country, status, created_by) values ('00000000-0000-4000-8000-0000000000c1', 'Old College', 'India', 'approved', '00000000-0000-4000-8000-00000000ab01'), ('00000000-0000-4000-8000-0000000000c2', 'Waiting College', 'India', 'pending', '00000000-0000-4000-8000-00000000ab02');
     insert into public.institution_memberships (institution_id, user_id, role) values ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000ab01', 'institution_admin'), ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-00000000ab02', 'institution_admin')" >/dev/null
P1="$(schema)"
run "$S"/migrations/202612310029*.sql || { cat "$WORK/out"; fail "migration 29"; }
same "migration 29"; verify "migration 29"
bad="$(psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_college_onboarding.sql" | grep -v '|OK$' || true)"
[[ -z "$bad" ]] && echo "ok - migration 29: its check script says OK for every row" || fail "migration 29: $bad"
[[ "$(ask "select string_agg(status, ',' order by institution_id) from public.institution_memberships")" == "active,removed" ]] && echo "ok - an approved college keeps its administrator, a waiting one has none" || fail "memberships after migration 29"
if run "$S"/migrations/202612310029*.sql; then fail "a second run of migration 29 was accepted"; fi
if run "$S"/rollback/20261231002900_*.sql; then fail "the rollback of migration 29 ran without being told to"; fi
{ echo "set local semitree.delete_academic_data = 'yes';"; cat "$S"/rollback/20261231002800_*.sql; } > "$WORK/undo.sql"
if run "$WORK/undo.sql"; then fail "migrations 26 to 28 were undone under migration 29"; fi
echo "ok - a second run, an unconfirmed rollback and undoing in the wrong order are refused"
{ echo "set local semitree.delete_onboarding_data = 'yes';"; cat "$S"/rollback/20261231002900_*.sql; } > "$WORK/undo29.sql"
run "$WORK/undo29.sql" || { cat "$WORK/out"; fail "rollback of migration 29"; }
same "migration 29 undone"; verify "migration 29 undone"
[[ "$(schema)" == "$P1" ]] && echo "ok - after its rollback the whole schema is what it was before migration 29" || { diff <(echo "$P1") <(schema) | head -40; fail "the rollback of migration 29 left something"; }
run "$S"/migrations/202612310029*.sql || { cat "$WORK/out"; fail "migration 29 again"; }
echo "ok - migration 29 can be applied again"

# Migration 30 (courses and classrooms) on top, with a course, an announcement and a link from before it; then its rollback.
ask "insert into public.courses (id, institution_id, code, title, status) values ('00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000c1', 'EC1', 'Old course', 'active');
     insert into public.course_announcements (course_id, institution_id, title, status) values ('00000000-0000-4000-8000-0000000000d1', null, 'Old news', 'published');
     insert into public.course_resources (course_id, institution_id, kind, title, url, status) values ('00000000-0000-4000-8000-0000000000d1', null, 'link', 'Old link', 'https://example.test/', 'published')" >/dev/null
P2="$(schema)"
run "$S"/migrations/202612310030*.sql || { cat "$WORK/out"; fail "migration 30"; }
same "migration 30"; verify "migration 30"
bad="$(for v in college_onboarding course_classrooms; do psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_$v.sql"; done | grep -v '|OK$' || true)"
[[ -z "$bad" ]] && echo "ok - migration 30: both check scripts say OK for every row" || fail "migration 30: $bad"
[[ "$(ask "select count(*) from public.course_announcements a, public.course_resources r where a.published_at is not null and r.published_at is not null")" == 1 ]] && echo "ok - what was published before has a date" || fail "published_at"
if run "$S"/migrations/202612310030*.sql; then fail "a second run of migration 30 was accepted"; fi
if run "$S"/rollback/20261231003000_*.sql; then fail "the rollback of migration 30 ran without being told to"; fi
if run "$WORK/undo29.sql"; then fail "migration 29 was undone under migration 30"; fi
echo "ok - a second run, an unconfirmed rollback and undoing in the wrong order are refused"
{ echo "set local semitree.delete_classroom_data = 'yes';"; cat "$S"/rollback/20261231003000_*.sql; } > "$WORK/undo30.sql"
run "$WORK/undo30.sql" || { cat "$WORK/out"; fail "rollback of migration 30"; }
same "migration 30 undone"; verify "migration 30 undone"
[[ "$(schema)" == "$P2" ]] && echo "ok - after its rollback the whole schema is what it was before migration 30" || { diff <(echo "$P2") <(schema) | head -60; fail "the rollback of migration 30 left something"; }
[[ "$(ask "select count(*) from public.course_resources, public.course_announcements, public.courses")" == 1 ]] || fail "the rollback of migration 30 deleted a course's content"
run "$S"/migrations/202612310030*.sql || { cat "$WORK/out"; fail "migration 30 again"; }
echo "ok - migration 30 can be applied again"

# Migration 31 (Verilog assignments) on top, with an assignment, a submission and a scheduled date from before it; then its rollback.
ask "insert into public.institution_memberships (id, institution_id, user_id, role) values ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-00000000ab03', 'student');
     insert into public.course_enrolments (id, institution_id, course_id, membership_id, status) values ('00000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000e1', 'active');
     insert into public.assignments (id, course_id, institution_id, title, max_marks, status, kind) values ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1', null, 'Old lab', 10, 'published', 'chip_lab'), ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000d1', null, 'Old essay', 10, 'published', 'written');
     select set_config('request.jwt.claims', '{\"sub\": \"00000000-0000-4000-8000-00000000ab03\", \"role\": \"authenticated\"}', false);
     select public.academic_submit_assignment('00000000-0000-4000-8000-0000000000f1', p_files => '{\"a.v\": \"module a; endmodule\"}')" >/dev/null
P3="$(schema)"; WORK31="select md5(string_agg(v.files::text || v.content_sha256 || v.submitted_at, '')) from public.submission_versions v"; HANDED="$(ask "$WORK31")"
run "$S"/migrations/202612310031*.sql || { cat "$WORK/out"; fail "migration 31"; }
same "migration 31"; verify "migration 31"
bad="$(for v in college_onboarding course_classrooms verilog_assignments; do psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_$v.sql"; done | grep -v '|OK$' || true)"
[[ -z "$bad" ]] && echo "ok - migration 31: all check scripts say OK for every row" || fail "migration 31: $bad"
[[ "$(ask "select string_agg(submission_format || ' ' || kind, ',' order by id) || (select count(*) from public.submission_versions where submitted_by = '00000000-0000-4000-8000-00000000ab03') from public.assignments")" == "files chip_lab,text written1" ]] && echo "ok - assignments and submissions from before keep their kind and get their student" || fail "backfill of migration 31"
if run "$S"/migrations/202612310031*.sql; then fail "a second run of migration 31 was accepted"; fi
if run "$S"/rollback/20261231003100_*.sql; then fail "the rollback of migration 31 ran without being told to"; fi
if run "$WORK/undo30.sql"; then fail "migration 30 was undone under migration 31"; fi
echo "ok - a second run, an unconfirmed rollback and undoing in the wrong order are refused"
ask "select set_config('request.jwt.claims', '{\"sub\": \"00000000-0000-4000-8000-00000000ab03\", \"role\": \"authenticated\"}', false); select public.academic_start_assignment('00000000-0000-4000-8000-0000000000f1')" >/dev/null
{ echo "set local semitree.delete_assignment_data = 'yes';"; cat "$S"/rollback/20261231003100_*.sql; } > "$WORK/undo31.sql"
run "$WORK/undo31.sql" || { cat "$WORK/out"; fail "rollback of migration 31"; }
[[ "$(ask "select count(*) from public.chip_lab_designs where name = 'Old lab' and origin = 'chip-lab'")" == 1 && "$(ask "$WORK31")" == "$HANDED" ]] && echo "ok - after its rollback the student keeps the working copy as a saved design, and what was handed in is unchanged" || fail "work lost by the rollback of migration 31"
ask "delete from public.chip_lab_designs where name = 'Old lab'" >/dev/null
same "migration 31 undone"; verify "migration 31 undone"
[[ "$(schema)" == "$P3" ]] && echo "ok - after its rollback the whole schema is what it was before migration 31" || { diff <(echo "$P3") <(schema) | head -60; fail "the rollback of migration 31 left something"; }
run "$S"/migrations/202612310031*.sql || { cat "$WORK/out"; fail "migration 31 again"; }
echo "ok - migration 31 can be applied again"

# Migration 32 (automatic evaluation) on top, with submissions and private test cases from before it; then its rollback.
ask "insert into public.assignment_materials (assignment_id, hidden_files, solution_files, test_cases) values ('00000000-0000-4000-8000-0000000000f1', '{\"t.v\": \"module t; endmodule\"}', '{\"a.v\": \"module a; endmodule\"}', '[{\"name\": \"Old test\", \"marks\": 5}]');
     update public.assignments set top_module = 'a' where id = '00000000-0000-4000-8000-0000000000f1'" >/dev/null
P4="$(schema)"
run "$S"/migrations/202612310032*.sql || { cat "$WORK/out"; fail "migration 32"; }
same "migration 32"; verify "migration 32"
bad="$(for v in college_onboarding course_classrooms verilog_assignments automatic_evaluation; do psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_$v.sql"; done | grep -v '|OK$' || true)"
[[ -z "$bad" ]] && echo "ok - migration 32: all check scripts say OK for every row" || fail "migration 32: $bad"
[[ "$(ask "$WORK31")" == "$HANDED" && "$(ask "select count(*) from public.evaluation_jobs")" == 0 ]] && echo "ok - submissions from before are unchanged, and nothing is evaluated by itself" || fail "old submissions after migration 32"
if run "$S"/migrations/202612310032*.sql; then fail "a second run of migration 32 was accepted"; fi
if run "$WORK/undo31.sql"; then fail "migration 31 was undone under migration 32"; fi
ask "update public.assignment_materials set test_cases = '[{\"name\": \"Old test\", \"marks\": 5, \"testbench\": \"t.v\", \"mode\": \"self_check\", \"seconds\": 3, \"partial\": true, \"show\": true}]';
     insert into public.assignment_grading (assignment_id, institution_id, course_id, enabled, enabled_at) select id, institution_id, course_id, true, now() from public.assignments where id = '00000000-0000-4000-8000-0000000000f1';
     select private.evaluation_enqueue('00000000-0000-4000-8000-0000000000f1', (select id from public.submission_versions), 'rerun'); select private.evaluation_add_worker('w')" >/dev/null
[[ "$(ask "select count(*) from public.evaluation_jobs")" == 1 ]] || fail "no job before the rollback of migration 32"
if run "$S"/rollback/20261231003200_*.sql; then fail "the rollback of migration 32 ran without being told to"; fi
echo "ok - a second run, an unconfirmed rollback and undoing in the wrong order are refused"
{ echo "set local semitree.delete_evaluation_data = 'yes';"; cat "$S"/rollback/20261231003200_*.sql; } > "$WORK/undo32.sql"
run "$WORK/undo32.sql" || { cat "$WORK/out"; fail "rollback of migration 32"; }
[[ "$(ask "select test_cases from public.assignment_materials")" == '[{"name": "Old test", "marks": 5}]' && "$(ask "$WORK31")" == "$HANDED" ]] && echo "ok - after its rollback test cases are what migration 31 knows, and submissions are unchanged" || fail "data after the rollback of migration 32"
same "migration 32 undone"; verify "migration 32 undone"
[[ "$(schema)" == "$P4" ]] && echo "ok - after its rollback the whole schema is what it was before migration 32" || { diff <(echo "$P4") <(schema) | head -60; fail "the rollback of migration 32 left something"; }
run "$S"/migrations/202612310032*.sql || { cat "$WORK/out"; fail "migration 32 again"; }
echo "ok - migration 32 can be applied again"

# Migration 33 (question banks and quizzes) on top, with a question, a paper and a handed-in and an open attempt from before it; then its rollback.
ask "insert into public.question_banks (id, course_id, name) values ('00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-0000000000d1', 'Old bank');
     insert into public.bank_questions (id, bank_id, institution_id, kind, prompt, body) values ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-000000000a01', null, 'mcq', 'Old?', '{\"options\": [\"a\", \"b\"]}');
     insert into public.bank_question_keys (question_id, key) values ('00000000-0000-4000-8000-000000000a02', '{\"answer\": 1}');
     insert into public.assessments (id, course_id, institution_id, kind, title, max_attempts) values ('00000000-0000-4000-8000-000000000a03', '00000000-0000-4000-8000-0000000000d1', null, 'quiz', 'Old quiz', 2);
     insert into public.assessment_items (assessment_id, institution_id, question_id, marks) values ('00000000-0000-4000-8000-000000000a03', null, '00000000-0000-4000-8000-000000000a02', 4);
     update public.assessments set status = 'published'" >/dev/null
AS3="select set_config('request.jwt.claims', '{\"sub\": \"00000000-0000-4000-8000-00000000ab03\", \"role\": \"authenticated\"}', false)"
ask "$AS3; select public.academic_submit_attempt((public.academic_start_attempt('00000000-0000-4000-8000-000000000a03') ->> 'attempt_id')::uuid, '{\"00000000-0000-4000-8000-000000000a02\": 1}')" >/dev/null
ask "$AS3; select public.academic_start_attempt('00000000-0000-4000-8000-000000000a03')" >/dev/null
P5="$(schema)"
run "$S"/migrations/20270101003300*.sql || { cat "$WORK/out"; fail "migration 33"; }
same "migration 33"; verify "migration 33"
bad="$(for v in college_onboarding course_classrooms verilog_assignments automatic_evaluation course_quizzes; do psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_$v.sql"; done | grep -v '|OK$' || true)"
[[ -z "$bad" ]] && echo "ok - migration 33: all check scripts say OK for every row" || fail "migration 33: $bad"
[[ "$(ask "select string_agg(r.score || '/' || r.total_marks, ',') from public.assessment_results r")" == "4.00/4.00" ]] || fail "results of attempts from before migration 33"
ask "$AS3; select public.academic_submit_attempt((select id from public.assessment_attempts where status = 'in_progress'), '{\"00000000-0000-4000-8000-000000000a02\": 0}')" >/dev/null
[[ "$(ask "select string_agg(r.score || '/' || r.correct || '/' || r.incorrect, ',' order by r.score) || ' ' || (select marks from public.grade_entries) from public.assessment_results r")" == "0.00/0/1,4.00/1/0 4.00" ]] && echo "ok - an attempt from before keeps its marks, and one that was open can be handed in and is marked" || fail "attempts from before migration 33"
if run "$S"/migrations/20270101003300*.sql; then fail "a second run of migration 33 was accepted"; fi
if run "$WORK/undo32.sql"; then fail "migration 32 was undone under migration 33"; fi
if run "$S"/rollback/20270101003300_*.sql; then fail "the rollback of migration 33 ran without being told to"; fi
echo "ok - a second run, an unconfirmed rollback and undoing in the wrong order are refused"
{ echo "set local semitree.delete_quiz_data = 'yes';"; cat "$S"/rollback/20270101003300_*.sql; } > "$WORK/undo33.sql"
run "$WORK/undo33.sql" || { cat "$WORK/out"; fail "rollback of migration 33"; }
same "migration 33 undone"; verify "migration 33 undone"
[[ "$(ask "$WORK31")" == "$HANDED" && "$(ask "select count(*) from public.grade_items")" == 2 ]] || fail "the rollback of migration 33 touched assignments"
[[ "$(schema)" == "$P5" ]] && echo "ok - after its rollback the whole schema is what it was before migration 33" || { diff <(echo "$P5") <(schema) | head -60; fail "the rollback of migration 33 left something"; }
run "$S"/migrations/20270101003300*.sql || { cat "$WORK/out"; fail "migration 33 again"; }
echo "ok - migration 33 can be applied again"

# Migration 34 (examinations) on top, with a quiz taken before it and an examination from before there was a page for them; then its rollback.
ask "insert into public.question_banks (id, course_id, name) values ('00000000-0000-4000-8000-000000000a11', '00000000-0000-4000-8000-0000000000d1', 'Bank');
     insert into public.bank_questions (id, bank_id, institution_id, kind, prompt, body) values ('00000000-0000-4000-8000-000000000a12', '00000000-0000-4000-8000-000000000a11', null, 'mcq', 'Which?', '{\"options\": [\"a\", \"b\"]}');
     insert into public.bank_question_keys (question_id, key) values ('00000000-0000-4000-8000-000000000a12', '{\"answer\": 1}');
     insert into public.assessments (id, course_id, institution_id, kind, title, max_attempts, opens_at, closes_at, duration_minutes) values ('00000000-0000-4000-8000-000000000a13', '00000000-0000-4000-8000-0000000000d1', null, 'quiz', 'Quiz', 2, null, null, null),
       ('00000000-0000-4000-8000-000000000a14', '00000000-0000-4000-8000-0000000000d1', null, 'exam', 'Old examination', 1, now() - interval '1 hour', now() + interval '1 hour', 60);
     insert into public.assessment_items (assessment_id, institution_id, question_id, marks) select id, null, '00000000-0000-4000-8000-000000000a12', 4 from public.assessments;
     update public.assessments set status = 'published'" >/dev/null
ask "$AS3; select public.academic_submit_attempt((public.academic_start_attempt('00000000-0000-4000-8000-000000000a13') ->> 'attempt_id')::uuid, '{\"00000000-0000-4000-8000-000000000a12\": 1}'); select public.academic_start_attempt('00000000-0000-4000-8000-000000000a13')" >/dev/null
ask "$AS3; select public.academic_start_attempt('00000000-0000-4000-8000-000000000a14')" >/dev/null
QUIZ34="select md5(string_agg(to_jsonb(t)::text, '' order by t.id) || (select string_agg(r.score || '/' || r.total_marks, '') from public.assessment_results r join public.assessments x on x.id = r.assessment_id where x.kind = 'quiz')) from (select a.id, a.status, a.paper, a.deadline_at, a.submitted_at from public.assessment_attempts a join public.assessments x on x.id = a.assessment_id where x.kind = 'quiz') t"
P6="$(schema)"; TAKEN="$(ask "$QUIZ34")"
run "$S"/migrations/20270101003400*.sql || { cat "$WORK/out"; fail "migration 34"; }
same "migration 34"; verify "migration 34"
bad="$(for v in college_onboarding course_classrooms verilog_assignments automatic_evaluation course_quizzes examinations; do psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_$v.sql"; done | grep -v '|OK$' || true)"
[[ -z "$bad" ]] && echo "ok - migration 34: all check scripts say OK for every row" || fail "migration 34: $bad"
[[ "$(ask "$QUIZ34")" == "$TAKEN" && "$(ask "$WORK31")" == "$HANDED" && "$(ask "select string_agg(title || ' ' || coalesce(exam_type, '-'), ',' order by id) from public.assessments")" == "Quiz -,Old examination theory" ]] && echo "ok - attempts, results and submissions from before are unchanged" || fail "old data after migration 34"
ask "$AS3; select public.academic_submit_attempt(id, '{\"00000000-0000-4000-8000-000000000a12\": 1}') from public.assessment_attempts where status = 'in_progress'" >/dev/null
[[ "$(ask "select string_agg(r.score || '/' || r.total_marks, ',') from public.assessment_results r")" == "4.00/4.00,4.00/4.00,4.00/4.00" ]] && echo "ok - attempts that were open during the migration are finished and marked" || fail "open attempts after migration 34"
if run "$S"/migrations/20270101003400*.sql; then fail "a second run of migration 34 was accepted"; fi
if run "$WORK/undo33.sql"; then fail "migration 33 was undone under migration 34"; fi
if run "$S"/rollback/20270101003400_*.sql; then fail "the rollback of migration 34 ran without being told to"; fi
echo "ok - a second run, an unconfirmed rollback and undoing in the wrong order are refused"
# With a coding task, code, and its evaluation in it.
ask "insert into public.assessments (id, course_id, institution_id, kind, exam_type, title, opens_at, closes_at, duration_minutes) values ('00000000-0000-4000-8000-000000000a15', '00000000-0000-4000-8000-0000000000d1', null, 'exam', 'practical', 'Lab examination', now() - interval '1 hour', now() + interval '1 hour', 60);
     insert into public.assessment_parts (id, assessment_id, institution_id, title) values ('00000000-0000-4000-8000-000000000a16', '00000000-0000-4000-8000-000000000a15', null, 'RTL');
     insert into public.assignments (id, course_id, institution_id, exam_id, part_id, title, instructions, top_module, max_marks) values ('00000000-0000-4000-8000-000000000a17', '00000000-0000-4000-8000-0000000000d1', null, '00000000-0000-4000-8000-000000000a15', '00000000-0000-4000-8000-000000000a16', 'Lab task', 'Do it', 'm', 5);
     insert into public.assignment_materials (assignment_id, hidden_files, solution_files, test_cases) values ('00000000-0000-4000-8000-000000000a17', '{\"t.v\": \"module t; endmodule\"}', '{\"m.v\": \"module m; endmodule\"}', '[{\"name\": \"t\", \"marks\": 5, \"testbench\": \"t.v\", \"mode\": \"self_check\"}]');
     update public.assessments set status = 'published' where id = '00000000-0000-4000-8000-000000000a15'" >/dev/null
ask "$AS3; select public.academic_open_code((public.academic_start_attempt('00000000-0000-4000-8000-000000000a15') ->> 'attempt_id')::uuid, '00000000-0000-4000-8000-000000000a17')" >/dev/null
ask "$AS3; update public.chip_lab_designs set files = '{\"m.v\": \"module m; wire w; endmodule\"}' where name = 'Lab examination: Lab task'" >/dev/null
ask "$AS3; select public.academic_submit_attempt(id) from public.assessment_attempts where status = 'in_progress'" >/dev/null
ask "select private.evaluation_enqueue('00000000-0000-4000-8000-000000000a17', (select id from public.submission_versions where attempt_id is not null), 'rerun')" >/dev/null
[[ "$(ask "select count(*) from public.evaluation_jobs where assignment_id = '00000000-0000-4000-8000-000000000a17'")" == 1 ]] || fail "no evaluated code before the rollback of migration 34"
{ echo "set local semitree.delete_exam_data = 'yes';"; cat "$S"/rollback/20270101003400_*.sql; } > "$WORK/undo34.sql"
run "$WORK/undo34.sql" || { cat "$WORK/out"; fail "rollback of migration 34"; }
[[ "$(ask "select count(*) from public.chip_lab_designs where name = 'Lab examination: Lab task' and origin = 'chip-lab'")" == 1 && "$(ask "$WORK31")" == "$HANDED" && "$(ask "select string_agg(kind, ',') from public.assessments")" == quiz && "$(ask "select count(*) from public.assessment_attempts where status = 'submitted'")" == 2 ]] \
  && echo "ok - after its rollback quizzes and assignments are all there, and the student keeps the code as a saved design" || fail "data after the rollback of migration 34"
ask "delete from public.chip_lab_designs where name = 'Lab examination: Lab task'" >/dev/null
same "migration 34 undone"; verify "migration 34 undone"
[[ "$(schema)" == "$P6" ]] && echo "ok - after its rollback the whole schema is what it was before migration 34" || { diff <(echo "$P6") <(schema) | head -60; fail "the rollback of migration 34 left something"; }
run "$S"/migrations/20270101003400*.sql || { cat "$WORK/out"; fail "migration 34 again"; }
echo "ok - migration 34 can be applied again"

# Migration 35 (gradebook) on top, with marks from before it; then its rollback.
MARKS35="select md5(string_agg(x, '' order by x)) from (select to_jsonb(e)::text as x from (select id, grade_item_id, enrolment_id, marks, status, source, graded_by, graded_at, updated_at from public.grade_entries) e union all select to_jsonb(m)::text from public.assessment_marks m union all select to_jsonb(f)::text from (select id, body, status, updated_at from public.teacher_feedback) f) t"
[[ "$(ask "select count(*) > 0 from public.grade_entries")" == t ]] || fail "no marks before migration 35"
P7="$(schema)"; MARKED="$(ask "$MARKS35")"; QUIZ35="$(ask "$QUIZ34")"
run "$S"/migrations/20270101003500*.sql || { cat "$WORK/out"; fail "migration 35"; }
same "migration 35"; verify "migration 35"
bad="$(for v in college_onboarding course_classrooms verilog_assignments automatic_evaluation course_quizzes examinations gradebook; do psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_$v.sql"; done | grep -v '|OK$' || true)"
[[ -z "$bad" ]] && echo "ok - migration 35: all check scripts say OK for every row" || fail "migration 35: $bad"
[[ "$(ask "$MARKS35")" == "$MARKED" && "$(ask "$WORK31")" == "$HANDED" && "$(ask "$QUIZ34")" == "$QUIZ35" ]] && echo "ok - marks, feedback, attempts and submissions from before are unchanged" || fail "old data after migration 35"
[[ "$(ask "select bool_and((s.standing ->> 'marks')::numeric = (select sum(e.marks) from public.grade_entries e where e.enrolment_id = s.enrolment_id and e.status = 'final')) from private.academic_standing('00000000-0000-4000-8000-0000000000d1', array(select distinct enrolment_id from public.grade_entries where status = 'final'), false) s")" == t ]] && echo "ok - the gradebook adds up marks from before" || fail "old marks in the gradebook"
if run "$S"/migrations/20270101003500*.sql; then fail "a second run of migration 35 was accepted"; fi
if run "$WORK/undo34.sql"; then fail "migration 34 was undone under migration 35"; fi
ask "insert into public.course_grading (course_id, institution_id) select id, institution_id from public.courses where id = '00000000-0000-4000-8000-0000000000d1';
     insert into public.course_results (institution_id, course_id, enrolment_id, revision, total, total_marks, percent, rules, breakdown, released_at) select institution_id, course_id, id, 1, 50, 100, 50, '{}', '{}', now() from public.course_enrolments where course_id = '00000000-0000-4000-8000-0000000000d1' limit 1" >/dev/null
if run "$S"/rollback/20270101003500_*.sql; then fail "the rollback of migration 35 ran without being told to"; fi
echo "ok - a second run, an unconfirmed rollback and undoing in the wrong order are refused"
{ echo "set local semitree.delete_gradebook_data = 'yes';"; cat "$S"/rollback/20270101003500_*.sql; } > "$WORK/undo35.sql"
run "$WORK/undo35.sql" || { cat "$WORK/out"; fail "rollback of migration 35"; }
same "migration 35 undone"; verify "migration 35 undone"
[[ "$(ask "$MARKS35")" == "$MARKED" && "$(ask "$WORK31")" == "$HANDED" ]] && echo "ok - after its rollback all marks are there" || fail "marks after the rollback of migration 35"
[[ "$(schema)" == "$P7" ]] && echo "ok - after its rollback the whole schema is what it was before migration 35" || { diff <(echo "$P7") <(schema) | head -60; fail "the rollback of migration 35 left something"; }
run "$S"/migrations/20270101003500*.sql || { cat "$WORK/out"; fail "migration 35 again"; }
echo "ok - migration 35 can be applied again"

# Migration 36 (production readiness) on top: same totals, nothing changed; then its rollback.
SUMS36="select md5(string_agg(s::text, '' order by c.id, s.enrolment_id)) from public.courses c cross join lateral private.academic_standing(c.id, array(select id from public.course_enrolments where course_id = c.id), false) s"
P8="$(schema)"; SUMS="$(ask "$SUMS36")"; [[ -n "$SUMS" ]] || fail "no totals before migration 36"
run "$S"/migrations/20270101003600*.sql || { cat "$WORK/out"; fail "migration 36"; }
same "migration 36"; verify "migration 36"
bad="$(for v in college_onboarding course_classrooms verilog_assignments automatic_evaluation course_quizzes examinations gradebook production_readiness; do psql "$URL" -X -t -A -F '|' -f "$S/verify/verify_$v.sql"; done | grep -v '|OK$' | grep -v '|TO DO$' || true)"
# This database was made without migration 10, as the live one seems to be; the check has to notice.
[[ "$bad" == *"but not project_progress|FAIL" && "$(wc -l <<<"$bad")" == 1 ]] && echo "ok - migration 36: all check scripts say OK, and the missing migration 10 is found" || fail "migration 36: $bad"
[[ "$(ask "$SUMS36")" == "$SUMS" && "$(ask "$MARKS35")" == "$MARKED" && "$(ask "$WORK31")" == "$HANDED" ]] && echo "ok - every total and mark is what it was" || fail "totals after migration 36"
run "$S"/migrations/20270101003600*.sql || { cat "$WORK/out"; fail "a second run of migration 36"; }
run "$S"/rollback/20270101003600_*.sql || { cat "$WORK/out"; fail "rollback of migration 36"; }
[[ "$(schema)" == "$P8" && "$(ask "$SUMS36")" == "$SUMS" ]] && echo "ok - after its rollback the whole schema is what it was before migration 36" || { diff <(echo "$P8") <(schema) | head -60; fail "the rollback of migration 36 left something"; }
run "$S"/migrations/20270101003600*.sql || { cat "$WORK/out"; fail "migration 36 again"; }
echo "ok - migration 36 can be applied again"
