-- Chip Lab Phase 3 of the design and verification environment: stored waveforms and coverage results.
--
-- * chip_lab_runs gains wave_path / wave_bytes: the run's waveform (VCD), gzip-compressed, in the private
--   chip-lab-waves bucket at <user id>/<design id>/<run id>.vcd.gz. Only the newest 20 waveforms of a design are kept
--   (older runs keep their row, report and log; their waveform file is removed).
-- * chip_lab_run_coverage: one row per coverage metric a run really measured. Categories are kept apart (code,
--   functional, assertion) and never added together. The browser engine measures only toggle coverage (from the
--   waveform) and assertion coverage (from the assertion counters); other metrics are not recorded at all rather
--   than recorded as zero.
-- * Rows are written only by chip_lab_record_run (same rate limit); owners may read and delete them.

-- Needs migration 19 (20261220001900_chip_lab_verification.sql) first.
do $$
begin
  if to_regclass('public.chip_lab_run_assertions') is null then
    raise exception 'Run 20261220001900_chip_lab_verification.sql (Chip Lab verification) before this file.';
  end if;
end $$;

alter table public.chip_lab_runs
  add column wave_path text check (wave_path is null or char_length(wave_path) <= 200),
  add column wave_bytes integer check (wave_bytes is null or wave_bytes between 0 and 2147483647);

create table public.chip_lab_run_coverage (
  id          bigint generated always as identity primary key,
  run_id      uuid not null references public.chip_lab_runs (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade default auth.uid(),
  design_id   uuid not null references public.chip_lab_designs (id) on delete cascade,
  category    text not null check (category in ('code', 'functional', 'assertion')),
  metric      text not null check (metric in ('toggle', 'line', 'branch', 'expression', 'fsm', 'covergroup', 'cover-property', 'assertion')),
  covered     integer not null check (covered >= 0),
  total       integer not null check (total >= 0 and covered <= total),
  -- How it was measured, in words (shown with the number).
  source      text not null check (char_length(source) between 1 and 300),
  -- Per-item detail (e.g. one entry per signal), at most 2000 entries.
  items       jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 2000 and pg_column_size(items) <= 400000),
  created_at  timestamptz not null default now(),
  unique (run_id, metric),
  check ((category = 'code') = (metric in ('toggle', 'line', 'branch', 'expression', 'fsm'))
     and (category = 'functional') = (metric in ('covergroup', 'cover-property'))
     and (category = 'assertion') = (metric = 'assertion'))
);
create index chip_lab_run_coverage_design on public.chip_lab_run_coverage (design_id, created_at desc);
create index chip_lab_run_coverage_user on public.chip_lab_run_coverage (user_id);
alter table public.chip_lab_run_coverage enable row level security;
revoke all on public.chip_lab_run_coverage from anon, authenticated, public;
grant select, delete on public.chip_lab_run_coverage to authenticated;
create policy "chip lab run coverage: owner" on public.chip_lab_run_coverage for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create or replace function public.chip_lab_wave_limit() returns integer language sql immutable set search_path = '' as $$ select 20 $$;

-- The record function's body (migration 16's rate-limit wrapper calls private.chip_lab_record_run_impl), now with
-- the stored waveform and the coverage results.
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
                                    wave_path, wave_bytes)
  values (rid, me, d.id, coalesce((p_run ->> 'design_revision')::integer, d.revision), p_run ->> 'kind', p_run ->> 'engine', p_run ->> 'engine_version',
          p_run ->> 'status', nullif(p_run ->> 'verdict', ''), nullif(p_run ->> 'top_module', ''), (p_run ->> 'exit_code')::integer,
          greatest(0, least(3600000, coalesce((p_run ->> 'duration_ms')::integer, 0))),
          coalesce((p_run ->> 'errors')::integer, 0), coalesce((p_run ->> 'warnings')::integer, 0),
          coalesce(p_run -> 'summary', '{}'::jsonb), coalesce(p_run -> 'config', '{}'::jsonb), nullif(p_run ->> 'files_sha256', ''), lp,
          (p_run ->> 'log_bytes')::integer, nullif(p_run ->> 'testbench', ''), wp, (p_run ->> 'wave_bytes')::integer)
  returning * into r;

  insert into public.chip_lab_run_assertions (run_id, user_id, design_id, file, line, label, kind, status, pass_count, fail_count, message)
  select r.id, me, d.id, a ->> 'file', (a ->> 'line')::integer, nullif(a ->> 'label', ''), a ->> 'kind', a ->> 'status',
         coalesce((a ->> 'pass_count')::integer, 0), coalesce((a ->> 'fail_count')::integer, 0), nullif(left(a ->> 'message', 300), '')
    from jsonb_array_elements(coalesce(p_run -> 'assertions', '[]'::jsonb)) a;

  -- One row per coverage metric the run measured (Phase 3). Checked by the table's constraints.
  insert into public.chip_lab_run_coverage (run_id, user_id, design_id, category, metric, covered, total, source, items)
  select r.id, me, d.id, c ->> 'category', c ->> 'metric', (c ->> 'covered')::integer, (c ->> 'total')::integer, c ->> 'source',
         coalesce(c -> 'items', '[]'::jsonb)
    from jsonb_array_elements(coalesce(p_run -> 'coverage', '[]'::jsonb)) c;

  -- Keep only the newest waveforms of the design; the browser deletes the files listed in removed_waves.
  with old as (
    select id, wave_path from public.chip_lab_runs
     where design_id = d.id and wave_path is not null
     order by created_at desc, id desc
    offset public.chip_lab_wave_limit()
  ), cleared as (
    update public.chip_lab_runs x set wave_path = null from old where x.id = old.id returning old.wave_path
  )
  select coalesce(jsonb_agg(wave_path), '[]'::jsonb) into removed_waves from cleared;

  with old as (
    select id, log_path, wave_path from public.chip_lab_runs
     where design_id = d.id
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
revoke all on function private.chip_lab_record_run_impl(uuid, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ waveforms in Storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('chip-lab-waves', 'chip-lab-waves', false, 8388608, array['application/gzip'])
on conflict (id) do nothing;

-- <user id>/<design id>/<run id>.vcd.gz; the user must own the design. No update policy: a waveform is written once.
create policy "chip lab waves: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'chip-lab-waves' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "chip lab waves: owner uploads" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chip-lab-waves'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.chip_lab_designs d where d.id::text = (storage.foldername(objects.name))[2] and d.user_id = (select auth.uid()))
    and objects.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.vcd\.gz$'
  );
create policy "chip lab waves: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'chip-lab-waves' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ------------------------------------------------------------------ personal data export
-- Same as migration 19, with chip_lab_run_coverage added.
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
    'chip_lab_design_versions', 'chip_lab_shares', 'chip_lab_jobs', 'anonymous_imports', 'chip_lab_runs', 'chip_lab_run_assertions', 'chip_lab_run_coverage'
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
