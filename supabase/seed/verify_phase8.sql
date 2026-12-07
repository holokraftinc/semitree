-- Semitree Phase 8: check the backend foundation. Read-only, safe to run any number of times. Every row should say "OK".
select 'tables exist' as check_item,
  case when (select count(*) from unnest(array['project_templates','learning_paths','lessons','quizzes','quiz_answer_keys','student_projects','project_notes','quiz_attempts']) t where to_regclass('public.' || t) is not null) = 8
       then 'OK' else 'MISSING: run 15_backend_foundation.sql' end as result
union all
select 'row level security on every new table',
  case when (select count(*) from pg_class where oid = any (array[to_regclass('public.project_templates'), to_regclass('public.learning_paths'), to_regclass('public.lessons'), to_regclass('public.quizzes'), to_regclass('public.quiz_answer_keys'), to_regclass('public.student_projects'), to_regclass('public.project_notes'), to_regclass('public.quiz_attempts')]) and relrowsecurity) = 8
       then 'OK' else 'MISSING: run 15_backend_foundation.sql' end
union all
select 'answer keys closed to visitors and learners',
  case when to_regclass('public.quiz_answer_keys') is not null
        and not has_table_privilege('anon', 'public.quiz_answer_keys', 'select') and not has_table_privilege('authenticated', 'public.quiz_answer_keys', 'select')
       then 'OK' else 'CHECK: a client role can read quiz_answer_keys' end
union all
select 'content is read-only for learners',
  case when to_regclass('public.quizzes') is not null
        and not exists (
          select 1 from pg_policies
           where schemaname = 'public' and tablename in ('quizzes', 'lessons', 'learning_paths', 'project_templates')
             and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
             and coalesce(qual, '') || coalesce(with_check, '') not like '%is_admin%')
       then 'OK' else 'CHECK: a learner can edit course content (only administrators may)' end
union all
select 'quiz grading function',
  case when to_regprocedure('public.submit_quiz_attempt(text,jsonb,integer)') is not null
        and has_function_privilege('authenticated', 'public.submit_quiz_attempt(text,jsonb,integer)', 'execute')
        and not has_function_privilege('anon', 'public.submit_quiz_attempt(text,jsonb,integer)', 'execute')
       then 'OK' else 'MISSING: run 15_backend_foundation.sql' end
union all
select 'buckets (avatars, project-attachments, student-submissions)',
  case when (select count(*) from storage.buckets where id in ('avatars', 'project-attachments', 'student-submissions')) = 3 then 'OK' else 'MISSING: run 15_backend_foundation.sql' end
union all
select 'private buckets stay private',
  case when (select count(*) from storage.buckets where id in ('project-attachments', 'student-submissions') and not public) = 2 then 'OK' else 'CHECK: a student bucket is public' end
union all
select 'course content loaded (30 quizzes, 23 lessons, 18 templates)',
  case when to_regclass('public.quizzes') is not null and (select count(*) from public.quizzes) >= 30 and (select count(*) from public.lessons) >= 23 and (select count(*) from public.project_templates) >= 18
       then 'OK' else 'MISSING: run 16_course_content.sql' end
union all
select 'every quiz has an answer key',
  case when to_regclass('public.quizzes') is not null and not exists (select 1 from public.quizzes q where not exists (select 1 from public.quiz_answer_keys k where k.quiz_id = q.id))
       then 'OK' else 'MISSING: run 16_course_content.sql' end
union all
select 'no answers in public questions',
  case when to_regclass('public.quizzes') is not null and not exists (select 1 from public.quizzes where questions::text like '%"explanation"%' or questions::text like '%"answer"%')
       then 'OK' else 'CHECK: a public question carries an answer' end
order by 1;
