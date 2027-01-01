-- A large college beside four small ones, for measuring (scripts/perf/academic-perf.sh). Only ever on a throwaway database: it switches the triggers off.
-- 4,000 students, 200 teachers, 120 courses of 120 students and one of 600; 12 assignments, 6 quizzes and 2 examinations in each; what comes with them.
\set ON_ERROR_STOP 1
begin;
set local session_replication_role = replica;
create schema if not exists perf;
create function perf.id(kind int, n int) returns uuid language sql immutable as $$ select (lpad(kind::text, 8, '0') || '-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
insert into auth.users (id, email, email_confirmed_at) select perf.id(1, n), 'u' || n || '@perf.test', now() from generate_series(0, 4300) n;
insert into public.profiles (id) select id from auth.users where email like '%@perf.test' on conflict do nothing;
insert into public.institutions (id, name, country, status) select perf.id(2, n), 'College ' || n, 'India', 'approved' from generate_series(0, 4) n;
insert into public.departments (id, institution_id, name, code) select perf.id(3, n), perf.id(2, 0), 'Department ' || n, 'D' || n from generate_series(1, 8) n;
insert into public.academic_terms (id, institution_id, academic_year, name, starts_on, ends_on, status) values (perf.id(4, 1), perf.id(2, 0), '2026-27', 'Even', '2027-01-04', '2027-05-30', 'active');
-- 0 is the administrator, 1 to 4000 are students, 4001 to 4200 teachers.
insert into public.institution_memberships (id, institution_id, user_id, role, department_id, display_name, roll_number, academic_year)
  select perf.id(5, n), perf.id(2, 0), perf.id(1, n), case when n = 0 then 'institution_admin' when n <= 4000 then 'student' else 'faculty' end, case when n > 0 then perf.id(3, n % 8 + 1) end, 'Person ' || n, case when n between 1 and 4000 then 'R' || lpad(n::text, 5, '0') end, case when n between 1 and 4000 then '2026-27' end
    from generate_series(0, 4200) n;
insert into public.courses (id, institution_id, department_id, term_id, code, title, status) select perf.id(6, c), perf.id(2, 0), perf.id(3, c % 8 + 1), perf.id(4, 1), 'C' || c, 'Course ' || c, 'active' from generate_series(0, 120) c;
insert into public.course_sections (id, institution_id, course_id, name) select perf.id(7, c * 10 + s), perf.id(2, 0), perf.id(6, c), chr(64 + s) from generate_series(0, 120) c, generate_series(1, 4) s;
insert into public.course_staff (institution_id, course_id, membership_id, role) select perf.id(2, 0), perf.id(6, c), perf.id(5, 4001 + c), 'instructor' from generate_series(0, 120) c;
-- Course 0 has 600 students, the others 120.
insert into public.course_enrolments (id, institution_id, course_id, section_id, membership_id, status)
  select perf.id(8, c * 1000 + s), perf.id(2, 0), perf.id(6, c), perf.id(7, c * 10 + s % 4 + 1), perf.id(5, (c * 37 + s) % 4000 + 1), 'active' from generate_series(0, 120) c, generate_series(1, 600) s where c = 0 or s <= 120;
insert into public.course_topics (id, institution_id, course_id, title, position, status) select perf.id(9, c * 100 + t), perf.id(2, 0), perf.id(6, c), 'Topic ' || t, t, 'published' from generate_series(0, 120) c, generate_series(1, 12) t;
insert into public.course_resources (institution_id, course_id, topic_id, kind, title, url, status) select perf.id(2, 0), perf.id(6, c), perf.id(9, c * 100 + r % 12 + 1), 'link', 'Material ' || r, 'https://example.org', 'published' from generate_series(0, 120) c, generate_series(1, 60) r;
insert into public.course_announcements (institution_id, course_id, title, body, status, published_at) select perf.id(2, 0), perf.id(6, c), 'News ' || r, repeat('text ', 50), 'published', now() - r * interval '1 day' from generate_series(0, 120) c, generate_series(1, 30) r;
-- Assignments with two versions handed in by four out of five.
insert into public.assignments (id, institution_id, course_id, title, max_marks, status, due_at, type_id, submission_format, topic_id, published_at) select perf.id(10, c * 100 + a), perf.id(2, 0), perf.id(6, c), 'Assignment ' || a, 10, 'published', now() + (a - 8) * interval '5 days', 'write_module', 'files', perf.id(9, c * 100 + a), now() - interval '60 days' from generate_series(0, 120) c, generate_series(1, 12) a;
insert into public.assignment_submissions (id, institution_id, course_id, assignment_id, enrolment_id, current_version, submitted_at, status)
  select md5('s' || a.id || e.id)::uuid, a.institution_id, a.course_id, a.id, e.id, 2, now() - random() * interval '70 days', 'submitted' from public.assignments a join public.course_enrolments e using (course_id) where a.due_at < now() + interval '2 days' and abs(hashtext(a.id::text || e.id)) % 5 > 0;
insert into public.submission_versions (submission_id, enrolment_id, version_number, files, content_sha256, submitted_at, is_late)
  select s.id, s.enrolment_id, v, jsonb_build_object('design.v', repeat('assign y = a & b; // ' || s.id || E'\n', 60)), md5(s.id::text || v) || md5(s.id::text || v), s.submitted_at, false from public.assignment_submissions s, generate_series(1, 2) v;
-- Question banks, quizzes and examinations, with attempts.
insert into public.question_banks (id, institution_id, course_id, name) select perf.id(11, c), perf.id(2, 0), perf.id(6, c), 'Bank' from generate_series(0, 120) c;
insert into public.bank_questions (id, institution_id, bank_id, kind, prompt, body, topic, status) select perf.id(12, c * 100 + q), perf.id(2, 0), perf.id(11, c), 'mcq', 'Question ' || q || ' of course ' || c, '{"options": ["A", "B", "C", "D"]}', 'Topic ' || q % 7, 'active' from generate_series(0, 120) c, generate_series(1, 90) q;
insert into public.assessments (id, institution_id, course_id, kind, exam_type, title, status, opens_at, closes_at, duration_minutes, published_at) select perf.id(13, c * 10 + k), perf.id(2, 0), perf.id(6, c), case when k > 6 then 'exam' else 'quiz' end, case when k > 6 then 'theory' end, 'Test ' || k, 'published', now() - (80 - k * 9) * interval '1 day', now() - (79 - k * 9) * interval '1 day', 30, now() - interval '90 days' from generate_series(0, 120) c, generate_series(1, 8) k;
insert into public.assessment_items (institution_id, assessment_id, question_id, position, marks) select perf.id(2, 0), perf.id(13, c * 10 + k), perf.id(12, c * 100 + (k - 1) * 10 + q), q, 1 from generate_series(0, 120) c, generate_series(1, 8) k, generate_series(1, 10) q;
insert into public.assessment_attempts (id, institution_id, course_id, assessment_id, enrolment_id, attempt_number, status, started_at, deadline_at, submitted_at, paper)
  select md5('t' || a.id || e.id)::uuid, a.institution_id, a.course_id, a.id, e.id, 1, 'submitted', a.opens_at, a.opens_at + interval '30 minutes', a.opens_at + interval '25 minutes',
         (select jsonb_agg(jsonb_build_object('question_id', i.question_id, 'kind', 'mcq', 'prompt', 'Question', 'body', '{"options": ["A", "B", "C", "D"]}'::jsonb, 'marks', 1) order by i.position) from public.assessment_items i where i.assessment_id = a.id)
    from public.assessments a join public.course_enrolments e using (course_id) where abs(hashtext(a.id::text || e.id)) % 10 > 0;
insert into public.assessment_answers (attempt_id, enrolment_id, question_id, response) select t.id, t.enrolment_id, i.question_id, '1' from public.assessment_attempts t join public.assessment_items i using (assessment_id);
insert into public.assessment_marks (attempt_id, enrolment_id, assessment_id, question_id, marks, max_marks, source) select t.id, t.enrolment_id, t.assessment_id, i.question_id, abs(hashtext(t.id::text || i.question_id)) % 2, 1, 'automatic' from public.assessment_attempts t join public.assessment_items i using (assessment_id);
insert into public.assessment_results (attempt_id, enrolment_id, assessment_id, score, total_marks, correct, partly, incorrect, unanswered, waiting, seconds) select attempt_id, enrolment_id, assessment_id, sum(marks), 10, sum(marks), 0, 10 - sum(marks), 0, 0, 900 from public.assessment_marks group by 1, 2, 3;
-- The gradebook.
insert into public.grade_items (institution_id, course_id, assignment_id, title, max_marks, released_at) select institution_id, course_id, id, title, max_marks, now() from public.assignments;
insert into public.grade_items (institution_id, course_id, assessment_id, title, max_marks, released_at) select institution_id, course_id, id, title, 10, now() from public.assessments;
insert into public.grade_entries (institution_id, course_id, grade_item_id, enrolment_id, marks, source) select g.institution_id, g.course_id, g.id, s.enrolment_id, 7, 'teacher' from public.grade_items g join public.assignment_submissions s on s.assignment_id = g.assignment_id where abs(hashtext(s.id::text)) % 4 > 0;
insert into public.grade_entries (institution_id, course_id, grade_item_id, enrolment_id, marks, source) select g.institution_id, g.course_id, g.id, r.enrolment_id, r.score, 'automatic' from public.grade_items g join public.assessment_results r on r.assessment_id = g.assessment_id;
insert into public.teacher_feedback (institution_id, course_id, grade_item_id, enrolment_id, body, status) select institution_id, course_id, grade_item_id, enrolment_id, 'Good work', 'published' from public.grade_entries where abs(hashtext(id::text)) % 5 = 0;
-- What gathers over the months.
insert into public.notifications (user_id, kind, institution_id, data) select m.user_id, 'quiz_published', m.institution_id, '{"title": "Quiz"}' from public.institution_memberships m, generate_series(1, 60) where m.role = 'student' and m.institution_id = perf.id(2, 0);
insert into public.academic_audit_log (institution_id, course_id, action, entity, entity_id, detail, occurred_at) select institution_id, course_id, 'insert', 'grade_entries', id, jsonb_build_object('enrolment_id', enrolment_id, 'grade_item_id', grade_item_id, 'new', jsonb_build_object('marks', marks)), now() - random() * interval '80 days' from public.grade_entries;
insert into public.institution_invitations (institution_id, email, role, display_name, roll_number, status, expires_at) select perf.id(2, 0), 'i' || n || '@perf.test', 'student', 'Invited ' || n, 'I' || n, 'pending', now() + interval '9 days' from generate_series(1, 2000) n;
set local session_replication_role = origin;
commit;
analyze;
