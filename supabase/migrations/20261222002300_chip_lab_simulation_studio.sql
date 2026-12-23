-- Chip Lab Simulation Studio: what each simulation run keeps.
--
-- Runs stay in chip_lab_runs (one row a run, one log in chip-lab-logs, one waveform in chip-lab-waves). This adds:
--
-- * columns for what a simulation is identified by: when it started and ended, the configuration's name, the design top
--   next to the simulation top (top_module), separate fingerprints of the design and testbench files, the job's state,
--   the functional status, the status of each stage, where it ran, and the run it repeats.
-- * inputs_path: the exact files and settings the run used, gzipped, in the new private bucket chip-lab-sim-inputs at
--   <user id>/<design id>/<run id>.src.json.gz. This is what makes an old run repeatable after the project has changed.
--
-- It is safe to run again: what is already there is left as it is.
--
-- Nothing existing is changed or removed: runs recorded before this keep empty columns. Rows are still written only by
-- chip_lab_record_run (same rate limit, same ownership checks), and stay readable by their owner only.

do $$
begin
  if to_regclass('public.chip_lab_specs') is null then
    raise exception 'Run 20261220002200_chip_lab_project_workspace.sql (Chip Lab project workspace) before this file.';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. columns
alter table public.chip_lab_runs
  add column if not exists started_at        timestamptz,
  add column if not exists finished_at       timestamptz,
  add column if not exists config_name       text check (char_length(config_name) between 1 and 80),
  add column if not exists design_top        text check (design_top ~ '^[A-Za-z_][A-Za-z0-9_$]{0,127}$'),
  add column if not exists design_sha256     text check (design_sha256 ~ '^[0-9a-f]{64}$'),
  add column if not exists testbench_sha256  text check (testbench_sha256 ~ '^[0-9a-f]{64}$'),
  -- What happened to the job. It says nothing about whether the design is right: that is functional_status.
  add column if not exists sim_state         text check (sim_state in ('preparation-failed', 'compile-failed', 'elaboration-failed', 'simulation-failed', 'timed-out', 'cancelled', 'completed')),
  add column if not exists functional_status text check (functional_status in ('passed', 'failed', 'no-checks', 'inconclusive', 'not-run')),
  -- {"preparation", "compilation", "elaboration", "execution"}: succeeded | failed | unsupported | not-run | stopped
  add column if not exists stages            jsonb check (jsonb_typeof(stages) = 'object' and pg_column_size(stages) <= 1024),
  add column if not exists environment       text check (char_length(environment) <= 120),
  add column if not exists rerun_of          uuid,
  add column if not exists inputs_path       text check (char_length(inputs_path) <= 200),
  add column if not exists inputs_bytes      integer check (inputs_bytes between 0 and 1048576);

-- Only a simulation has these, a run that didn't finish can't have passed, and time doesn't run backwards.
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.chip_lab_runs'::regclass and conname = 'chip_lab_runs_sim_only') then
    alter table public.chip_lab_runs add constraint chip_lab_runs_sim_only check (kind = 'simulate' or (sim_state is null and functional_status is null and inputs_path is null));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.chip_lab_runs'::regclass and conname = 'chip_lab_runs_passed_means_completed') then
    alter table public.chip_lab_runs add constraint chip_lab_runs_passed_means_completed check (functional_status is distinct from 'passed' or (sim_state is not null and sim_state = 'completed'));
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.chip_lab_runs'::regclass and conname = 'chip_lab_runs_times') then
    alter table public.chip_lab_runs add constraint chip_lab_runs_times check (finished_at >= started_at);
  end if;
end $$;

-- ------------------------------------------------------------------ 2. private storage for the inputs
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('chip-lab-sim-inputs', 'chip-lab-sim-inputs', false, 1048576, array['application/gzip'])
on conflict (id) do nothing;

-- <user id>/<design id>/<run id>.src.json.gz; the user must own the project. No update policy: the inputs of a run are
-- never changed.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'chip lab sim inputs: owner reads') then
    create policy "chip lab sim inputs: owner reads" on storage.objects for select to authenticated
      using (bucket_id = 'chip-lab-sim-inputs' and (storage.foldername(name))[1] = (select auth.uid())::text);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'chip lab sim inputs: owner uploads') then
    create policy "chip lab sim inputs: owner uploads" on storage.objects for insert to authenticated
      with check (
        bucket_id = 'chip-lab-sim-inputs'
        and (storage.foldername(name))[1] = (select auth.uid())::text
        and exists (select 1 from public.chip_lab_designs d where d.id::text = (storage.foldername(objects.name))[2] and d.user_id = (select auth.uid()) and d.deleted_at is null)
        and objects.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.src\.json\.gz$'
      );
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'chip lab sim inputs: owner deletes') then
    create policy "chip lab sim inputs: owner deletes" on storage.objects for delete to authenticated
      using (bucket_id = 'chip-lab-sim-inputs' and (storage.foldername(name))[1] = (select auth.uid())::text);
  end if;
end $$;

-- ------------------------------------------------------------------ 3. recording a run
-- Same as migration 22, with the new columns, the check of inputs_path, and removed_inputs in the answer.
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
  wp text;
  sp text;
  removed jsonb;
  removed_waves jsonb;
  removed_inputs jsonb;
begin
  if me is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  if p_run is null or jsonb_typeof(p_run) <> 'object' or pg_column_size(p_run) > 600000 then
    raise exception 'That run record isn''t valid' using errcode = 'check_violation';
  end if;
  select * into d from public.chip_lab_designs where id = p_design_id and user_id = me;
  if not found then
    raise exception 'No such design' using errcode = '42501';
  end if;
  rid := coalesce(nullif(p_run ->> 'id', '')::uuid, gen_random_uuid());
  lp := nullif(p_run ->> 'log_path', '');
  wp := nullif(p_run ->> 'wave_path', '');
  sp := nullif(p_run ->> 'inputs_path', '');
  -- A log or waveform must be in the caller's own folder for this design, named after the run.
  if lp is not null and lp <> me::text || '/' || d.id::text || '/' || rid::text || '.log' then
    raise exception 'That log path isn''t allowed' using errcode = 'check_violation';
  end if;
  if wp is not null and wp <> me::text || '/' || d.id::text || '/' || rid::text || '.vcd.gz' then
    raise exception 'That waveform path isn''t allowed' using errcode = 'check_violation';
  end if;
  if sp is not null and sp <> me::text || '/' || d.id::text || '/' || rid::text || '.src.json.gz' then
    raise exception 'That path for the stored inputs isn''t allowed' using errcode = 'check_violation';
  end if;
  -- Everything but the coverage detail stays within the earlier 40 kB.
  if pg_column_size(p_run - 'coverage') > 40000 then
    raise exception 'That run record isn''t valid' using errcode = 'check_violation';
  end if;

  if p_run ? 'assertions' and (jsonb_typeof(p_run -> 'assertions') <> 'array' or jsonb_array_length(p_run -> 'assertions') > 500) then
    raise exception 'At most 500 assertion results per run' using errcode = 'check_violation';
  end if;
  if p_run ? 'coverage' and (jsonb_typeof(p_run -> 'coverage') <> 'array' or jsonb_array_length(p_run -> 'coverage') > 8) then
    raise exception 'At most 8 coverage results per run' using errcode = 'check_violation';
  end if;

  insert into public.chip_lab_runs (id, user_id, design_id, design_revision, kind, engine, engine_version, status, verdict, top_module,
                                    exit_code, duration_ms, errors, warnings, summary, config, files_sha256, log_path, log_bytes, testbench,
                                    wave_path, wave_bytes, git_repo, git_branch, git_commit, git_dirty,
                                    started_at, finished_at, config_name, design_top, design_sha256, testbench_sha256, sim_state, functional_status,
                                    stages, environment, rerun_of, inputs_path, inputs_bytes)
  values (rid, me, d.id, coalesce((p_run ->> 'design_revision')::integer, d.revision), p_run ->> 'kind', p_run ->> 'engine', p_run ->> 'engine_version',
          p_run ->> 'status', nullif(p_run ->> 'verdict', ''), nullif(p_run ->> 'top_module', ''), (p_run ->> 'exit_code')::integer,
          greatest(0, least(3600000, coalesce((p_run ->> 'duration_ms')::integer, 0))),
          coalesce((p_run ->> 'errors')::integer, 0), coalesce((p_run ->> 'warnings')::integer, 0),
          coalesce(p_run -> 'summary', '{}'::jsonb), coalesce(p_run -> 'config', '{}'::jsonb), nullif(p_run ->> 'files_sha256', ''), lp,
          (p_run ->> 'log_bytes')::integer, nullif(p_run ->> 'testbench', ''), wp, (p_run ->> 'wave_bytes')::integer,
          nullif(left(p_run ->> 'git_repo', 140), ''), nullif(left(p_run ->> 'git_branch', 255), ''),
          case when p_run ->> 'git_commit' ~ '^[0-9a-f]{40}$' then p_run ->> 'git_commit' end, (p_run ->> 'git_dirty')::boolean,
          (p_run ->> 'started_at')::timestamptz, (p_run ->> 'finished_at')::timestamptz, nullif(left(p_run ->> 'config_name', 80), ''),
          nullif(p_run ->> 'design_top', ''), nullif(p_run ->> 'design_sha256', ''), nullif(p_run ->> 'testbench_sha256', ''),
          nullif(p_run ->> 'sim_state', ''), nullif(p_run ->> 'functional_status', ''),
          case when jsonb_typeof(p_run -> 'stages') = 'object' then p_run -> 'stages' end, nullif(left(p_run ->> 'environment', 120), ''),
          -- The run it repeats, if that is a run of this project; it can be deleted later without touching this one.
          (select o.id from public.chip_lab_runs o where o.id = nullif(p_run ->> 'rerun_of', '')::uuid and o.design_id = d.id),
          sp, case when sp is not null then (p_run ->> 'inputs_bytes')::integer end)
  returning * into r;

  insert into public.chip_lab_run_assertions (run_id, user_id, design_id, file, line, label, kind, status, pass_count, fail_count, message)
  select r.id, me, d.id, a ->> 'file', (a ->> 'line')::integer, nullif(a ->> 'label', ''), a ->> 'kind', a ->> 'status',
         coalesce((a ->> 'pass_count')::integer, 0), coalesce((a ->> 'fail_count')::integer, 0), nullif(left(a ->> 'message', 300), '')
    from jsonb_array_elements(coalesce(p_run -> 'assertions', '[]'::jsonb)) a;

  insert into public.chip_lab_run_coverage (run_id, user_id, design_id, category, metric, covered, total, source, items)
  select r.id, me, d.id, c ->> 'category', c ->> 'metric', (c ->> 'covered')::integer, (c ->> 'total')::integer, c ->> 'source',
         coalesce(c -> 'items', '[]'::jsonb)
    from jsonb_array_elements(coalesce(p_run -> 'coverage', '[]'::jsonb)) c;

  -- Keep only the newest waveforms of the design (and those of runs kept as evidence).
  with old as (
    select id, wave_path from public.chip_lab_runs
     where design_id = d.id and wave_path is not null and not kept
     order by created_at desc, id desc
    offset public.chip_lab_wave_limit()
  ), cleared as (
    update public.chip_lab_runs x set wave_path = null from old where x.id = old.id returning old.wave_path
  )
  select coalesce(jsonb_agg(wave_path), '[]'::jsonb) into removed_waves from cleared;

  with old as (
    select id, log_path, wave_path, inputs_path from public.chip_lab_runs
     where design_id = d.id and not kept
     order by created_at desc, id desc
    offset public.chip_lab_run_limit()
  ), gone as (
    delete from public.chip_lab_runs x using old where x.id = old.id returning old.log_path, old.wave_path, old.inputs_path
  )
  select coalesce(jsonb_agg(log_path) filter (where log_path is not null), '[]'::jsonb),
         removed_waves || coalesce(jsonb_agg(wave_path) filter (where wave_path is not null), '[]'::jsonb),
         coalesce(jsonb_agg(inputs_path) filter (where inputs_path is not null), '[]'::jsonb)
    into removed, removed_waves, removed_inputs from gone;

  return jsonb_build_object('id', r.id, 'removed_logs', removed, 'removed_waves', removed_waves, 'removed_inputs', removed_inputs);
end
$$;
revoke all on function private.chip_lab_record_run_impl(uuid, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ 4. delete forever
-- Same as migration 22, and also lists the stored inputs to remove.
create or replace function public.chip_lab_purge_design(p_design uuid, p_confirm text, p_keep_reports boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); d public.chip_lab_designs; out jsonb; kept integer;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into d from public.chip_lab_designs where id = p_design and user_id = me;
  if not found then raise exception 'No such project' using errcode = '42501'; end if;
  if d.deleted_at is null then raise exception 'Move the project to the trash before deleting it forever' using errcode = 'check_violation'; end if;
  if btrim(coalesce(p_confirm, '')) <> btrim(d.name) then raise exception 'Type the project''s name to confirm' using errcode = 'check_violation'; end if;
  out := jsonb_build_object(
    'logs', coalesce((select jsonb_agg(log_path) from public.chip_lab_runs where design_id = d.id and log_path is not null), '[]'::jsonb),
    'waves', coalesce((select jsonb_agg(wave_path) from public.chip_lab_runs where design_id = d.id and wave_path is not null), '[]'::jsonb),
    'inputs', coalesce((select jsonb_agg(inputs_path) from public.chip_lab_runs where design_id = d.id and inputs_path is not null), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(p) from (
                   select storage_path p from public.chip_lab_artifacts where design_id = d.id
                   union all select file_path from public.chip_lab_spec_versions where design_id = d.id and file_path is not null) x), '[]'::jsonb));
  if not coalesce(p_keep_reports, true) then
    delete from public.chip_lab_verification_reports where design_id = d.id;
  end if;
  select count(*) into kept from public.chip_lab_verification_reports where design_id = d.id;
  delete from public.chip_lab_designs where id = d.id;
  return out || jsonb_build_object('reports_kept', kept);
end $$;
revoke all on function public.chip_lab_purge_design(uuid, text, boolean) from public, anon;
grant execute on function public.chip_lab_purge_design(uuid, text, boolean) to authenticated;
