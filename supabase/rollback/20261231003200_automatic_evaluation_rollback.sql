-- Undoes 20261231003200 (automatic evaluation). Run it only in the SQL Editor, and before the rollback of migration 31. Stop the worker first.
--
-- It DELETES every automatic evaluation, the frozen tests they were made with, the queue, the settings and the workers' tokens. Private test
-- cases lose what only automatic evaluation uses (testbench, mode, argument, time limit, partial marks, whether students see them).
-- Assignments, submissions, private testbenches, marks already in the gradebook and feedback stay.
-- As soon as there is an evaluation it stops, unless you say that you mean it by running this line first in the same query:
--     set local semitree.delete_evaluation_data = 'yes';
do $$
begin
  if to_regclass('public.assessment_pools') is not null then raise exception 'Undo the quizzes of courses (migration 33) first. Nothing was changed.'; end if;
  if to_regclass('public.evaluation_jobs') is null then raise exception 'Automatic evaluation isn''t here. Nothing was changed.'; end if;
  if (exists (select 1 from public.evaluation_jobs) or exists (select 1 from public.assignment_grading)) and coalesce(current_setting('semitree.delete_evaluation_data', true), '') <> 'yes' then
    raise exception 'There are evaluations. Nothing was changed. Read the top of this file first.';
  end if;
end $$;

drop trigger y_evaluate on public.submission_versions;
do $$
declare
  body text := pg_get_functiondef('public.academic_export_my_data()'::regprocedure);
  added constant text := $x$'evaluations', public.academic_my_evaluations(),
    'submissions', (select$x$;
begin
  if position(added in body) = 0 then raise exception 'academic_export_my_data() is not the version this file expects. Nothing was changed.'; end if;
  execute replace(body, added, $x$'submissions', (select$x$);
end $$;
drop function public.academic_grading(uuid), public.academic_save_grading(uuid, jsonb), public.academic_check_solution(uuid), public.academic_evaluate(uuid, uuid), public.academic_evaluations(uuid),
  public.academic_evaluation_list(uuid), public.academic_my_evaluations(uuid), public.evaluation_worker_claim(text, jsonb), public.evaluation_worker_heartbeat(text, uuid, uuid, jsonb),
  public.evaluation_worker_complete(text, uuid, uuid, jsonb), public.evaluation_worker_fail(text, uuid, uuid, text);
drop function private.academic_save_grading_impl(uuid, jsonb), private.academic_check_solution_impl(uuid), private.academic_evaluate_impl(uuid, uuid), private.evaluation_add_worker(text), private.evaluation_worker(text, jsonb), private.evaluation_sweep(), private.evaluation_give_back(public.evaluation_jobs, text, text),
  private.evaluation_store(public.evaluation_jobs, text, jsonb, text), private.evaluation_result_ok(jsonb, public.evaluation_configs), private.evaluation_judge(jsonb, jsonb), private.evaluation_lines(text),
  private.evaluation_check_solution(uuid), private.evaluation_overview(uuid), private.evaluation_staff(uuid, text[]), private.evaluation_on_hand_in(), private.evaluation_catch_up(uuid),
  private.evaluation_enqueue(uuid, uuid, text), private.evaluation_note(uuid, text, uuid, text), private.evaluation_ready(uuid), private.evaluation_config(uuid), private.evaluation_problems(uuid, boolean);
drop table public.submission_evaluations, public.evaluation_log, public.evaluation_jobs, public.evaluation_configs, public.assignment_grading;
drop table private.evaluation_workers;
drop function private.evaluation_frozen();

create or replace function private.academic_materials_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if not private.academic_test_cases_ok(new.test_cases) then
    raise exception 'Each private test case needs a name, and there can be at most 100.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
update public.assignment_materials m
   set test_cases = (select coalesce(jsonb_agg(x - 'testbench' - 'mode' - 'args' - 'seconds' - 'partial' - 'show' order by i), '[]') from jsonb_array_elements(m.test_cases) with ordinality t (x, i))
 where test_cases <> '[]'::jsonb;
drop function private.academic_private_cases_ok(jsonb);
revoke all on all functions in schema private from public, anon, authenticated;
