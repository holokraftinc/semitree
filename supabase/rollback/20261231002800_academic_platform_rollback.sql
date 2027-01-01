-- Undoes 20261231002600, 002700 and 002800 (the academic platform), all three together. Run it only in the SQL Editor.
--
-- It DELETES every college, course, enrolment, submission, attempt and mark. So it stops, and changes nothing, as soon as
-- there is one college, unless you say that you mean it by running this line first in the same query:
--     set local semitree.delete_academic_data = 'yes';
-- Accounts, profiles, public quizzes and everything in the Chip Lab stay as they are: none of it was changed.
do $$
declare n bigint;
begin
  if to_regclass('public.institution_contacts') is not null then
    raise exception 'Undo migration 29 first (20261231002900_college_onboarding_rollback.sql). Nothing was changed.';
  end if;
  if to_regclass('public.institutions') is not null then
    execute 'select count(*) from public.institutions' into n;
    if n > 0 and coalesce(current_setting('semitree.delete_academic_data', true), '') <> 'yes' then
      raise exception 'There are % colleges. Nothing was changed. Read the top of this file first.', n;
    end if;
  end if;
end $$;
drop table if exists public.teacher_feedback, public.grade_entries, public.grade_items, public.assessment_marks, public.assessment_answers, public.assessment_attempts,
  public.assessment_items, public.assessments, public.bank_question_keys, public.bank_questions, public.question_banks, public.submission_versions,
  public.assignment_submissions, public.assignment_materials, public.assignments, public.course_resources, public.course_announcements, public.course_join_codes,
  public.course_enrolments, public.course_staff, public.course_sections, public.courses, public.academic_audit_log, public.institution_invitations,
  public.institution_memberships, public.academic_terms, public.departments, public.institutions, private.platform_admins cascade;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.proname like 'academic\_%' loop
    execute format('drop function if exists %s cascade', f);
  end loop;
end $$;
