-- Chip Lab shared synchronization: one revision protocol for the website and the Mac app (docs/CHIP_LAB_SYNC.md).
--
-- A project stays one row of chip_lab_designs, and its revision stays the number every client compares. What is added is what
-- two devices need to work on the same project:
--
-- * chip_lab_files: every file has an id of its own that a rename doesn't change. A deleted file stays as a marker (tombstone).
-- * chip_lab_file_revisions: every change of a file, never edited: which revision it was made from, its SHA-256, size and path,
--   who made it, on which device, with which operation.
-- * chip_lab_file_contents: each text once per project, under its SHA-256. The database computes the hash itself.
-- * chip_lab_manifests: one per project revision: exactly which file revisions the project consisted of.
-- * chip_lab_devices, chip_lab_sync_operations, chip_lab_sync_cursors: installations, committed operations (so that a repeated
--   request changes nothing), and how far each device has come.
-- * bucket chip-lab-sources: files too large to be edited on the website, each revision under a path that is never reused.
--
-- The rows are written by a trigger on chip_lab_designs, so that EVERY writer is recorded: the functions below, the older save
-- functions that open pages still call, and a client that writes to the table directly. Nobody can write them by hand.
--
-- A student's working copy for a course or an examination (origin 'assignment', migrations 31 and 34) is the exception: it is for
-- the website only. Nothing here records it, lists it, hands it out or changes it. The website saves it with the older functions.
--
-- This file can be run before or after the college migrations (26 to 36).
--
-- Nothing existing is removed. chip_lab_designs.files keeps the current text, so designs, versions, share links and older pages
-- work as before. It is safe to run again: what is there is left as it is.
-- To undo: supabase/rollback/20261227002500_chip_lab_sync_rollback.sql.

do $$
begin
  if to_regprocedure('public.chip_lab_storage_ok()') is null then
    raise exception 'Run 20261223002400_chip_lab_release_hardening.sql (Chip Lab release hardening) before this file.';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. tables
-- An installation of a client. Its id belongs to one account: the same id under another account is another device.
create table if not exists public.chip_lab_devices (
  user_id       uuid not null references auth.users (id) on delete cascade,
  id            uuid not null,
  platform      text not null check (platform in ('web', 'macos')),
  name          text not null check (char_length(name) between 1 and 80),
  app_version   text check (char_length(app_version) <= 40),
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (user_id, id)
);

create table if not exists public.chip_lab_files (
  id               uuid primary key,
  project_id       uuid not null references public.chip_lab_designs (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  -- As of the newest revision; for a deleted file, where it was.
  path             text not null check (char_length(path) between 1 and 128),
  head_revision_id uuid not null,
  sha256           text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes            bigint not null check (bytes >= 0),
  -- Null: the text is in chip_lab_file_contents and in the project's files. Otherwise the object in chip-lab-sources.
  storage_path     text check (char_length(storage_path) <= 200),
  deleted_at       timestamptz,
  created_at       timestamptz not null default now(),
  -- Checked at the end, so that two files can swap names in one commit.
  constraint chip_lab_files_one_per_path exclude using btree (project_id with =, path with =) where (deleted_at is null) deferrable initially deferred
);
create index if not exists chip_lab_files_project on public.chip_lab_files (project_id);
create index if not exists chip_lab_files_user on public.chip_lab_files (user_id);

create table if not exists public.chip_lab_file_revisions (
  id               uuid primary key,
  file_id          uuid not null references public.chip_lab_files (id) on delete cascade,
  project_id       uuid not null references public.chip_lab_designs (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  -- The revision it was made from. Not a foreign key: the clean-up may have removed that one.
  parent_id        uuid,
  change           text not null check (change in ('created', 'updated', 'deleted', 'restored')),
  path_changed     boolean not null,
  content_changed  boolean not null,
  path             text not null,
  -- What it held. For a deletion: what was deleted.
  sha256           text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  bytes            bigint not null,
  storage_path     text,
  project_revision integer not null,
  device_id        uuid,
  source_client    text not null check (source_client in ('web', 'macos', 'other')),
  operation_id     uuid,
  git_commit       text check (git_commit ~ '^[0-9a-f]{40}$'),
  created_at       timestamptz not null default now(),
  unique (file_id, project_revision)
);
create index if not exists chip_lab_file_revisions_project on public.chip_lab_file_revisions (project_id, project_revision);
create index if not exists chip_lab_file_revisions_user on public.chip_lab_file_revisions (user_id);
create index if not exists chip_lab_file_revisions_storage on public.chip_lab_file_revisions (storage_path) where storage_path is not null;

create table if not exists public.chip_lab_file_contents (
  project_id uuid not null references public.chip_lab_designs (id) on delete cascade,
  sha256     text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  user_id    uuid not null references auth.users (id) on delete cascade,
  content    text not null,
  created_at timestamptz not null default now(),
  primary key (project_id, sha256)
);
create index if not exists chip_lab_file_contents_user on public.chip_lab_file_contents (user_id);

create table if not exists public.chip_lab_manifests (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null references public.chip_lab_designs (id) on delete cascade,
  user_id       uuid not null references auth.users (id) on delete cascade,
  revision      integer not null,
  parent_id     uuid,
  reason        text not null check (reason in ('created', 'initial', 'commit', 'restore', 'trash', 'untrash', 'other')),
  name          text not null,
  description   text not null default '',
  language      text not null,
  top_module    text,
  -- The live files, in the order of their paths. Folders, include directories, macros and simulation settings are in the
  -- project's own chiplab.project.json, which is one of these files.
  file_revisions uuid[] not null,
  -- SHA-256 over "<path>\n<sha256>\n" of every live file in the order of their paths: the same tree has the same value.
  tree_sha256   text not null check (tree_sha256 ~ '^[0-9a-f]{64}$'),
  device_id     uuid,
  source_client text not null check (source_client in ('web', 'macos', 'other')),
  operation_id  uuid,
  git_commit    text check (git_commit ~ '^[0-9a-f]{40}$'),
  created_at    timestamptz not null default now(),
  unique (project_id, revision)
);
create index if not exists chip_lab_manifests_user on public.chip_lab_manifests (user_id);
create index if not exists chip_lab_manifests_tree on public.chip_lab_manifests (project_id, tree_sha256);

-- Only operations that were carried out. It is written in the same transaction as what it did.
create table if not exists public.chip_lab_sync_operations (
  user_id        uuid not null references auth.users (id) on delete cascade,
  id             uuid not null,
  project_id     uuid not null,
  device_id      uuid not null,
  kind           text not null check (kind in ('create', 'commit')),
  request_sha256 text not null,
  response       jsonb not null,
  created_at     timestamptz not null default now(),
  primary key (user_id, id)
);
create index if not exists chip_lab_sync_operations_time on public.chip_lab_sync_operations (created_at);

create table if not exists public.chip_lab_sync_cursors (
  user_id    uuid not null,
  device_id  uuid not null,
  project_id uuid not null references public.chip_lab_designs (id) on delete cascade,
  revision   integer not null,
  acked_at   timestamptz not null default now(),
  primary key (user_id, device_id, project_id),
  foreign key (user_id, device_id) references public.chip_lab_devices (user_id, id) on delete cascade
);
create index if not exists chip_lab_sync_cursors_project on public.chip_lab_sync_cursors (project_id);

-- A run and the exact sources it ran on. manifest_id is set by the database, and only if a saved revision holds the same tree.
alter table public.chip_lab_runs
  add column if not exists tree_sha256   text check (tree_sha256 ~ '^[0-9a-f]{64}$'),
  add column if not exists manifest_id   uuid references public.chip_lab_manifests (id) on delete set null,
  add column if not exists source_client text check (source_client in ('web', 'macos', 'other')),
  add column if not exists device_id     uuid;
create index if not exists chip_lab_runs_manifest on public.chip_lab_runs (manifest_id) where manifest_id is not null;

-- ------------------------------------------------------------------ 2. rights: the owner reads, nobody writes
do $$
declare t text;
begin
  foreach t in array array['chip_lab_devices', 'chip_lab_files', 'chip_lab_file_revisions', 'chip_lab_file_contents', 'chip_lab_manifests', 'chip_lab_sync_operations', 'chip_lab_sync_cursors'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, public', t);
    execute format('grant select on public.%I to authenticated', t);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || ': owner reads') then
      execute format('create policy "%s: owner reads" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t, t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ 3. recording what changed
create or replace function private.chip_lab_sha256(p text) returns text
language sql immutable set search_path = '' as $$ select encode(sha256(convert_to(p, 'UTF8')), 'hex') $$;

-- Adds a revision of a file, and the file if it is new. The caller holds the project's row lock.
create or replace function private.chip_lab_add_file_revision(
  d public.chip_lab_designs, p_ctx jsonb, p_file uuid, p_revision uuid, p_path text, p_sha text, p_bytes bigint, p_storage text, p_deleted boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare f public.chip_lab_files; is_new boolean;
begin
  select * into f from public.chip_lab_files where id = p_file and project_id = d.id;
  is_new := not found;
  if is_new then
    insert into public.chip_lab_files (id, project_id, user_id, path, head_revision_id, sha256, bytes, storage_path)
      values (p_file, d.id, d.user_id, p_path, p_revision, p_sha, p_bytes, p_storage);
  else
    update public.chip_lab_files
       set path = p_path, head_revision_id = p_revision, sha256 = p_sha, bytes = p_bytes, storage_path = p_storage, deleted_at = case when p_deleted then now() end
     where id = f.id;
  end if;
  insert into public.chip_lab_file_revisions (id, file_id, project_id, user_id, parent_id, change, path_changed, content_changed, path, sha256, bytes, storage_path,
                                              project_revision, device_id, source_client, operation_id, git_commit)
    values (p_revision, p_file, d.id, d.user_id, f.head_revision_id,
            case when p_deleted then 'deleted' when is_new then 'created' when f.deleted_at is not null then 'restored' else 'updated' end,
            is_new or f.path <> p_path, is_new or f.sha256 <> p_sha, p_path, p_sha, p_bytes, p_storage,
            d.revision, (p_ctx ->> 'device')::uuid, coalesce(p_ctx ->> 'client', 'other'), (p_ctx ->> 'operation')::uuid, p_ctx ->> 'git_commit');
  if p_storage is null and not p_deleted then
    insert into public.chip_lab_file_contents (project_id, sha256, user_id, content) values (d.id, p_sha, d.user_id, d.files ->> p_path) on conflict do nothing;
  end if;
end $$;

-- Tells the owner's connected clients that a project changed. Only a hint: it says which project, never what is in it, and a
-- client that misses it finds out by asking (chip_lab_sync_reconcile). A save never fails because of it.
create or replace function private.chip_lab_sync_notify(d public.chip_lab_designs, p_ctx jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is not null then
    execute 'select realtime.send(payload => $1, event => $2, topic => $3, private => true)'
      using jsonb_build_object('project_id', d.id, 'revision', d.revision, 'device_id', p_ctx ->> 'device'), 'project_changed', 'chip-lab:' || d.user_id;
  end if;
exception when others then
  raise warning 'Chip Lab project % was saved, but its other devices were not told: %', d.id, sqlstate;
end $$;

-- Brings files, revisions and the manifest to where the project's row is. First the changes a sync client named (p_ctx), then
-- whatever else differs: that is how writers who know nothing of file ids are recorded. A file that vanished while the same text
-- appeared under another name was renamed.
create or replace function private.chip_lab_sync_write(d public.chip_lab_designs, p_ctx jsonb, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare c jsonb; r record; revs uuid[]; tree text; mid uuid; before uuid;
begin
  for c in select * from jsonb_array_elements(coalesce(p_ctx -> 'changes', '[]'::jsonb)) loop
    perform private.chip_lab_add_file_revision(d, p_ctx, (c ->> 'file_id')::uuid, (c ->> 'revision_id')::uuid, c ->> 'path', c ->> 'sha256', (c ->> 'bytes')::bigint, c ->> 'storage_path', (c ->> 'deleted')::boolean);
  end loop;

  for r in
    with now_there as (
      select key as path, private.chip_lab_sha256(value) as sha, octet_length(value)::bigint as bytes from jsonb_each_text(d.files)
    ), known as (
      select f.id, f.path, f.sha256 as sha, f.storage_path from public.chip_lab_files f where f.project_id = d.id and f.deleted_at is null
    ), appeared as (
      select n.*, row_number() over (partition by n.sha order by n.path) as n from now_there n where not exists (select 1 from known k where k.path = n.path)
    ), gone as (
      select k.*, row_number() over (partition by k.sha order by k.path) as n from known k where k.storage_path is null and not exists (select 1 from now_there t where t.path = k.path)
    )
    select k.id, t.path, t.sha, t.bytes, false as deleted from now_there t join known k on k.path = t.path where k.sha <> t.sha or k.storage_path is not null
    union all
    select g.id, a.path, a.sha, a.bytes, false from appeared a left join gone g on g.sha = a.sha and g.n = a.n
    union all
    select g.id, g.path, g.sha, (select f.bytes from public.chip_lab_files f where f.id = g.id), true from gone g where not exists (select 1 from appeared a where a.sha = g.sha and a.n = g.n)
  loop
    perform private.chip_lab_add_file_revision(d, p_ctx, coalesce(r.id, gen_random_uuid()), gen_random_uuid(), r.path, r.sha, r.bytes, null, r.deleted);
  end loop;

  select coalesce(array_agg(f.head_revision_id order by f.path collate "C"), '{}'), private.chip_lab_sha256(coalesce(string_agg(f.path || E'\n' || f.sha256 || E'\n', '' order by f.path collate "C"), ''))
    into revs, tree from public.chip_lab_files f where f.project_id = d.id and f.deleted_at is null;
  select id into before from public.chip_lab_manifests where project_id = d.id order by revision desc limit 1;
  insert into public.chip_lab_manifests (project_id, user_id, revision, parent_id, reason, name, description, language, top_module, file_revisions, tree_sha256, device_id, source_client, operation_id, git_commit)
    values (d.id, d.user_id, d.revision, before, p_reason, d.name, d.description, d.language, d.top_module, revs, tree,
            (p_ctx ->> 'device')::uuid, coalesce(p_ctx ->> 'client', 'other'), (p_ctx ->> 'operation')::uuid, p_ctx ->> 'git_commit')
    on conflict (project_id, revision) do nothing
    returning id into mid;
  -- Two files with one name are noticed here, not when the transaction ends.
  set constraints public.chip_lab_files_one_per_path immediate;
  set constraints public.chip_lab_files_one_per_path deferred;
  -- A run started on edits that weren't saved yet: now they are.
  update public.chip_lab_runs set manifest_id = mid where design_id = d.id and manifest_id is null and tree_sha256 = tree and mid is not null;
end $$;

create or replace function private.chip_lab_sync_record() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ctx jsonb := nullif(current_setting('semitree.chip_lab_sync', true), '')::jsonb; reason text;
begin
  -- Set by the functions below, for one project, until the end of their transaction. A client can't set it: it has no SQL.
  if ctx ->> 'project' is distinct from new.id::text then ctx := null; end if;
  reason := case when tg_op = 'INSERT' then 'created'
                 when new.deleted_at is not null and old.deleted_at is null then 'trash' when new.deleted_at is null and old.deleted_at is not null then 'untrash'
                 when ctx is null then 'other' else coalesce(ctx ->> 'reason', 'commit') end;
  perform private.chip_lab_sync_write(new, ctx, reason);
  perform private.chip_lab_sync_notify(new, ctx);
  return null;
end $$;

-- ------------------------------------------------------------------ 4. what is there already
-- Gives every project its files, their first revisions and a manifest, all at the project's present revision. Projects that have
-- them are left alone. Answers how many it did. The projects' own rows are only read.
create or replace function private.chip_lab_sync_backfill() returns integer
language plpgsql security definer set search_path = '' as $$
declare d public.chip_lab_designs; n integer := 0;
begin
  for d in select * from public.chip_lab_designs x where x.origin <> 'assignment' and not exists (select 1 from public.chip_lab_manifests m where m.project_id = x.id and m.revision = x.revision) for update loop
    perform private.chip_lab_sync_write(d, null, 'initial');
    n := n + 1;
  end loop;
  return n;
end $$;
-- The trigger first, so that nothing saved in between is missed; both wait for each other's row.
create or replace trigger zz_sync_record after insert or update on public.chip_lab_designs for each row when (new.origin <> 'assignment') execute function private.chip_lab_sync_record();
select private.chip_lab_sync_backfill();

-- ------------------------------------------------------------------ 5. storage for large files
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('chip-lab-sources', 'chip-lab-sources', false, 10485760, array['application/octet-stream'])
on conflict (id) do nothing;

-- Does no revision name this object? Answers only about the caller's own folder.
create or replace function public.chip_lab_source_unused(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and p_path like auth.uid()::text || '/%' and not exists (select 1 from public.chip_lab_file_revisions r where r.storage_path = p_path)
$$;

-- <user id>/<project id>/<file id>/<revision id>. No update policy: an object is written once. It can be deleted only while no
-- revision names it: an upload whose commit never came, or the files of a project that was deleted forever.
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'chip lab sources: owner reads') then
    create policy "chip lab sources: owner reads" on storage.objects for select to authenticated
      using (bucket_id = 'chip-lab-sources' and (storage.foldername(name))[1] = (select auth.uid())::text);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'chip lab sources: owner uploads') then
    create policy "chip lab sources: owner uploads" on storage.objects for insert to authenticated
      with check (
        bucket_id = 'chip-lab-sources'
        and (storage.foldername(name))[1] = (select auth.uid())::text
        and exists (select 1 from public.chip_lab_designs d where d.id::text = (storage.foldername(objects.name))[2] and d.user_id = (select auth.uid()) and d.deleted_at is null and d.origin <> 'assignment')
        and objects.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'
      );
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'chip lab sources: owner deletes unused') then
    create policy "chip lab sources: owner deletes unused" on storage.objects for delete to authenticated
      using (bucket_id = 'chip-lab-sources' and (storage.foldername(name))[1] = (select auth.uid())::text and public.chip_lab_source_unused(name));
  end if;
end $$;

-- The account's storage limit (migration 24) counts this bucket too.
create or replace function private.chip_lab_storage_used(p_user uuid) returns table (files bigint, bytes bigint)
language sql stable security definer set search_path = '' as $$
  select count(*), coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint
    from storage.objects o
   where o.bucket_id in ('chip-lab-logs', 'chip-lab-waves', 'chip-lab-documents', 'chip-lab-sim-inputs', 'chip-lab-sources')
     and o.name collate "C" >= p_user::text || '/' and o.name collate "C" < p_user::text || '0'
$$;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'chip lab sources: within the account''s limit') then
    create policy "chip lab sources: within the account's limit" on storage.objects as restrictive for insert to authenticated
      with check (bucket_id <> 'chip-lab-sources' or (select public.chip_lab_storage_ok()));
  end if;
end $$;
create or replace function private.chip_lab_unused_files_impl() returns table (bucket text, path text)
language sql stable security definer set search_path = '' as $$
  select o.bucket_id, o.name
    from storage.objects o
   where auth.uid() is not null
     and o.bucket_id in ('chip-lab-logs', 'chip-lab-waves', 'chip-lab-documents', 'chip-lab-sim-inputs', 'chip-lab-sources')
     and o.name collate "C" >= auth.uid()::text || '/' and o.name collate "C" < auth.uid()::text || '0'
     and o.created_at < now() - interval '1 day'
     and not exists (select 1 from public.chip_lab_runs r where r.user_id = auth.uid() and o.name in (r.log_path, r.wave_path, r.inputs_path))
     and not exists (select 1 from public.chip_lab_artifacts a where a.user_id = auth.uid() and a.storage_path = o.name)
     and not exists (select 1 from public.chip_lab_spec_versions s where s.user_id = auth.uid() and s.file_path = o.name)
     and not exists (select 1 from public.chip_lab_file_revisions f where f.storage_path = o.name)
   order by o.created_at
   limit 100
$$;

-- ------------------------------------------------------------------ 6. the operations
-- Every answer is JSON with a status: 'ok' or 'committed', 'conflict', or 'error' with a code from docs/CHIP_LAB_SYNC.md.
create or replace function private.chip_lab_sync_error(p_code text, p_message text) returns jsonb
language sql immutable set search_path = '' as $$ select jsonb_build_object('status', 'error', 'code', p_code, 'message', p_message) $$;

-- What every function says about a working copy for a course.
create or replace function private.chip_lab_sync_apart() returns jsonb
language sql immutable set search_path = '' as $$ select private.chip_lab_sync_error('not_synced', 'Work for a course stays on the website. Open it from your course there.') $$;

-- Ends an operation from inside: everything it did is undone, and the caller gets the code.
create or replace function private.chip_lab_sync_stop(p_code text, p_message text) returns void
language plpgsql set search_path = '' as $$ begin raise exception using errcode = 'SL001', message = p_message, detail = p_code; end $$;

-- What an unexpected refusal by a rule of the tables is called.
create or replace function private.chip_lab_sync_refusal(p_state text, p_message text, p_detail text, p_hint text, p_constraint text) returns jsonb
language sql immutable set search_path = '' as $$
  select private.chip_lab_sync_error(
    case when p_state = 'SL001' then p_detail
         when p_hint = 'rate_limited' then 'rate_limited'
         when p_state = '23505' then 'id_taken'
         when p_state = '23P01' then 'path_taken'
         when p_constraint = 'chip_lab_designs_files_check' or p_message like 'You can keep up to%' then 'limit_exceeded'
         else 'invalid_change' end,
    case when p_constraint = 'chip_lab_designs_files_check' then 'The project''s files together are larger than a project can be.' else p_message end)
$$;

create or replace function public.chip_lab_sync_register_device(p_device uuid, p_platform text, p_name text, p_app_version text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); dev public.chip_lab_devices;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  if p_device is null or p_platform is null or p_platform not in ('web', 'macos') then return private.chip_lab_sync_error('invalid_change', 'That isn''t a device.'); end if;
  select * into dev from public.chip_lab_devices where user_id = me and id = p_device;
  if found and dev.platform <> p_platform then return private.chip_lab_sync_error('device_mismatch', 'This device is registered as another kind of app.'); end if;
  insert into public.chip_lab_devices (user_id, id, platform, name, app_version)
    values (me, p_device, p_platform, coalesce(nullif(left(btrim(p_name), 80), ''), 'Unnamed device'), left(p_app_version, 40))
    on conflict (user_id, id) do update set name = excluded.name, app_version = excluded.app_version, last_seen_at = now();
  -- Private windows make a new device each time: the ones unseen for longest go. One that comes back registers again.
  delete from public.chip_lab_devices x where x.user_id = me and x.id in (select y.id from public.chip_lab_devices y where y.user_id = me order by y.last_seen_at desc, y.id offset 100);
  return jsonb_build_object('status', 'ok', 'device_id', p_device);
end $$;

-- A manifest as clients read it. The settings are the project's own file, parsed; null if it has none or it isn't JSON.
create or replace function private.chip_lab_manifest_json(m public.chip_lab_manifests, d public.chip_lab_designs) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare fs jsonb; cfg jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('file_id', r.file_id, 'revision_id', r.id, 'path', r.path, 'sha256', r.sha256, 'bytes', r.bytes, 'storage_path', r.storage_path) order by r.path collate "C"), '[]'::jsonb)
    into fs from public.chip_lab_file_revisions r where r.id = any (m.file_revisions);
  begin
    select c.content::jsonb into cfg from public.chip_lab_file_revisions r join public.chip_lab_file_contents c on c.project_id = r.project_id and c.sha256 = r.sha256
     where r.id = any (m.file_revisions) and r.path = 'chiplab.project.json' and r.storage_path is null;
  exception when others then cfg := null;
  end;
  return jsonb_build_object(
    'status', 'ok', 'project_id', d.id, 'manifest_id', m.id, 'parent_id', m.parent_id, 'revision', m.revision, 'current_revision', d.revision,
    'name', m.name, 'description', m.description, 'kind', d.kind, 'language', m.language, 'top_module', m.top_module, 'template_id', d.template_id,
    'deleted_at', d.deleted_at, 'version_number', d.version_number, 'updated_at', d.updated_at,
    'settings', cfg, 'files', fs, 'tree_sha256', m.tree_sha256,
    'device_id', m.device_id, 'source_client', m.source_client, 'operation_id', m.operation_id, 'git_commit', m.git_commit, 'created_at', m.created_at);
end $$;

create or replace function public.chip_lab_sync_manifest(p_project uuid, p_revision integer default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); d public.chip_lab_designs; m public.chip_lab_manifests;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into d from public.chip_lab_designs where id = p_project and user_id = me;
  if not found then return private.chip_lab_sync_error('not_found', 'No such project.'); end if;
  if d.origin = 'assignment' then return private.chip_lab_sync_apart(); end if;
  select * into m from public.chip_lab_manifests where project_id = d.id and revision = coalesce(p_revision, d.revision);
  if not found then return private.chip_lab_sync_error('revision_unknown', 'That revision of the project isn''t kept.'); end if;
  return private.chip_lab_manifest_json(m, d);
end $$;

-- The files whose newest revision came after p_since, deletions included.
create or replace function private.chip_lab_changes_json(p_project uuid, p_since integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'file_id', f.id, 'revision_id', f.head_revision_id, 'path', f.path, 'sha256', f.sha256, 'bytes', f.bytes, 'storage_path', f.storage_path,
           'deleted', f.deleted_at is not null, 'deleted_at', f.deleted_at, 'device_id', r.device_id, 'source_client', r.source_client, 'project_revision', r.project_revision,
           'previous', (select jsonb_build_object('revision_id', p.id, 'path', p.path, 'sha256', p.sha256) from public.chip_lab_file_revisions p
                         where p.file_id = f.id and p.project_revision <= p_since and p.change <> 'deleted' order by p.project_revision desc limit 1)) order by f.path collate "C"), '[]'::jsonb)
    from public.chip_lab_files f join public.chip_lab_file_revisions r on r.id = f.head_revision_id
   where f.project_id = p_project and r.project_revision > p_since
$$;

create or replace function public.chip_lab_sync_changes(p_project uuid, p_since integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); d public.chip_lab_designs;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into d from public.chip_lab_designs where id = p_project and user_id = me;
  if not found then return private.chip_lab_sync_error('not_found', 'No such project.'); end if;
  if d.origin = 'assignment' then return private.chip_lab_sync_apart(); end if;
  if not exists (select 1 from public.chip_lab_manifests where project_id = d.id and revision = p_since) then
    return private.chip_lab_sync_error('revision_unknown', 'That revision of the project isn''t kept. Read the whole manifest instead.');
  end if;
  return jsonb_build_object('status', 'ok', 'project_id', d.id, 'since', p_since, 'revision', d.revision, 'deleted_at', d.deleted_at, 'files', private.chip_lab_changes_json(d.id, p_since));
end $$;

-- File revisions with their text, or where a large one is stored. At most 64 and 4 MB of text a call.
create or replace function public.chip_lab_sync_download(p_project uuid, p_revisions uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid(); d public.chip_lab_designs; out jsonb;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into d from public.chip_lab_designs where id = p_project and user_id = me;
  if not found then return private.chip_lab_sync_error('not_found', 'No such project.'); end if;
  if d.origin = 'assignment' then return private.chip_lab_sync_apart(); end if;
  if coalesce(cardinality(p_revisions), 0) not between 1 and 64
     or (select sum(bytes) from public.chip_lab_file_revisions where id = any (p_revisions) and project_id = p_project and storage_path is null) > 4194304 then
    return private.chip_lab_sync_error('limit_exceeded', 'Ask for 1 to 64 file revisions with at most 4 MB of text at a time.');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('file_id', r.file_id, 'revision_id', r.id, 'path', r.path, 'sha256', r.sha256, 'bytes', r.bytes, 'storage_path', r.storage_path,
           'content', case when r.storage_path is null then (select c.content from public.chip_lab_file_contents c where c.project_id = r.project_id and c.sha256 = r.sha256) end)), '[]'::jsonb)
    into out from public.chip_lab_file_revisions r where r.id = any (p_revisions) and r.project_id = p_project;
  return jsonb_build_object('status', 'ok', 'files', out);
end $$;

-- What a device has to look at after any time away: it says which revision it has of each project ({ "<project id>": <revision> })
-- and gets the projects where the account has another one, the ones it doesn't know, and the ones that don't exist any more.
create or replace function public.chip_lab_sync_reconcile(p_known jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  if p_known is null or jsonb_typeof(p_known) <> 'object' or (select count(*) from jsonb_object_keys(p_known)) > 1000 then
    return private.chip_lab_sync_error('invalid_change', 'Name the known projects as { "<project id>": <revision> }.');
  end if;
  return jsonb_build_object('status', 'ok',
    'projects', (select coalesce(jsonb_agg(jsonb_build_object('project_id', d.id, 'name', d.name, 'language', d.language, 'kind', d.kind, 'revision', d.revision, 'updated_at', d.updated_at, 'deleted_at', d.deleted_at,
                          'known_revision', p_known -> d.id::text) order by d.updated_at desc), '[]'::jsonb)
                   from public.chip_lab_designs d where d.user_id = me and d.origin <> 'assignment' and to_jsonb(d.revision) is distinct from p_known -> d.id::text),
    'gone', (select coalesce(jsonb_agg(k), '[]'::jsonb) from jsonb_object_keys(p_known) k where not exists (select 1 from public.chip_lab_designs d where d.user_id = me and d.origin <> 'assignment' and d.id::text = k)));
end $$;

-- "This device has revision n on its disk": the clean-up keeps what a device still has to compare with.
create or replace function public.chip_lab_sync_ack(p_device uuid, p_project uuid, p_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); d public.chip_lab_designs;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  if not exists (select 1 from public.chip_lab_devices where user_id = me and id = p_device) then return private.chip_lab_sync_error('unknown_device', 'Register this device first.'); end if;
  select * into d from public.chip_lab_designs where id = p_project and user_id = me;
  if not found then return private.chip_lab_sync_error('not_found', 'No such project.'); end if;
  if d.origin = 'assignment' then return private.chip_lab_sync_apart(); end if;
  if p_revision is null or p_revision not between 1 and d.revision then return private.chip_lab_sync_error('revision_unknown', 'The project has no such revision.'); end if;
  insert into public.chip_lab_sync_cursors (user_id, device_id, project_id, revision) values (me, p_device, d.id, p_revision)
    on conflict (user_id, device_id, project_id) do update set revision = excluded.revision, acked_at = now();
  return jsonb_build_object('status', 'ok', 'revision', p_revision);
end $$;

-- One request with an id is carried out at a time, here and in chip_lab_sync_operation, which therefore never says "unknown"
-- while the request it asks about is still being worked on.
create or replace function private.chip_lab_sync_lock(p_user uuid, p_operation uuid) returns void
language sql set search_path = '' as $$ select pg_advisory_xact_lock(hashtextextended(p_user::text || p_operation::text, 25)) $$;

create or replace function public.chip_lab_sync_operation(p_operation uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); o public.chip_lab_sync_operations;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  perform private.chip_lab_sync_lock(me, p_operation);
  select * into o from public.chip_lab_sync_operations where user_id = me and id = p_operation;
  if not found then return jsonb_build_object('status', 'ok', 'state', 'unknown'); end if;
  return jsonb_build_object('status', 'ok', 'state', 'committed', 'response', o.response, 'committed_at', o.created_at);
end $$;

-- What is said before any operation is carried out: an answer, or null to go on.
create or replace function private.chip_lab_sync_begin(p_user uuid, p_operation uuid, p_device uuid, p_request text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.chip_lab_sync_operations;
begin
  if p_operation is null then return private.chip_lab_sync_error('invalid_change', 'An operation needs an id.'); end if;
  perform private.chip_lab_sync_lock(p_user, p_operation);
  select * into o from public.chip_lab_sync_operations where user_id = p_user and id = p_operation;
  if found then
    if o.request_sha256 <> p_request then return private.chip_lab_sync_error('operation_mismatch', 'This operation id was used for something else.'); end if;
    return o.response || '{"replayed": true}';
  end if;
  if not exists (select 1 from public.chip_lab_devices where user_id = p_user and id = p_device) then return private.chip_lab_sync_error('unknown_device', 'Register this device first.'); end if;
  return null;
end $$;

-- Checks one file's new content and answers with { sha256, bytes, storage_path, text }.
create or replace function private.chip_lab_sync_content(p_user uuid, p_project uuid, c jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare sha text := c ->> 'sha256'; body text := c ->> 'content'; stored text := c ->> 'storage_path'; size bigint;
begin
  if sha is null or sha !~ '^[0-9a-f]{64}$' then perform private.chip_lab_sync_stop('invalid_change', 'A file needs the SHA-256 of its content.'); end if;
  if stored is not null then
    if stored <> concat_ws('/', p_user, p_project, c ->> 'file_id', c ->> 'revision_id') then perform private.chip_lab_sync_stop('invalid_change', 'That isn''t where this revision is stored.'); end if;
    select (o.metadata ->> 'size')::bigint into size from storage.objects o where o.bucket_id = 'chip-lab-sources' and o.name = stored;
    if size is null or size is distinct from (c ->> 'bytes')::bigint then perform private.chip_lab_sync_stop('content_missing', 'The file''s content hasn''t been uploaded, or not all of it.'); end if;
    return jsonb_build_object('sha256', sha, 'bytes', size, 'storage_path', stored);
  end if;
  if body is null then
    select x.content into body from public.chip_lab_file_contents x where x.project_id = p_project and x.sha256 = sha;
    if not found then
      select r.storage_path, r.bytes into stored, size from public.chip_lab_file_revisions r where r.project_id = p_project and r.sha256 = sha and r.storage_path is not null limit 1;
      if not found then perform private.chip_lab_sync_stop('content_missing', 'The account doesn''t have this content yet. Send it with the change.'); end if;
      return jsonb_build_object('sha256', sha, 'bytes', size, 'storage_path', stored);
    end if;
  elsif private.chip_lab_sha256(body) <> sha then
    perform private.chip_lab_sync_stop('hash_mismatch', 'The content isn''t what its SHA-256 says.');
  end if;
  return jsonb_build_object('sha256', sha, 'bytes', octet_length(body), 'text', body);
end $$;

create or replace function private.chip_lab_check_map(p_files jsonb) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if exists (select 1 from jsonb_object_keys(p_files) k where k !~ '^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,127}$' or k ~ '\.\.') then
    perform private.chip_lab_sync_stop('invalid_path', 'A file''s name can''t be used. Use letters, digits, _ . - and folders.');
  end if;
  if (select count(*) from jsonb_object_keys(p_files)) > 64 then perform private.chip_lab_sync_stop('limit_exceeded', 'A project can have 64 files at most.'); end if;
  if p_files = '{}'::jsonb then perform private.chip_lab_sync_stop('invalid_change', 'A project keeps at least one file.'); end if;
end $$;

create or replace function private.chip_lab_sync_answer(p_project uuid, p_changes jsonb, p_version_created boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('status', 'committed', 'project_id', d.id, 'revision', d.revision, 'manifest_id', m.id, 'tree_sha256', m.tree_sha256, 'name', d.name, 'updated_at', d.updated_at,
           'version_number', d.version_number, 'version_created', p_version_created, 'deleted_at', d.deleted_at,
           'files', (select coalesce(jsonb_agg(c - 'bytes'), '[]'::jsonb) from jsonb_array_elements(p_changes) c))
    from public.chip_lab_designs d join public.chip_lab_manifests m on m.project_id = d.id and m.revision = d.revision where d.id = p_project
$$;

-- Makes a project whose id the client chose, so that it has the same one everywhere and a repeated request can't make a second.
-- p_project: { name, language, description, top_module, template_id, simulation_summary, git_commit }
-- p_files:   [{ file_id, revision_id, path, sha256, content }]
create or replace function public.chip_lab_sync_create(p_operation uuid, p_device uuid, p_id uuid, p_project jsonb, p_files jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid(); req text; out jsonb; c jsonb; body jsonb; map jsonb := '{}'; done jsonb := '[]'; client text; st text; msg text; det text; hnt text; con text;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  begin
    -- As often as chip_lab_save_design allows.
    perform private.throttle('chip_lab_sync_commit', 'user', 1500, 3600, 'Saving too often just now. Your work is still on this device: wait a minute and save again.');
  exception when check_violation then return private.chip_lab_sync_error('rate_limited', sqlerrm);
  end;
  req := private.chip_lab_sha256(jsonb_build_array('create', p_device, p_id, p_project, p_files)::text);
  out := private.chip_lab_sync_begin(me, p_operation, p_device, req);
  if out is not null then return out; end if;
  begin
    if p_id is null or jsonb_typeof(p_files) is distinct from 'array' or jsonb_typeof(p_project) is distinct from 'object' then perform private.chip_lab_sync_stop('invalid_change', 'That isn''t a project.'); end if;
    if exists (select 1 from public.chip_lab_designs where id = p_id and user_id = me) then perform private.chip_lab_sync_stop('project_exists', 'The account has this project already.'); end if;
    select platform into client from public.chip_lab_devices where user_id = me and id = p_device;
    for c in select * from jsonb_array_elements(p_files) loop
      if c ->> 'storage_path' is not null then perform private.chip_lab_sync_stop('invalid_change', 'Large files are added once the project exists.'); end if;
      if c ->> 'content' is null or c ->> 'file_id' is null or c ->> 'revision_id' is null or c ->> 'path' is null then perform private.chip_lab_sync_stop('invalid_change', 'A file needs an id, a revision, a path and its content.'); end if;
      if map ? (c ->> 'path') then perform private.chip_lab_sync_stop('path_taken', 'Two files have the same name: ' || (c ->> 'path')); end if;
      body := private.chip_lab_sync_content(me, p_id, c);
      map := map || jsonb_build_object(c ->> 'path', body -> 'text');
      done := done || jsonb_build_object('file_id', c -> 'file_id', 'revision_id', c -> 'revision_id', 'path', c -> 'path', 'sha256', body -> 'sha256', 'bytes', body -> 'bytes', 'storage_path', null, 'deleted', false);
    end loop;
    perform private.chip_lab_check_map(map);
    perform set_config('semitree.chip_lab_sync', jsonb_build_object('project', p_id, 'device', p_device, 'client', client, 'operation', p_operation, 'git_commit', p_project ->> 'git_commit', 'changes', done)::text, true);
    insert into public.chip_lab_designs (id, user_id, client_id, name, description, kind, language, files, top_module, template_id, simulation_summary, client_updated_at)
      values (p_id, me, 'd-' || replace(p_id::text, '-', ''), btrim(p_project ->> 'name'), left(coalesce(p_project ->> 'description', ''), 2000), 'hdl', coalesce(p_project ->> 'language', 'verilog'),
              map, nullif(p_project ->> 'top_module', ''), nullif(p_project ->> 'template_id', ''), nullif(p_project -> 'simulation_summary', 'null'::jsonb), now());
    perform set_config('semitree.chip_lab_sync', '', true);
    out := private.chip_lab_sync_answer(p_id, done, true);
    insert into public.chip_lab_sync_operations (user_id, id, project_id, device_id, kind, request_sha256, response) values (me, p_operation, p_id, p_device, 'create', req, out);
    insert into public.chip_lab_sync_cursors (user_id, device_id, project_id, revision) values (me, p_device, p_id, (out ->> 'revision')::integer);
    return out;
  exception when sqlstate 'SL001' or integrity_constraint_violation or data_exception then
    get stacked diagnostics st = returned_sqlstate, msg = message_text, det = pg_exception_detail, hnt = pg_exception_hint, con = constraint_name;
    return private.chip_lab_sync_refusal(st, msg, det, hnt, con);
  end;
end $$;

-- Commits changes made from revision p_base_revision, all of them or none. If the project has another revision by now, or a file
-- isn't at the revision the change was made from, nothing is written and the answer says what is there instead.
-- p_changes, each with file_id, revision_id (the new one, chosen by the client) and base_revision_id (null for a new file):
--   { op: 'put', path, sha256, content }        new content (content may be left out if the account has it), and the path it has now
--   { op: 'put', path, sha256, bytes, storage_path }  the same for a large file that was uploaded to chip-lab-sources
--   { op: 'rename', path }                      another path, the same content
--   { op: 'delete' }                            leaves a deletion marker
-- p_settings: { mode: 'save' | 'autosave', label, name, description, top_module, simulation_summary (null clears it), git_commit,
--   keep_replaced: true  also keeps the present copy in the version history (the person chose their own after a conflict),
--   trashed: true | false, restore_version: <version id> } -- the last two only on their own.
create or replace function public.chip_lab_sync_commit(p_operation uuid, p_device uuid, p_project uuid, p_base_revision integer, p_changes jsonb default '[]'::jsonb, p_settings jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid(); req text; out jsonb; d public.chip_lab_designs; f public.chip_lab_files; c jsonb; body jsonb; map jsonb; done jsonb := '[]'; stale jsonb := '[]'; puts jsonb := '{}';
  touched uuid[] := '{}'; client text; op text; new_path text; res jsonb; made boolean := false; st text; msg text; det text; hnt text; con text;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  p_changes := coalesce(p_changes, '[]'::jsonb);
  p_settings := coalesce(p_settings, '{}'::jsonb);
  begin
    -- As often as chip_lab_save_design allows.
    perform private.throttle('chip_lab_sync_commit', 'user', 1500, 3600, 'Saving too often just now. Your work is still on this device: wait a minute and save again.');
  exception when check_violation then return private.chip_lab_sync_error('rate_limited', sqlerrm);
  end;
  req := private.chip_lab_sha256(jsonb_build_array('commit', p_device, p_project, p_base_revision, p_changes, p_settings)::text);
  out := private.chip_lab_sync_begin(me, p_operation, p_device, req);
  if out is not null then return out; end if;
  begin
    if jsonb_typeof(p_changes) <> 'array' or jsonb_typeof(p_settings) <> 'object' or jsonb_array_length(p_changes) > 300 then perform private.chip_lab_sync_stop('invalid_change', 'Those aren''t changes to a project.'); end if;
    select * into d from public.chip_lab_designs where id = p_project and user_id = me for update;
    if not found then perform private.chip_lab_sync_stop('not_found', 'No such project.'); end if;
    if d.origin = 'assignment' then return private.chip_lab_sync_apart(); end if;
    if d.deleted_at is not null and not p_settings ? 'trashed' then perform private.chip_lab_sync_stop('project_deleted', 'The project is in the trash. Restore it first.'); end if;
    if d.revision is distinct from p_base_revision then
      return jsonb_build_object('status', 'conflict', 'code', 'stale_base', 'base_revision', p_base_revision, 'revision', d.revision, 'updated_at', d.updated_at, 'version_number', d.version_number,
        'manifest_id', (select id from public.chip_lab_manifests where project_id = d.id and revision = d.revision), 'changes', private.chip_lab_changes_json(d.id, coalesce(p_base_revision, 0)));
    end if;
    if (p_settings ? 'trashed' or p_settings ? 'restore_version') and jsonb_array_length(p_changes) > 0 then perform private.chip_lab_sync_stop('invalid_change', 'That can''t be combined with changes to files.'); end if;
    select platform into client from public.chip_lab_devices where user_id = me and id = p_device;

    map := d.files;
    for c in select * from jsonb_array_elements(p_changes) loop
      op := c ->> 'op';
      if op is null or op not in ('put', 'rename', 'delete') or c ->> 'file_id' is null or c ->> 'revision_id' is null then perform private.chip_lab_sync_stop('invalid_change', 'A change needs what it does, a file and a revision.'); end if;
      if (c ->> 'file_id')::uuid = any (touched) then perform private.chip_lab_sync_stop('invalid_change', 'One change for each file.'); end if;
      touched := touched || (c ->> 'file_id')::uuid;
      select * into f from public.chip_lab_files where id = (c ->> 'file_id')::uuid and project_id = d.id;
      if not found then
        if op <> 'put' or c ->> 'base_revision_id' is not null then perform private.chip_lab_sync_stop('invalid_change', 'The project has no such file.'); end if;
      elsif f.head_revision_id::text is distinct from c ->> 'base_revision_id' then
        stale := stale || jsonb_build_object('file_id', f.id, 'path', f.path, 'code', case when f.deleted_at is null then 'file_changed' else 'file_deleted' end,
          'base_revision_id', c -> 'base_revision_id', 'revision_id', f.head_revision_id, 'sha256', f.sha256, 'deleted_at', f.deleted_at);
        continue;
      elsif f.deleted_at is not null and op <> 'put' then
        perform private.chip_lab_sync_stop('invalid_change', 'That file is deleted already.');
      end if;
      new_path := case when op = 'delete' then f.path else c ->> 'path' end;
      if new_path is null then perform private.chip_lab_sync_stop('invalid_change', 'A file needs a path.'); end if;
      body := case when op = 'put' then private.chip_lab_sync_content(me, d.id, c)
                   else jsonb_build_object('sha256', f.sha256, 'bytes', f.bytes, 'storage_path', f.storage_path) || case when f.storage_path is null then jsonb_build_object('text', d.files -> f.path) else '{}'::jsonb end end;
      if f.id is not null and f.deleted_at is null then map := map - f.path; end if;
      if op <> 'delete' then
        if puts ? new_path then perform private.chip_lab_sync_stop('path_taken', 'Two files would be called ' || new_path); end if;
        puts := puts || jsonb_build_object(new_path, body -> 'text');
      end if;
      done := done || jsonb_build_object('file_id', c -> 'file_id', 'revision_id', c -> 'revision_id', 'path', new_path, 'sha256', body -> 'sha256', 'bytes', body -> 'bytes', 'storage_path', body -> 'storage_path', 'deleted', op = 'delete');
    end loop;
    if jsonb_array_length(stale) > 0 then
      return jsonb_build_object('status', 'conflict', 'code', 'stale_file', 'base_revision', p_base_revision, 'revision', d.revision, 'updated_at', d.updated_at, 'version_number', d.version_number, 'files', stale);
    end if;
    for new_path, body in select * from jsonb_each(puts) loop
      -- The files that move or go have left the map already, so whoever is still there keeps the name.
      if map ? new_path or exists (select 1 from public.chip_lab_files x where x.project_id = d.id and x.deleted_at is null and x.storage_path is not null and x.path = new_path and x.id <> all (touched)) then
        perform private.chip_lab_sync_stop('path_taken', 'The project has another file called ' || new_path);
      end if;
      -- A null is a large file: it has a revision, but no text in the project's row.
      if jsonb_typeof(body) = 'string' then map := map || jsonb_build_object(new_path, body); end if;
    end loop;
    if d.kind = 'hdl' and jsonb_array_length(p_changes) > 0 then perform private.chip_lab_check_map(map); end if;
    if (select count(*) from public.chip_lab_files x where x.project_id = d.id and x.deleted_at is null and x.id <> all (touched)) + (select count(*) from jsonb_object_keys(puts)) > 128 then
      perform private.chip_lab_sync_stop('limit_exceeded', 'A project can have 128 files at most, large ones included.');
    end if;

    perform set_config('semitree.chip_lab_sync', jsonb_build_object('project', d.id, 'device', p_device, 'client', client, 'operation', p_operation, 'git_commit', p_settings ->> 'git_commit', 'changes', done,
      'reason', case when p_settings ? 'restore_version' then 'restore' else 'commit' end)::text, true);
    if p_settings ? 'trashed' then
      update public.chip_lab_designs set deleted_at = case when (p_settings ->> 'trashed')::boolean then coalesce(deleted_at, now()) end, client_updated_at = greatest(now(), client_updated_at + interval '1 millisecond') where id = d.id;
    elsif p_settings ? 'restore_version' then
      if not exists (select 1 from public.chip_lab_design_versions v where v.id = (p_settings ->> 'restore_version')::uuid and v.design_id = d.id) then perform private.chip_lab_sync_stop('revision_unknown', 'That version isn''t kept any more.'); end if;
      res := private.chip_lab_restore_version_impl((p_settings ->> 'restore_version')::uuid, d.revision);
      made := true;
    else
      if (p_settings ->> 'keep_replaced')::boolean then
        perform public.chip_lab_add_version(d, public.chip_lab_next_version(d.id), 'before-overwrite', 'Kept before "keep my version"');
      end if;
      res := private.chip_lab_save_design_impl(d.id, d.revision, coalesce(p_settings ->> 'mode', 'save'), p_settings ->> 'name', left(p_settings ->> 'description', 2000), case when jsonb_array_length(p_changes) > 0 then map end, nullif(p_settings ->> 'top_module', ''),
        nullif(p_settings -> 'simulation_summary', 'null'::jsonb), p_settings -> 'simulation_summary' = 'null'::jsonb, left(p_settings ->> 'label', 120));
      made := coalesce((res ->> 'version_created')::boolean, false);
    end if;
    perform set_config('semitree.chip_lab_sync', '', true);
    if res is not null and res ->> 'status' <> 'saved' then perform private.chip_lab_sync_stop('invalid_change', 'The change couldn''t be saved.'); end if;
    out := private.chip_lab_sync_answer(d.id, done, made);
    insert into public.chip_lab_sync_operations (user_id, id, project_id, device_id, kind, request_sha256, response) values (me, p_operation, d.id, p_device, 'commit', req, out);
    insert into public.chip_lab_sync_cursors (user_id, device_id, project_id, revision) values (me, p_device, d.id, (out ->> 'revision')::integer)
      on conflict (user_id, device_id, project_id) do update set revision = excluded.revision, acked_at = now();
    return out;
  exception when sqlstate 'SL001' or integrity_constraint_violation or data_exception then
    get stacked diagnostics st = returned_sqlstate, msg = message_text, det = pg_exception_detail, hnt = pg_exception_hint, con = constraint_name;
    return private.chip_lab_sync_refusal(st, msg, det, hnt, con);
  end;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.chip_lab_sync_register_device(uuid, text, text, text)', 'public.chip_lab_sync_manifest(uuid, integer)', 'public.chip_lab_sync_changes(uuid, integer)',
    'public.chip_lab_sync_download(uuid, uuid[])', 'public.chip_lab_sync_reconcile(jsonb)', 'public.chip_lab_sync_ack(uuid, uuid, integer)', 'public.chip_lab_sync_operation(uuid)',
    'public.chip_lab_sync_create(uuid, uuid, uuid, jsonb, jsonb)', 'public.chip_lab_sync_commit(uuid, uuid, uuid, integer, jsonb, jsonb)', 'public.chip_lab_source_unused(text)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ------------------------------------------------------------------ 7. older functions that have to know
-- A copy of a project has its large files too. It names the same stored objects, which stay as long as any revision does.
do $$
begin
  if to_regprocedure('private.chip_lab_duplicate_design_text(uuid, text)') is null then
    alter function private.chip_lab_duplicate_design_impl(uuid, text) rename to chip_lab_duplicate_design_text;
  end if;
  if to_regprocedure('private.chip_lab_record_run_store(uuid, jsonb)') is null then
    alter function private.chip_lab_record_run_impl(uuid, jsonb) rename to chip_lab_record_run_store;
  end if;
end $$;
create or replace function private.chip_lab_duplicate_design_impl(p_design_id uuid, p_name text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare made uuid := private.chip_lab_duplicate_design_text(p_design_id, p_name); d public.chip_lab_designs; ctx jsonb;
begin
  if made is not null then
    select jsonb_build_object('project', made, 'changes', jsonb_agg(jsonb_build_object('file_id', gen_random_uuid(), 'revision_id', gen_random_uuid(), 'path', path, 'sha256', sha256, 'bytes', bytes, 'storage_path', storage_path, 'deleted', false)))
      into ctx from public.chip_lab_files where project_id = p_design_id and deleted_at is null and storage_path is not null;
    if ctx -> 'changes' <> 'null'::jsonb then
      perform set_config('semitree.chip_lab_sync', ctx::text, true);
      update public.chip_lab_designs set client_updated_at = client_updated_at + interval '1 millisecond' where id = made;
      perform set_config('semitree.chip_lab_sync', '', true);
    end if;
  end if;
  return made;
end $$;

-- A run says the SHA-256 of the project's tree as it ran (tree_sha256, see chip_lab_manifests).
create or replace function private.chip_lab_record_run_impl(p_design_id uuid, p_run jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare out jsonb := private.chip_lab_record_run_store(p_design_id, p_run); tree text := p_run ->> 'tree_sha256'; dev public.chip_lab_devices;
begin
  if tree ~ '^[0-9a-f]{64}$' then
    select * into dev from public.chip_lab_devices where user_id = auth.uid() and id::text = p_run ->> 'device_id';
    update public.chip_lab_runs r
       set tree_sha256 = tree, device_id = dev.id, source_client = dev.platform,
           -- The newest one up to where the client was: the same tree can be saved more than once.
           manifest_id = (select m.id from public.chip_lab_manifests m where m.project_id = r.design_id and m.tree_sha256 = tree order by m.revision <= r.design_revision desc, m.revision desc limit 1)
     where r.id = (out ->> 'id')::uuid;
  end if;
  return out;
end $$;

-- Same as migration 23, with the large files that no other project names.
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
                   union all select file_path from public.chip_lab_spec_versions where design_id = d.id and file_path is not null) x), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(distinct r.storage_path) from public.chip_lab_file_revisions r where r.project_id = d.id and r.storage_path is not null
                   and not exists (select 1 from public.chip_lab_file_revisions o where o.storage_path = r.storage_path and o.project_id <> d.id)), '[]'::jsonb));
  if not coalesce(p_keep_reports, true) then
    delete from public.chip_lab_verification_reports where design_id = d.id;
  end if;
  select count(*) into kept from public.chip_lab_verification_reports where design_id = d.id;
  delete from public.chip_lab_designs where id = d.id;
  return out || jsonb_build_object('reports_kept', kept);
end $$;
revoke all on function public.chip_lab_purge_design(uuid, text, boolean) from public, anon;
grant execute on function public.chip_lab_purge_design(uuid, text, boolean) to authenticated;

-- ------------------------------------------------------------------ 8. who may listen
do $$
begin
  if to_regclass('realtime.messages') is not null
     and not exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'chip lab: own project changes') then
    create policy "chip lab: own project changes" on realtime.messages for select to authenticated
      using (realtime.messages.extension = 'broadcast' and (select realtime.topic()) = 'chip-lab:' || (select auth.uid())::text);
  end if;
end $$;

-- ------------------------------------------------------------------ 9. for an administrator, in the SQL Editor
-- How much the history takes.
create or replace function private.chip_lab_sync_report()
returns table (projects bigint, projects_without_manifest bigint, files bigint, deleted_files bigint, file_revisions bigint, manifests bigint, contents bigint, contents_mb numeric, operations bigint, devices bigint)
language sql stable set search_path = '' as $$
  select (select count(*) from public.chip_lab_designs),
         (select count(*) from public.chip_lab_designs d where d.origin <> 'assignment' and not exists (select 1 from public.chip_lab_manifests m where m.project_id = d.id and m.revision = d.revision)),
         (select count(*) from public.chip_lab_files where deleted_at is null), (select count(*) from public.chip_lab_files where deleted_at is not null),
         (select count(*) from public.chip_lab_file_revisions), (select count(*) from public.chip_lab_manifests), (select count(*) from public.chip_lab_file_contents),
         round(pg_total_relation_size('public.chip_lab_file_contents') / 1048576.0, 2), (select count(*) from public.chip_lab_sync_operations), (select count(*) from public.chip_lab_devices)
$$;

-- Thins out old history. Nothing calls it: saving never deletes a revision. Without p_apply it only counts.
-- A manifest goes only if it is older than p_days (30 at least) and is not: the newest of its project, one that a kept version, a
-- run or a verification report names, or the last one a device has confirmed. Then the file revisions that no remaining manifest
-- names go (deletion markers and each file's newest stay), then texts that no remaining revision names. Stored objects that lose
-- their last revision are found by chip_lab_unused_files, which the owner's own client uses to delete them.
create or replace function private.chip_lab_sync_cleanup(p_days integer default 180, p_apply boolean default false) returns jsonb
language plpgsql set search_path = '' as $$
declare gone_manifests uuid[]; gone_revisions uuid[]; n_contents bigint := 0; n_operations bigint := 0; before timestamptz := now() - make_interval(days => greatest(p_days, 30));
begin
  if p_apply then lock table public.chip_lab_designs in share row exclusive mode; end if;
  select coalesce(array_agg(m.id), '{}') into gone_manifests from public.chip_lab_manifests m join public.chip_lab_designs d on d.id = m.project_id
   where m.created_at < before and m.revision <> d.revision
     and not exists (select 1 from public.chip_lab_design_versions v where v.design_id = m.project_id and v.design_revision = m.revision)
     and not exists (select 1 from public.chip_lab_runs r where r.manifest_id = m.id or (r.design_id = m.project_id and r.design_revision = m.revision))
     and not exists (select 1 from public.chip_lab_verification_reports r where r.design_id = m.project_id and r.created_at >= m.created_at and r.created_at < coalesce((select min(x.created_at) from public.chip_lab_manifests x where x.project_id = m.project_id and x.revision > m.revision), 'infinity'))
     and not exists (select 1 from public.chip_lab_sync_cursors c where c.project_id = m.project_id and c.revision = m.revision);
  select coalesce(array_agg(r.id), '{}') into gone_revisions from public.chip_lab_file_revisions r join public.chip_lab_files f on f.id = r.file_id
   where r.created_at < before and r.id <> f.head_revision_id and r.change <> 'deleted'
     and not exists (select 1 from public.chip_lab_manifests m where m.project_id = r.project_id and r.id = any (m.file_revisions) and m.id <> all (gone_manifests));
  if p_apply then
    delete from public.chip_lab_manifests where id = any (gone_manifests);
    delete from public.chip_lab_file_revisions where id = any (gone_revisions);
    delete from public.chip_lab_file_contents c where c.created_at < before and not exists (select 1 from public.chip_lab_file_revisions r where r.project_id = c.project_id and r.sha256 = c.sha256 and r.storage_path is null);
    get diagnostics n_contents = row_count;
    delete from public.chip_lab_sync_operations where created_at < before;
    get diagnostics n_operations = row_count;
  end if;
  return jsonb_build_object('applied', p_apply, 'older_than', before, 'manifests', cardinality(gone_manifests), 'file_revisions', cardinality(gone_revisions), 'contents', n_contents, 'operations', n_operations);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname like 'chip\_lab%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.name);
  end loop;
end $$;

-- ------------------------------------------------------------------ 10. personal data export
-- Same as migration 22, with the synchronization tables added.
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
    'chip_lab_design_versions', 'chip_lab_shares', 'chip_lab_jobs', 'anonymous_imports', 'chip_lab_runs', 'chip_lab_run_assertions', 'chip_lab_run_coverage', 'chip_lab_github_accounts', 'chip_lab_github_installations', 'chip_lab_repo_links', 'chip_lab_git_audit',
    'chip_lab_specs', 'chip_lab_spec_versions', 'chip_lab_spec_links', 'chip_lab_artifacts', 'chip_lab_verification_reports',
    'chip_lab_devices', 'chip_lab_files', 'chip_lab_file_revisions', 'chip_lab_file_contents', 'chip_lab_manifests'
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

notify pgrst, 'reload schema';
