-- Puts back the functions that 20261222002300_chip_lab_simulation_studio.sql replaced, as migration 22 made them. Run it only in
-- the SQL Editor, only if that file caused a problem, and after undoing migration 24 if that is installed.
--
-- The new columns, the chip-lab-sim-inputs bucket and its policies stay: they hold students' run details, and nothing breaks
-- because they exist. Runs made afterwards are recorded without them, and can't be repeated with their original files. To go
-- forward again, run only parts 3 and 4 of 20261222002300 (from "recording a run" to the end).
do $$
begin
  if exists (select 1 from pg_trigger where tgname = 'zz_log_job') then
    raise exception 'Undo migration 24 first: supabase/rollback/20261223002400_chip_lab_release_hardening_rollback.sql';
  end if;
end $$;
begin;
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
  removed jsonb;
  removed_waves jsonb;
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
  -- A log or waveform must be in the caller's own folder for this design, named after the run.
  if lp is not null and lp <> me::text || '/' || d.id::text || '/' || rid::text || '.log' then
    raise exception 'That log path isn''t allowed' using errcode = 'check_violation';
  end if;
  if wp is not null and wp <> me::text || '/' || d.id::text || '/' || rid::text || '.vcd.gz' then
    raise exception 'That waveform path isn''t allowed' using errcode = 'check_violation';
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
                                    wave_path, wave_bytes, git_repo, git_branch, git_commit, git_dirty)
  values (rid, me, d.id, coalesce((p_run ->> 'design_revision')::integer, d.revision), p_run ->> 'kind', p_run ->> 'engine', p_run ->> 'engine_version',
          p_run ->> 'status', nullif(p_run ->> 'verdict', ''), nullif(p_run ->> 'top_module', ''), (p_run ->> 'exit_code')::integer,
          greatest(0, least(3600000, coalesce((p_run ->> 'duration_ms')::integer, 0))),
          coalesce((p_run ->> 'errors')::integer, 0), coalesce((p_run ->> 'warnings')::integer, 0),
          coalesce(p_run -> 'summary', '{}'::jsonb), coalesce(p_run -> 'config', '{}'::jsonb), nullif(p_run ->> 'files_sha256', ''), lp,
          (p_run ->> 'log_bytes')::integer, nullif(p_run ->> 'testbench', ''), wp, (p_run ->> 'wave_bytes')::integer,
          nullif(left(p_run ->> 'git_repo', 140), ''), nullif(left(p_run ->> 'git_branch', 255), ''),
          case when p_run ->> 'git_commit' ~ '^[0-9a-f]{40}$' then p_run ->> 'git_commit' end, (p_run ->> 'git_dirty')::boolean)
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
    select id, log_path, wave_path from public.chip_lab_runs
     where design_id = d.id and not kept
     order by created_at desc, id desc
    offset public.chip_lab_run_limit()
  ), gone as (
    delete from public.chip_lab_runs x using old where x.id = old.id returning old.log_path, old.wave_path
  )
  select coalesce(jsonb_agg(log_path) filter (where log_path is not null), '[]'::jsonb),
         removed_waves || coalesce(jsonb_agg(wave_path) filter (where wave_path is not null), '[]'::jsonb)
    into removed, removed_waves from gone;

  return jsonb_build_object('id', r.id, 'removed_logs', removed, 'removed_waves', removed_waves);
end
$$;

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
commit;
