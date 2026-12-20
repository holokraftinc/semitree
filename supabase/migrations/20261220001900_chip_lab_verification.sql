-- Chip Lab Phase 2 of the design and verification environment: testbench runs and assertion results.
--
-- * chip_lab_runs gains the testbench file a simulation ran.
-- * chip_lab_run_assertions: one row per assertion site a run reported on (file, line, label, kind, status and how
--   many times it passed and failed). Statuses are only what the engine can really tell: passed, failed,
--   not-executed, unsupported (the engine can't run it; the run was refused), unobservable (it ran, but this
--   engine can't count its passes), disabled (kept for engines that support $assertoff; never set by the browser
--   engine, which has no $assertoff).
-- * Rows are written only by chip_lab_record_run (same rate limit as before); owners may read and delete them.

-- Needs migration 18 (20261220001800_chip_lab_workspace.sql), which creates chip_lab_runs, first.
do $$
begin
  if to_regclass('public.chip_lab_runs') is null then
    raise exception 'Run 20261220001800_chip_lab_workspace.sql (Chip Lab run history) before this file.';
  end if;
end $$;

alter table public.chip_lab_runs add column testbench text check (testbench is null or char_length(testbench) between 1 and 128);
create index chip_lab_runs_testbench on public.chip_lab_runs (design_id, testbench, created_at desc);

create table public.chip_lab_run_assertions (
  id          bigint generated always as identity primary key,
  run_id      uuid not null references public.chip_lab_runs (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade default auth.uid(),
  design_id   uuid not null references public.chip_lab_designs (id) on delete cascade,
  file        text not null check (char_length(file) between 1 and 128),
  line        integer not null check (line between 1 and 10000000),
  label       text check (label is null or char_length(label) <= 128),
  kind        text not null check (kind in ('immediate', 'concurrent', 'deferred')),
  status      text not null check (status in ('passed', 'failed', 'not-executed', 'unsupported', 'unobservable', 'disabled')),
  pass_count  integer not null default 0 check (pass_count between 0 and 2147483647),
  fail_count  integer not null default 0 check (fail_count between 0 and 2147483647),
  message     text check (message is null or char_length(message) <= 300)
);
create index chip_lab_run_assertions_run on public.chip_lab_run_assertions (run_id);
create index chip_lab_run_assertions_user on public.chip_lab_run_assertions (user_id);
create index chip_lab_run_assertions_design on public.chip_lab_run_assertions (design_id);

alter table public.chip_lab_run_assertions enable row level security;
revoke all on public.chip_lab_run_assertions from anon, authenticated, public;
grant select, delete on public.chip_lab_run_assertions to authenticated;
create policy "chip lab run assertions: owner" on public.chip_lab_run_assertions for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- The record function's body (migration 16's rate-limit wrapper calls private.chip_lab_record_run_impl), now with
-- the testbench and the assertion results.
create or replace function private.chip_lab_record_run_impl(p_design_id uuid, p_run jsonb) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  d public.chip_lab_designs;
  r public.chip_lab_runs;
  rid uuid;
  lp text;
  removed jsonb;
begin
  if me is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  if p_run is null or jsonb_typeof(p_run) <> 'object' or pg_column_size(p_run) > 40000 then
    raise exception 'That run record isn''t valid' using errcode = 'check_violation';
  end if;
  select * into d from public.chip_lab_designs where id = p_design_id and user_id = me;
  if not found then
    raise exception 'No such design' using errcode = '42501';
  end if;
  rid := coalesce(nullif(p_run ->> 'id', '')::uuid, gen_random_uuid());
  lp := nullif(p_run ->> 'log_path', '');
  -- A log must be in the caller's own folder for this design, named after the run.
  if lp is not null and lp <> me::text || '/' || d.id::text || '/' || rid::text || '.log' then
    raise exception 'That log path isn''t allowed' using errcode = 'check_violation';
  end if;

  if p_run ? 'assertions' and (jsonb_typeof(p_run -> 'assertions') <> 'array' or jsonb_array_length(p_run -> 'assertions') > 500) then
    raise exception 'At most 500 assertion results per run' using errcode = 'check_violation';
  end if;

  insert into public.chip_lab_runs (id, user_id, design_id, design_revision, kind, engine, engine_version, status, verdict, top_module,
                                    exit_code, duration_ms, errors, warnings, summary, config, files_sha256, log_path, log_bytes, testbench)
  values (rid, me, d.id, coalesce((p_run ->> 'design_revision')::integer, d.revision), p_run ->> 'kind', p_run ->> 'engine', p_run ->> 'engine_version',
          p_run ->> 'status', nullif(p_run ->> 'verdict', ''), nullif(p_run ->> 'top_module', ''), (p_run ->> 'exit_code')::integer,
          greatest(0, least(3600000, coalesce((p_run ->> 'duration_ms')::integer, 0))),
          coalesce((p_run ->> 'errors')::integer, 0), coalesce((p_run ->> 'warnings')::integer, 0),
          coalesce(p_run -> 'summary', '{}'::jsonb), coalesce(p_run -> 'config', '{}'::jsonb), nullif(p_run ->> 'files_sha256', ''), lp,
          (p_run ->> 'log_bytes')::integer, nullif(p_run ->> 'testbench', ''))
  returning * into r;

  -- One row per assertion site the run reported on (Phase 2). Checked by the table's constraints.
  insert into public.chip_lab_run_assertions (run_id, user_id, design_id, file, line, label, kind, status, pass_count, fail_count, message)
  select r.id, me, d.id, a ->> 'file', (a ->> 'line')::integer, nullif(a ->> 'label', ''), a ->> 'kind', a ->> 'status',
         coalesce((a ->> 'pass_count')::integer, 0), coalesce((a ->> 'fail_count')::integer, 0), nullif(left(a ->> 'message', 300), '')
    from jsonb_array_elements(coalesce(p_run -> 'assertions', '[]'::jsonb)) a;

  with old as (
    select id, log_path from public.chip_lab_runs
     where design_id = d.id
     order by created_at desc, id desc
    offset public.chip_lab_run_limit()
  ), gone as (
    delete from public.chip_lab_runs x using old where x.id = old.id returning old.log_path
  )
  select coalesce(jsonb_agg(log_path) filter (where log_path is not null), '[]'::jsonb) into removed from gone;

  return jsonb_build_object('id', r.id, 'removed_logs', removed);
end
$$;
revoke all on function private.chip_lab_record_run_impl(uuid, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ personal data export
create or replace function public.export_my_data() returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  t text;
  rows jsonb;
  out jsonb;
begin
  if me is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  out := jsonb_build_object(
    'format', 'semitree.account-export',
    'version', 1,
    'exported_at', now(),
    'user_id', me,
    'profile', (select to_jsonb(p) from public.profiles p where p.id = me)
  );
  foreach t in array array[
    'user_preferences', 'saved_explorations', 'exploration_shares', 'exploration_notes', 'bookmarks',
    'learning_progress', 'learning_activity', 'project_progress', 'student_projects', 'project_notes',
    'quiz_attempts', 'quiz_attempt_answers', 'student_locations', 'chip_lab_profiles', 'chip_lab_designs',
    'chip_lab_design_versions', 'chip_lab_shares', 'chip_lab_jobs', 'anonymous_imports', 'chip_lab_runs', 'chip_lab_run_assertions'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x where x.user_id = $1', t)
        into rows using me;
      out := out || jsonb_build_object(t, rows);
    end if;
  end loop;
  return out;
end
$$;
