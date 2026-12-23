-- Chip Lab production release: monitoring, a storage limit, and no silent overwrites.
--
-- 1. Job monitoring. A line about each compile and simulation in private.chip_lab_job_events: ids, state, times and
--    sizes, never source code, file names, output or email addresses. Kept for 90 days, also when the student deletes
--    the run. Only an administrator can read it, in the SQL Editor, with the functions below (docs/CHIP_LAB_OPERATIONS.md).
-- 2. A limit on the files one account can keep in the Chip Lab storage folders (500 MB, 20,000 files). Until now each file
--    was limited but not their total.
-- 3. A list of the caller's own stored files that no run or document refers to any more (a tab closed in the middle of an
--    upload), so that the site can remove them.
-- 4. Another client of the same account (the Windows app, an older page) can still write a project's files straight to the
--    table. The copy it replaces is now kept in the version history, as it already is when the website replaces one.
--
-- Nothing existing is changed or removed: no column, no row, no existing function or policy.
-- It is safe to run again: what is already there is left as it is.
-- To undo: supabase/rollback/20261223002400_chip_lab_release_hardening_rollback.sql.

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chip_lab_runs' and column_name = 'inputs_path') then
    raise exception 'Run 20261222002300_chip_lab_simulation_studio.sql (Simulation Studio) before this file.';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. job monitoring
create table if not exists private.chip_lab_job_events (
  run_id          uuid primary key,
  occurred_at     timestamptz not null default now(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  design_id       uuid not null,
  design_revision integer,
  kind            text not null,
  engine          text,
  engine_version  text,
  -- What the engine said, and for a simulation the state of the job.
  status          text not null,
  state           text,
  limit_hit       text,
  duration_ms     integer,
  errors          integer,
  warnings        integer,
  stored_bytes    bigint not null default 0,
  environment     text
);
create index if not exists chip_lab_job_events_time on private.chip_lab_job_events (occurred_at desc);
create index if not exists chip_lab_job_events_user on private.chip_lab_job_events (user_id, occurred_at desc);
revoke all on private.chip_lab_job_events from public, anon, authenticated;

create or replace function private.chip_lab_log_job() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into private.chip_lab_job_events (run_id, user_id, design_id, design_revision, kind, engine, engine_version, status, state, limit_hit,
                                           duration_ms, errors, warnings, stored_bytes, environment)
  values (new.id, new.user_id, new.design_id, new.design_revision, new.kind, new.engine, new.engine_version, new.status, new.sim_state,
          left(new.summary ->> 'limit', 40), new.duration_ms, new.errors, new.warnings,
          coalesce(new.log_bytes, 0) + coalesce(new.wave_bytes, 0) + coalesce(new.inputs_bytes, 0), new.environment)
  on conflict (run_id) do nothing;
  if random() < 0.01 then
    delete from private.chip_lab_job_events where occurred_at < now() - interval '90 days';
  end if;
  return null;
exception when others then
  -- Monitoring never costs a student their result.
  raise warning 'Chip Lab job % was not logged: %', new.id, sqlstate;
  return null;
end $$;
revoke all on function private.chip_lab_log_job() from public, anon, authenticated;
create or replace trigger zz_log_job after insert on public.chip_lab_runs for each row execute function private.chip_lab_log_job();

-- The runs that are already there (their newest 90 days), so that the numbers don't start at nothing.
insert into private.chip_lab_job_events (run_id, occurred_at, user_id, design_id, design_revision, kind, engine, engine_version, status, state, limit_hit,
                                         duration_ms, errors, warnings, stored_bytes, environment)
select id, created_at, user_id, design_id, design_revision, kind, engine, engine_version, status, sim_state, left(summary ->> 'limit', 40), duration_ms, errors, warnings,
       coalesce(log_bytes, 0) + coalesce(wave_bytes, 0) + coalesce(inputs_bytes, 0), environment
  from public.chip_lab_runs where created_at > now() - interval '90 days'
    on conflict (run_id) do nothing;

-- How the engines are doing. "service_failures" are the platform's (the engine crashed or couldn't be loaded); a design that
-- doesn't compile or a testbench that fails is an ordinary answer and is counted apart.
create or replace function private.chip_lab_health(p_hours integer default 24)
returns table (kind text, engine_version text, jobs bigint, students bigint, finished bigint, design_errors bigint, timeouts bigint, cancelled bigint, service_failures bigint,
               timeout_percent numeric, service_failure_percent numeric, average_ms numeric, p95_ms numeric, longest_ms integer, stored_mb numeric, last_job timestamptz)
language sql stable set search_path = '' as $$
  select e.kind, e.engine_version, count(*), count(distinct e.user_id),
         count(*) filter (where e.status in ('success', 'completed')),
         count(*) filter (where e.status not in ('success', 'completed', 'timeout', 'limit', 'cancelled', 'crashed')),
         count(*) filter (where e.status in ('timeout', 'limit')),
         count(*) filter (where e.status = 'cancelled'),
         count(*) filter (where e.status = 'crashed'),
         round(100.0 * count(*) filter (where e.status in ('timeout', 'limit')) / count(*), 1),
         round(100.0 * count(*) filter (where e.status = 'crashed') / count(*), 1),
         round(avg(e.duration_ms)), round((percentile_cont(0.95) within group (order by e.duration_ms))::numeric), max(e.duration_ms),
         round(sum(e.stored_bytes) / 1048576.0, 2), max(e.occurred_at)
    from private.chip_lab_job_events e
   where e.occurred_at > now() - make_interval(hours => p_hours)
   group by e.kind, e.engine_version
   order by e.kind, count(*) desc
$$;

-- Jobs that didn't finish for a reason other than the design, newest first.
create or replace function private.chip_lab_failed_jobs(p_hours integer default 24, p_limit integer default 100)
returns table (occurred_at timestamptz, run_id uuid, project_id uuid, user_id uuid, kind text, status text, state text, limit_hit text, duration_ms integer, engine_version text, environment text, run_kept boolean)
language sql stable set search_path = '' as $$
  select e.occurred_at, e.run_id, e.design_id, e.user_id, e.kind, e.status, e.state, e.limit_hit, e.duration_ms, e.engine_version, e.environment,
         exists (select 1 from public.chip_lab_runs r where r.id = e.run_id)
    from private.chip_lab_job_events e
   where e.occurred_at > now() - make_interval(hours => p_hours) and e.status in ('timeout', 'limit', 'crashed')
   order by e.occurred_at desc
   limit least(greatest(p_limit, 1), 1000)
$$;

-- One job, for a student who asks about it and gives its id. Its settings and stages, without file names, code or output.
create or replace function private.chip_lab_job(p_run uuid) returns jsonb
language sql stable set search_path = '' as $$
  select to_jsonb(e) || jsonb_build_object(
           'stages', r.stages, 'exit_code', r.exit_code, 'functional_status', r.functional_status, 'end_reason', r.summary ->> 'endReason',
           'has_log', r.log_path is not null, 'has_waveform', r.wave_path is not null, 'has_inputs', r.inputs_path is not null, 'run_kept', r.id is not null,
           'files_in_project', (select count(*) from public.chip_lab_designs d, jsonb_object_keys(d.files) where d.id = e.design_id),
           'project_bytes', (select octet_length(d.files::text) from public.chip_lab_designs d where d.id = e.design_id))
    from private.chip_lab_job_events e left join public.chip_lab_runs r on r.id = e.run_id
   where e.run_id = p_run
$$;

create or replace function private.chip_lab_storage_report()
returns table (bucket text, files bigint, students bigint, total_mb numeric, added_last_7_days_mb numeric, added_last_30_days_mb numeric)
language sql stable set search_path = '' as $$
  select b.id, count(o.id), count(distinct split_part(o.name, '/', 1)),
         round(coalesce(sum((o.metadata ->> 'size')::bigint), 0) / 1048576.0, 2),
         round(coalesce(sum((o.metadata ->> 'size')::bigint) filter (where o.created_at > now() - interval '7 days'), 0) / 1048576.0, 2),
         round(coalesce(sum((o.metadata ->> 'size')::bigint) filter (where o.created_at > now() - interval '30 days'), 0) / 1048576.0, 2)
    from storage.buckets b left join storage.objects o on o.bucket_id = b.id
   where b.id like 'chip-lab-%'
   group by b.id order by b.id
$$;

-- ------------------------------------------------------------------ 2. storage limit
-- The two numbers to change if the limit has to move.
create or replace function public.chip_lab_storage_limit() returns bigint language sql immutable set search_path = '' as $$ select 524288000::bigint $$;
create or replace function private.chip_lab_storage_file_limit() returns integer language sql immutable set search_path = '' as $$ select 20000 $$;

create or replace function private.chip_lab_storage_used(p_user uuid) returns table (files bigint, bytes bigint)
language sql stable security definer set search_path = '' as $$
  select count(*), coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint
    from storage.objects o
   where o.bucket_id in ('chip-lab-logs', 'chip-lab-waves', 'chip-lab-documents', 'chip-lab-sim-inputs')
     and o.name collate "C" >= p_user::text || '/' and o.name collate "C" < p_user::text || '0'
$$;

-- Who uses the most, for an administrator.
create or replace function private.chip_lab_storage_by_user(p_limit integer default 20)
returns table (user_id text, files bigint, total_mb numeric, percent_of_limit numeric)
language sql stable set search_path = '' as $$
  select split_part(o.name, '/', 1), count(*), round(coalesce(sum((o.metadata ->> 'size')::bigint), 0) / 1048576.0, 2),
         round(100.0 * coalesce(sum((o.metadata ->> 'size')::bigint), 0) / public.chip_lab_storage_limit(), 1)
    from storage.objects o where o.bucket_id like 'chip-lab-%'
   group by 1 order by 3 desc limit least(greatest(p_limit, 1), 1000)
$$;

-- May the caller store another file? It takes no argument, so it can't be asked about anybody else.
create or replace function public.chip_lab_storage_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select u.bytes < public.chip_lab_storage_limit() and u.files < private.chip_lab_storage_file_limit()
    from private.chip_lab_storage_used(auth.uid()) u
$$;
revoke all on function public.chip_lab_storage_ok(), public.chip_lab_storage_limit() from public, anon;
grant execute on function public.chip_lab_storage_ok(), public.chip_lab_storage_limit() to authenticated;

-- Restrictive: it allows nothing by itself. The owner-only upload policies still have to agree, and other buckets pass.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'chip lab storage: within the account''s limit') then
    create policy "chip lab storage: within the account's limit" on storage.objects as restrictive for insert to authenticated
      with check (bucket_id not in ('chip-lab-logs', 'chip-lab-waves', 'chip-lab-documents', 'chip-lab-sim-inputs') or (select public.chip_lab_storage_ok()));
  end if;
end $$;

-- ------------------------------------------------------------------ 3. files nothing refers to
-- Only the caller's own, only after a day (an upload comes before the record that names it), 100 at a time.
-- add_rate_limit moves the function to private and puts a limited one in its place, so this is done once.
do $do$
begin
  if to_regprocedure('private.chip_lab_unused_files_impl()') is null then
    create or replace function public.chip_lab_unused_files() returns table (bucket text, path text)
    language sql stable security definer set search_path = '' as $$
      select o.bucket_id, o.name
        from storage.objects o
       where auth.uid() is not null
         and o.bucket_id in ('chip-lab-logs', 'chip-lab-waves', 'chip-lab-documents', 'chip-lab-sim-inputs')
         and o.name collate "C" >= auth.uid()::text || '/' and o.name collate "C" < auth.uid()::text || '0'
         and o.created_at < now() - interval '1 day'
         and not exists (select 1 from public.chip_lab_runs r where r.user_id = auth.uid() and o.name in (r.log_path, r.wave_path, r.inputs_path))
         and not exists (select 1 from public.chip_lab_artifacts a where a.user_id = auth.uid() and a.storage_path = o.name)
         and not exists (select 1 from public.chip_lab_spec_versions s where s.user_id = auth.uid() and s.file_path = o.name)
       order by o.created_at
       limit 100
    $$;
    revoke all on function public.chip_lab_unused_files() from public, anon;
    grant execute on function public.chip_lab_unused_files() to authenticated;
    perform private.add_rate_limit('public.chip_lab_unused_files()'::regprocedure, 'user', 60, 3600, 'Too many requests in a short time. Please wait a few minutes and try again.');
  end if;
end $do$;

-- ------------------------------------------------------------------ 4. direct writes keep the copy they replace
-- The revision that a direct write made last. Its next one is the same client carrying on, not somebody else's work.
create table if not exists private.chip_lab_direct_writes (
  design_id uuid primary key references public.chip_lab_designs (id) on delete cascade,
  revision  integer not null,
  kept_at   timestamptz not null default now()
);
revoke all on private.chip_lab_direct_writes from public, anon, authenticated;

create or replace function private.chip_lab_keep_replaced_copy() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w private.chip_lab_direct_writes;
begin
  -- The same rate as saves from the website.
  perform private.throttle('chip_lab_direct_save', 'user', 1500, 3600, 'Saving too often just now. Wait a minute and save again.');
  select * into w from private.chip_lab_direct_writes where design_id = old.id;
  -- Work by another client is always kept. A client replacing its own last write keeps a copy every ten minutes, like
  -- autosave, or else a long session would push everything else out of the history.
  if (w.design_id is null or w.revision <> old.revision or w.kept_at < now() - interval '10 minutes')
     -- What the history already holds isn't added again.
     and not exists (select 1 from public.chip_lab_design_versions v where v.design_id = old.id and v.design_revision = old.revision and v.files = old.files) then
    perform public.chip_lab_add_version(old, public.chip_lab_next_version(old.id), 'before-overwrite', 'Kept before another app or device replaced it');
    w.kept_at := now();
  end if;
  insert into private.chip_lab_direct_writes (design_id, revision, kept_at) values (old.id, new.revision, coalesce(w.kept_at, now()))
  on conflict (design_id) do update set revision = excluded.revision, kept_at = excluded.kept_at;
  return new;
end $$;
revoke all on function private.chip_lab_keep_replaced_copy() from public, anon, authenticated;
-- current_user is the API role only for a direct write: the save functions run as their owner and do this themselves.
-- "zz": after the triggers that refuse an older copy and set the new revision.
create or replace trigger zz_keep_replaced_copy before update of files on public.chip_lab_designs
  for each row when (old.files is distinct from new.files and current_user = 'authenticated')
  execute function private.chip_lab_keep_replaced_copy();

-- ------------------------------------------------------------------ rights
revoke all on function private.chip_lab_health(integer), private.chip_lab_failed_jobs(integer, integer), private.chip_lab_job(uuid), private.chip_lab_storage_report(),
  private.chip_lab_storage_by_user(integer), private.chip_lab_storage_used(uuid), private.chip_lab_storage_file_limit() from public, anon, authenticated;
