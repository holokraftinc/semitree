-- How long every page's requests take, as the person who opens it (after academic-load.sql). Prints ms; the second run of each counts, as on a server that is in use.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
create or replace function perf.as_(n int) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', perf.id(1, n), 'role', 'authenticated')::text, false) $$;
create or replace function perf.run(who text, what text, q text) returns table (person text, request text, ms numeric, kb numeric) language plpgsql as $$
declare t timestamptz; got text;
begin
  for i in 1..2 loop
    t := clock_timestamp();
    execute 'select string_agg(x::text, '','') from (' || q || ') x' into got;
    ms := round((extract(epoch from clock_timestamp() - t) * 1000)::numeric, 1);
  end loop;
  person := who; request := what; kb := round(coalesce(length(got), 0) / 1024.0, 1);
  return next;
end $$;
grant usage on schema perf to authenticated; grant execute on all functions in schema perf to authenticated;
create temp table timing (person text, request text, ms numeric, kb numeric); grant all on timing to authenticated;
set role authenticated;
select perf.as_(4001) \g /dev/null
insert into timing select r.* from (values
  ('my courses', $$select public.academic_list_courses()$$), ('course page', $$select public.academic_course_overview(perf.id(6, 0))$$), ('course rights', $$select public.academic_course_rights(perf.id(6, 0))$$),
  ('students of 600', $$select public.academic_list_enrolments(perf.id(6, 0))$$), ('students, search', $$select public.academic_list_enrolments(perf.id(6, 0), p_search => 'Person 12')$$), ('college''s students to enrol', $$select public.academic_course_directory(perf.id(6, 0), 'student')$$),
  ('teachers', $$select public.academic_list_course_staff(perf.id(6, 0))$$), ('topics', $$select * from public.course_topics where course_id = perf.id(6, 0)$$), ('materials', $$select * from public.course_resources where course_id = perf.id(6, 0) limit 1000$$), ('announcements', $$select * from public.course_announcements where course_id = perf.id(6, 0) limit 500$$),
  ('assignments', $$select public.academic_list_assignments(perf.id(6, 0))$$), ('submissions of 600', $$select public.academic_assignment_submissions(perf.id(10, 3))$$), ('submissions, last page', $$select public.academic_assignment_submissions(perf.id(10, 3), p_offset => 550)$$), ('one submission', $$select * from public.submission_versions where submission_id = (select id from public.assignment_submissions where assignment_id = perf.id(10, 3) limit 1)$$),
  ('feedback of one student', $$select * from public.teacher_feedback where enrolment_id = perf.id(8, 5)$$), ('question bank', $$select public.academic_list_questions(perf.id(2, 0), jsonb_build_object('bank', perf.id(11, 0)))$$), ('quizzes', $$select public.academic_list_quizzes(perf.id(6, 0))$$), ('quiz results of 600', $$select public.academic_quiz_results(perf.id(13, 1))$$),
  ('quiz questions', $$select public.academic_quiz_questions(perf.id(13, 1))$$), ('examinations', $$select public.academic_list_quizzes(perf.id(6, 0), 'exam')$$), ('examination monitor', $$select public.academic_exam_watch(perf.id(13, 7))$$), ('one attempt', $$select public.academic_review_exam((select id from public.assessment_attempts where assessment_id = perf.id(13, 7) limit 1))$$),
  ('gradebook of 600', $$select public.academic_gradebook(perf.id(6, 0))$$), ('gradebook export', $$select public.academic_export_gradebook(perf.id(6, 0))$$), ('grade history', $$select public.academic_grade_history(perf.id(6, 0))$$), ('course analytics', $$select public.academic_course_analytics(perf.id(6, 0))$$), ('course activity', $$select public.academic_course_activity(perf.id(6, 0))$$)) q (w, s), lateral perf.run('teacher', q.w, q.s) r;
select perf.as_(2) \g /dev/null
insert into timing select r.* from (values
  ('my courses', $$select public.academic_student_courses()$$), ('upcoming', $$select public.academic_student_items()$$), ('assignments', $$select public.academic_student_assignments()$$), ('quizzes', $$select public.academic_student_quizzes()$$), ('my marks', $$select public.academic_my_performance()$$), ('materials', $$select * from public.course_resources where course_id = perf.id(6, 0) limit 1000$$),
  ('notifications', $$select id, kind, data from public.notifications order by created_at desc limit 30$$), ('one assignment', $$select public.academic_my_assignment(perf.id(10, 9))$$), ('one quiz', $$select public.academic_my_quiz(perf.id(13, 1))$$), ('download my data', $$select public.export_my_data()$$)) q (w, s), lateral perf.run('student', q.w, q.s) r;
select perf.as_(0) \g /dev/null
insert into timing select r.* from (values
  ('overview', $$select public.academic_overview(perf.id(2, 0))$$), ('students of 4,000', $$select public.academic_list_members(perf.id(2, 0), '{student}')$$), ('students, last page', $$select public.academic_list_members(perf.id(2, 0), '{student}', p_offset => 3950)$$), ('students, search', $$select public.academic_list_members(perf.id(2, 0), '{student}', p_search => 'R0123')$$),
  ('courses', $$select public.academic_list_courses(perf.id(2, 0))$$), ('invitations', $$select public.academic_list_invitations(perf.id(2, 0))$$), ('activity', $$select public.academic_activity(perf.id(2, 0))$$), ('college analytics', $$select public.academic_college_analytics(perf.id(2, 0))$$), ('college export', $$select public.academic_export_college(perf.id(2, 0))$$),
  ('import of 1,000, preview', $$select public.academic_import_students(perf.id(2, 0), (select jsonb_agg(jsonb_build_object('email', 'new' || n || '@perf.test', 'name', 'New ' || n, 'roll_number', 'N' || n, 'department', 'D1', 'academic_year', '2026-27')) from generate_series(1, 1000) n))$$)) q (w, s), lateral perf.run('administrator', q.w, q.s) r;
reset role;
\pset footer off
select person, request, ms, kb from timing order by ms desc;
