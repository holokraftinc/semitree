-- Migration 18: Chip Lab HDL workspace (Chip Lab HDL Phase 1, 2026-12-20).
--
-- 1. Projects with more files: a design (project) may hold up to 64 text files in folders (was 16), and up to
--    1 MB of compressed text (was 256 KB). Project settings (top module, include folders, macros, simulation
--    settings, empty folders) live in the project as an ordinary file, chiplab.project.json, so versions, share
--    links, duplicates and exports carry them with no schema change.
-- 2. Compile and simulation history: public.chip_lab_runs, one row per run, owner only. The full log text goes to a
--    private Storage bucket (chip-lab-logs), not into the row.
--
-- Additive only: no existing row, policy or function result changes for designs that fit the old limits.

-- Needs migrations 15 (Chip Lab designs) and 16 (security hardening, which adds private.add_rate_limit) first.
do $$
begin
  if to_regclass('public.chip_lab_designs') is null or to_regclass('public.chip_lab_design_versions') is null then
    raise exception 'Run 20261213001500_chip_lab_projects.sql (Chip Lab designs) before this file.';
  end if;
  if to_regprocedure('private.add_rate_limit(regprocedure, text, integer, integer, text)') is null then
    raise exception 'Run 20261214001600_security_hardening.sql before this file.';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. larger projects
create or replace function public.chip_lab_files_ok(p_files jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select jsonb_typeof(p_files) = 'object'
     and (select count(*) from jsonb_object_keys(p_files)) between 1 and 64
     and not exists (
       select 1 from jsonb_each(p_files) e
        where jsonb_typeof(e.value) <> 'string' or e.key !~ '^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,127}$' or e.key ~ '\.\.'
     )
$$;

alter table public.chip_lab_designs drop constraint chip_lab_designs_files_check;
alter table public.chip_lab_designs add constraint chip_lab_designs_files_check
  check (jsonb_typeof(files) = 'object' and pg_column_size(files) <= 1048576);
alter table public.chip_lab_design_versions drop constraint chip_lab_design_versions_files_check;
alter table public.chip_lab_design_versions add constraint chip_lab_design_versions_files_check
  check (jsonb_typeof(files) = 'object' and pg_column_size(files) <= 1048576);
alter table public.chip_lab_shares drop constraint chip_lab_shares_content_check;
alter table public.chip_lab_shares add constraint chip_lab_shares_content_check
  check (jsonb_typeof(content) = 'object' and pg_column_size(content) <= 2097152);

-- The save function (behind migration 16's rate-limit wrapper) with the new limit in its message.
create or replace function private.chip_lab_save_design_impl(
  p_design_id uuid,
  p_expected_revision integer,
  p_mode text default 'save',
  p_name text default null,
  p_description text default null,
  p_files jsonb default null,
  p_top_module text default null,
  p_simulation_summary jsonb default null,
  p_clear_simulation boolean default false,
  p_label text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  d public.chip_lab_designs;
  make_version boolean;
  next_v integer;
begin
  if me is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  if p_mode not in ('save', 'autosave', 'overwrite') then
    raise exception 'Unknown save mode' using errcode = 'check_violation';
  end if;
  if p_files is not null and not public.chip_lab_files_ok(p_files) then
    raise exception 'These files can''t be saved (1 to 64 text files with simple names).' using errcode = 'check_violation';
  end if;
  if not public.chip_lab_summary_ok(p_simulation_summary) then
    raise exception 'That simulation summary isn''t valid' using errcode = 'check_violation';
  end if;

  select * into d from public.chip_lab_designs where id = p_design_id and user_id = me for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if d.revision is distinct from p_expected_revision then
    if p_mode <> 'overwrite' then
      return jsonb_build_object('status', 'conflict', 'revision', d.revision, 'updated_at', d.updated_at, 'version_number', d.version_number);
    end if;
    -- Keep the copy we are about to replace.
    perform public.chip_lab_add_version(d, public.chip_lab_next_version(d.id), 'before-overwrite', 'Kept before "keep my version"');
  end if;

  make_version := p_mode in ('save', 'overwrite')
    or coalesce((select max(created_at) from public.chip_lab_design_versions where design_id = d.id) < now() - interval '10 minutes', true);
  next_v := case when make_version then public.chip_lab_next_version(d.id) else d.version_number end;

  update public.chip_lab_designs set
    name = coalesce(nullif(btrim(p_name), ''), name),
    description = coalesce(p_description, description),
    files = coalesce(p_files, files),
    top_module = coalesce(p_top_module, top_module),
    simulation_summary = case when p_clear_simulation then null else coalesce(p_simulation_summary, simulation_summary) end,
    version_number = next_v,
    -- Never older than the stored copy, so migration 14's stale-write guard can't drop this save.
    client_updated_at = greatest(now(), d.client_updated_at + interval '1 millisecond')
  where id = d.id
  returning * into d;

  if make_version then
    perform public.chip_lab_add_version(d, next_v, case when p_mode = 'autosave' then 'autosave' else 'save' end, p_label);
  end if;

  return jsonb_build_object('status', 'saved', 'revision', d.revision, 'updated_at', d.updated_at, 'version_number', d.version_number, 'version_created', make_version);
end
$$;

-- ------------------------------------------------------------------ 2. compile and simulation history
create table public.chip_lab_runs (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade default auth.uid(),
  design_id       uuid not null references public.chip_lab_designs (id) on delete cascade,
  -- The design revision the editor was based on when the run started (the files may have had unsaved edits:
  -- files_sha256 identifies the exact text that ran).
  design_revision integer not null,
  kind            text not null check (kind in ('compile', 'simulate')),
  engine          text not null check (char_length(engine) between 1 and 60),
  engine_version  text not null check (char_length(engine_version) between 1 and 60),
  -- compile: success | preprocess-error | syntax-error | elaboration-error | failed | unsupported | rejected | cancelled | timeout | crashed
  -- simulate: completed | limit | compile-failed | unsupported | rejected | cancelled | timeout | crashed
  status          text not null check (status in ('success', 'preprocess-error', 'syntax-error', 'elaboration-error', 'failed', 'unsupported',
                                                  'rejected', 'cancelled', 'timeout', 'crashed', 'completed', 'limit', 'compile-failed')),
  verdict         text check (verdict in ('PASS', 'FAIL', 'INCOMPLETE')),
  top_module      text check (top_module ~ '^[A-Za-z_][A-Za-z0-9_$]{0,127}$'),
  exit_code       integer,
  duration_ms     integer not null check (duration_ms between 0 and 3600000),
  errors          integer not null default 0 check (errors between 0 and 100000),
  warnings        integer not null default 0 check (warnings between 0 and 100000),
  -- Short structured summary (first messages, end reason, simulated time, check counts). Never the full log.
  summary         jsonb not null default '{}'::jsonb check (jsonb_typeof(summary) = 'object' and pg_column_size(summary) <= 16384),
  -- The settings the run used (top, generation, include folders, macros, parameters, plusargs, limits).
  config          jsonb not null default '{}'::jsonb check (jsonb_typeof(config) = 'object' and pg_column_size(config) <= 16384),
  files_sha256    text check (files_sha256 ~ '^[0-9a-f]{64}$'),
  -- Object name in the chip-lab-logs bucket: <user id>/<design id>/<run id>.log, or null if the upload failed.
  log_path        text check (log_path is null or char_length(log_path) <= 200),
  log_bytes       integer check (log_bytes is null or log_bytes between 0 and 2097152),
  created_at      timestamptz not null default now()
);
create index chip_lab_runs_design_created on public.chip_lab_runs (design_id, created_at desc);
create index chip_lab_runs_user on public.chip_lab_runs (user_id);

alter table public.chip_lab_runs enable row level security;
revoke all on public.chip_lab_runs from anon, authenticated, public;
-- Owners read and delete their own runs; rows are only ever written by chip_lab_record_run below.
grant select, delete on public.chip_lab_runs to authenticated;
create policy "chip lab runs: owner" on public.chip_lab_runs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- How many runs each design keeps; older ones are removed when a new one is recorded.
create or replace function public.chip_lab_run_limit() returns integer language sql immutable set search_path = '' as $$ select 100 $$;

-- Records one finished run of the caller's design. Returns { "id", "removed_logs": [object names] }: the log
-- files of runs dropped by the 100-run limit, for the browser to delete from Storage.
create or replace function public.chip_lab_record_run(p_design_id uuid, p_run jsonb) returns jsonb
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

  insert into public.chip_lab_runs (id, user_id, design_id, design_revision, kind, engine, engine_version, status, verdict, top_module,
                                    exit_code, duration_ms, errors, warnings, summary, config, files_sha256, log_path, log_bytes)
  values (rid, me, d.id, coalesce((p_run ->> 'design_revision')::integer, d.revision), p_run ->> 'kind', p_run ->> 'engine', p_run ->> 'engine_version',
          p_run ->> 'status', nullif(p_run ->> 'verdict', ''), nullif(p_run ->> 'top_module', ''), (p_run ->> 'exit_code')::integer,
          greatest(0, least(3600000, coalesce((p_run ->> 'duration_ms')::integer, 0))),
          coalesce((p_run ->> 'errors')::integer, 0), coalesce((p_run ->> 'warnings')::integer, 0),
          coalesce(p_run -> 'summary', '{}'::jsonb), coalesce(p_run -> 'config', '{}'::jsonb), nullif(p_run ->> 'files_sha256', ''), lp,
          (p_run ->> 'log_bytes')::integer)
  returning * into r;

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
revoke all on function public.chip_lab_record_run(uuid, jsonb), public.chip_lab_run_limit() from public, anon;
grant execute on function public.chip_lab_record_run(uuid, jsonb) to authenticated;

do $$
begin
  -- Same throttle style as migration 16 (busy learners compile often; this only stops scripts).
  perform private.add_rate_limit('public.chip_lab_record_run(uuid, jsonb)'::regprocedure, 'user', 1200, 3600,
    'You are running very often. Please wait a few minutes and try again.');
end
$$;

-- ------------------------------------------------------------------ run logs in Storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('chip-lab-logs', 'chip-lab-logs', false, 2097152, array['text/plain'])
on conflict (id) do nothing;

-- <user id>/<design id>/<run id>.log; the user must own the design. (objects.name is spelled out: inside the
-- subquery a bare `name` would mean the design's name.) No update policy: a log is written once.
create policy "chip lab logs: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'chip-lab-logs' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "chip lab logs: owner uploads" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chip-lab-logs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.chip_lab_designs d where d.id::text = (storage.foldername(objects.name))[2] and d.user_id = (select auth.uid()))
    and objects.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.log$'
  );
create policy "chip lab logs: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'chip-lab-logs' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ------------------------------------------------------------------ personal data export
-- Same as migration 17, with chip_lab_runs added.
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
    'chip_lab_design_versions', 'chip_lab_shares', 'chip_lab_jobs', 'anonymous_imports', 'chip_lab_runs'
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
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;
