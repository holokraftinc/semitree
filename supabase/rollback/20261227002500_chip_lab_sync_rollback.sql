-- Undoes 20261227002500_chip_lab_sync.sql. Run it only in the SQL Editor, and only if that file caused a problem.
-- The website goes on saving with the older functions by itself as soon as the new ones are missing.
-- What students have today stays: projects with their current files, versions, runs, share links. What is lost is what only
-- that file kept: file ids, the history of single files, manifests, the devices, and the large files that the Mac app stored
-- (their objects stay in the bucket chip-lab-sources, but no project names them any more). A Mac that was synchronizing keeps
-- its own copy of every project and says that the account can't synchronize.
-- If students have stored large files, this stops before changing anything. To go on all the same, first run:
--   set semitree.give_up_large_files = 'yes';
begin;
do $$ begin
  if exists (select 1 from public.chip_lab_files where storage_path is not null and deleted_at is null) and coalesce(current_setting('semitree.give_up_large_files', true), '') <> 'yes' then
    raise exception 'Some projects have large files that only this file''s tables know about. Read the note at the top before going on.';
  end if;
end $$;
drop trigger if exists zz_sync_record on public.chip_lab_designs;
do $$ begin
  if to_regclass('realtime.messages') is not null then execute 'drop policy if exists "chip lab: own project changes" on realtime.messages'; end if;
end $$;
drop policy if exists "chip lab sources: owner reads" on storage.objects;
drop policy if exists "chip lab sources: owner uploads" on storage.objects;
drop policy if exists "chip lab sources: owner deletes unused" on storage.objects;
drop policy if exists "chip lab sources: within the account's limit" on storage.objects;

drop function private.chip_lab_duplicate_design_impl(uuid, text);
alter function private.chip_lab_duplicate_design_text(uuid, text) rename to chip_lab_duplicate_design_impl;
drop function private.chip_lab_record_run_impl(uuid, jsonb);
alter function private.chip_lab_record_run_store(uuid, jsonb) rename to chip_lab_record_run_impl;

alter table public.chip_lab_runs drop column if exists manifest_id, drop column if exists tree_sha256, drop column if exists source_client, drop column if exists device_id;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as name from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where (n.nspname = 'public' and (p.proname like 'chip\_lab\_sync\_%' or p.proname = 'chip_lab_source_unused'))
               or (n.nspname = 'private' and (p.proname like 'chip\_lab\_sync\_%' or p.proname in ('chip_lab_add_file_revision', 'chip_lab_manifest_json', 'chip_lab_changes_json', 'chip_lab_check_map', 'chip_lab_sha256'))) loop
    execute format('drop function %s cascade', f.name);
  end loop;
end $$;
drop table if exists public.chip_lab_sync_cursors, public.chip_lab_sync_operations, public.chip_lab_manifests, public.chip_lab_file_contents, public.chip_lab_file_revisions, public.chip_lab_files, public.chip_lab_devices;

-- As they were in migrations 22, 23 and 24.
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
create or replace function private.chip_lab_storage_used(p_user uuid) returns table (files bigint, bytes bigint)
language sql stable security definer set search_path = '' as $$
  select count(*), coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint
    from storage.objects o
   where o.bucket_id in ('chip-lab-logs', 'chip-lab-waves', 'chip-lab-documents', 'chip-lab-sim-inputs')
     and o.name collate "C" >= p_user::text || '/' and o.name collate "C" < p_user::text || '0'
$$;
create or replace function private.chip_lab_unused_files_impl() returns table (bucket text, path text)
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
    'chip_lab_specs', 'chip_lab_spec_versions', 'chip_lab_spec_links', 'chip_lab_artifacts', 'chip_lab_verification_reports'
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

-- Projects made from here on have no large files. An empty bucket goes; one with files in it stays, private and without any
-- policy, until an administrator empties it.
do $$ begin
  delete from storage.buckets b where b.id = 'chip-lab-sources' and not exists (select 1 from storage.objects o where o.bucket_id = b.id);
exception when others then raise notice 'The bucket chip-lab-sources is still there. Delete it on the Storage page.';
end $$;
notify pgrst, 'reload schema';
commit;
