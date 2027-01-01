-- The evaluation queue after a deadline: 5,000 hand-ins wait, and a worker takes and answers 50 of them (after academic-load.sql). Undone at the end.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
begin;
create temp table t (what text, ms numeric, rows bigint);
do $$
declare k text := private.evaluation_add_worker('perf'); cfg uuid; at timestamptz; j jsonb; n int := 0;
begin
  set local session_replication_role = replica;
  insert into public.evaluation_configs (institution_id, course_id, assignment_id, version_number, testbench_version, scoring_version, method, compile_marks, auto_marks, max_marks, tests_sha256, scoring_sha256, tests, files, top_module)
    select a.institution_id, a.course_id, a.id, 1, 1, 1, 'proportional', 0, 10, 10, repeat('a', 64), repeat('a', 64), '[{"n":1,"name":"t","marks":10,"testbench":"tb","args":[],"seconds":5,"expected":"PASS","visibility":"private"}]', '[{"path":"tb.v","content":"module tb; endmodule"}]', 'top'
    from public.assignments a where a.id = perf.id(10, 3) returning id into cfg;
  insert into public.evaluation_jobs (institution_id, course_id, assignment_id, config_id, kind, reason, submission_version_id, enrolment_id)
    select s.institution_id, s.course_id, s.assignment_id, cfg, 'submission', 'hand_in', v.id, s.enrolment_id from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id limit 5000;
  set local session_replication_role = origin;
  for i in 1..50 loop
    at := clock_timestamp(); j := public.evaluation_worker_claim(k);
    insert into t values ('claim', extract(epoch from clock_timestamp() - at) * 1000, 1);
    at := clock_timestamp(); perform public.evaluation_worker_fail(k, (j ->> 'job')::uuid, (j ->> 'lease')::uuid, 'perf');
    insert into t values ('give back', extract(epoch from clock_timestamp() - at) * 1000, 1);
  end loop;
end $$;
\pset footer off
select what, count(*) as calls, round(avg(ms), 2) as average_ms, round(max(ms), 2) as longest_ms from t group by 1 order by 1;
rollback;
