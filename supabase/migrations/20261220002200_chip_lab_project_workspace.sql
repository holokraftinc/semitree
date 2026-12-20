-- Chip Lab Phase 5 of the design and verification environment: the project workspace.
--
-- A Chip Lab project is one saved design (chip_lab_designs): it already holds the HDL files, the saved versions, the
-- compile and simulation runs (with assertions, coverage and waveforms) and the linked Git repository. This migration
-- adds only what was missing to manage the whole lifecycle from one place:
--
-- * chip_lab_specs + chip_lab_spec_versions: specifications. Every edit or upload is a new, unchangeable version (text
--   written in Chip Lab, or text taken out of an uploaded PDF, Markdown, TXT or DOCX file by the browser; the original
--   upload is kept in the private chip-lab-documents bucket).
-- * chip_lab_spec_links: which design files and which testbenches a specification is about (traceability).
-- * chip_lab_artifacts: other project files (design documents, generated outputs) kept in the chip-lab-documents bucket.
-- * chip_lab_verification_reports: a frozen record of the evidence at one moment (specification versions, design
--   revision, Git commit, runs, assertion and coverage numbers) plus the reviewer's own judgement. Built by the
--   database from the stored rows, never from numbers the browser sends. A report outlives its project.
-- * chip_lab_runs.kept: a run kept as evidence is never removed by the "newest 100 runs" clean-up.
-- * chip_lab_designs.deleted_at: deleting a project first moves it to the trash; only "delete forever" removes it,
--   and even then its verification reports stay unless the owner asks for them to go too. Nothing on GitHub is
--   touched by any of this.
--
-- Every table has Row Level Security: a user sees only their own rows. Writes go through the functions below, which
-- check that the caller owns the project. Storage objects are private (no public bucket, no public URLs).

do $$
begin
  if to_regclass('public.chip_lab_repo_links') is null then
    raise exception 'Run 20261220002100_chip_lab_git.sql (Chip Lab Git integration) before this file.';
  end if;
end $$;

-- ------------------------------------------------------------------ 1. trash, and runs kept as evidence
alter table public.chip_lab_designs add column deleted_at timestamptz;
alter table public.chip_lab_runs add column kept boolean not null default false;
create index chip_lab_runs_kept on public.chip_lab_runs (design_id) where kept;

create or replace function public.chip_lab_kept_run_limit() returns integer language sql immutable set search_path = '' as $$ select 20 $$;

-- ------------------------------------------------------------------ 2. specifications
create table public.chip_lab_specs (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade default auth.uid(),
  design_id       uuid not null references public.chip_lab_designs (id) on delete cascade,
  title           text not null check (char_length(btrim(title)) between 1 and 200),
  description     text not null default '' check (char_length(description) <= 2000),
  -- A folder to organise specifications in, like "interfaces/bus" ('' = top level).
  folder          text not null default '' check (folder = '' or (folder ~ '^[A-Za-z0-9_][A-Za-z0-9 _.\-/]{0,99}$' and folder !~ '(^|/)\.\.?(/|$)' and folder !~ '//' and folder !~ '/$')),
  status          text not null default 'draft' check (status in ('draft', 'in-review', 'approved', 'obsolete')),
  current_version integer not null default 0 check (current_version between 0 and 100),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index chip_lab_specs_design on public.chip_lab_specs (design_id);
create index chip_lab_specs_user on public.chip_lab_specs (user_id);

create table public.chip_lab_spec_versions (
  id              uuid primary key default gen_random_uuid(),
  spec_id         uuid not null references public.chip_lab_specs (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  design_id       uuid not null references public.chip_lab_designs (id) on delete cascade,
  version_number  integer not null check (version_number between 1 and 100),
  note            text not null default '' check (char_length(note) <= 300),
  -- The text of this version: written in Chip Lab, or extracted from the upload (may be empty when nothing could be
  -- extracted, e.g. a scanned PDF). Always shown as plain text, never as HTML.
  body            text not null default '' check (char_length(body) <= 500000),
  body_format     text not null default 'text' check (body_format in ('markdown', 'text')),
  body_sha256     text not null check (body_sha256 ~ '^[0-9a-f]{64}$'),
  source          text not null check (source in ('written', 'upload')),
  -- How the text was obtained: written | plain (MD/TXT read as UTF-8) | pdf | docx | none (kept as a file only).
  extraction      text not null check (extraction in ('written', 'plain', 'pdf', 'docx', 'none')),
  extraction_note text not null default '' check (char_length(extraction_note) <= 500),
  -- The original upload, if any: <user id>/<design id>/<object id> in the chip-lab-documents bucket.
  file_name       text check (file_name is null or char_length(file_name) between 1 and 200),
  file_path       text check (file_path is null or char_length(file_path) <= 120),
  file_mime       text check (file_mime is null or file_mime in ('application/pdf', 'text/plain', 'text/markdown', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  file_bytes      integer check (file_bytes is null or file_bytes between 0 and 10485760),
  file_sha256     text check (file_sha256 is null or file_sha256 ~ '^[0-9a-f]{64}$'),
  created_at      timestamptz not null default now(),
  unique (spec_id, version_number),
  check ((source = 'upload') = (file_path is not null)),
  check ((source = 'written') = (extraction = 'written'))
);
create index chip_lab_spec_versions_design on public.chip_lab_spec_versions (design_id, created_at desc);
create index chip_lab_spec_versions_user on public.chip_lab_spec_versions (user_id);

create table public.chip_lab_spec_links (
  id         bigint generated always as identity primary key,
  spec_id    uuid not null references public.chip_lab_specs (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  design_id  uuid not null references public.chip_lab_designs (id) on delete cascade,
  -- design-file: an HDL source (or header) the specification describes. testbench: a test that checks it.
  kind       text not null check (kind in ('design-file', 'testbench')),
  target     text not null check (target ~ '^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,127}$'),
  created_at timestamptz not null default now(),
  unique (spec_id, kind, target)
);
create index chip_lab_spec_links_design on public.chip_lab_spec_links (design_id);
create index chip_lab_spec_links_user on public.chip_lab_spec_links (user_id);

-- ------------------------------------------------------------------ 3. other project files (documents, generated outputs)
create table public.chip_lab_artifacts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  design_id     uuid not null references public.chip_lab_designs (id) on delete cascade,
  -- Where it shows in the project, like "docs/timing.pdf".
  path          text not null check (path ~ '^[A-Za-z0-9_][A-Za-z0-9 _.()\-/]{0,199}$' and path !~ '(^|/)\.\.?(/|$)' and path !~ '//' and path !~ '/$'),
  kind          text not null check (kind in ('document', 'generated', 'other')),
  mime          text not null check (mime in ('application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json',
                                              'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                                              'image/png', 'image/jpeg', 'application/zip', 'application/gzip')),
  bytes         integer not null check (bytes between 0 and 10485760),
  sha256        text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  storage_path  text not null unique check (char_length(storage_path) <= 120),
  note          text not null default '' check (char_length(note) <= 300),
  -- The run that produced it, when it is a generated output (the link goes if the run is removed; the file stays).
  source_run_id uuid references public.chip_lab_runs (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (design_id, path)
);
create index chip_lab_artifacts_user on public.chip_lab_artifacts (user_id);

-- ------------------------------------------------------------------ 4. verification reports (frozen evidence)
create table public.chip_lab_verification_reports (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  -- Set to null when the project is deleted forever: the report, with its frozen snapshot, stays.
  design_id    uuid references public.chip_lab_designs (id) on delete set null,
  project_name text not null check (char_length(project_name) between 1 and 120),
  title        text not null check (char_length(btrim(title)) between 1 and 200),
  -- Everything the report is about, copied from the stored rows when it was made.
  snapshot     jsonb not null check (jsonb_typeof(snapshot) = 'object' and pg_column_size(snapshot) <= 400000),
  -- The reviewer's judgement per specification: [{spec_id, judgement, note}]. Never set by a simulation result.
  review       jsonb not null default '[]'::jsonb check (jsonb_typeof(review) = 'array' and jsonb_array_length(review) <= 200 and pg_column_size(review) <= 100000),
  created_at   timestamptz not null default now()
);
create index chip_lab_verification_reports_design on public.chip_lab_verification_reports (design_id, created_at desc);
create index chip_lab_verification_reports_user on public.chip_lab_verification_reports (user_id);

-- ------------------------------------------------------------------ 5. Row Level Security
-- Owners read their rows and may delete artifacts and reports directly (the browser removes the stored file first).
-- Every other write goes through the functions below.
do $$
declare t text;
begin
  foreach t in array array['chip_lab_specs', 'chip_lab_spec_versions', 'chip_lab_spec_links', 'chip_lab_artifacts', 'chip_lab_verification_reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, public', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "%s: owner reads" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t, t);
  end loop;
end $$;
grant delete on public.chip_lab_artifacts, public.chip_lab_verification_reports to authenticated;
create policy "chip_lab_artifacts: owner deletes" on public.chip_lab_artifacts for delete to authenticated using (user_id = (select auth.uid()));
create policy "chip_lab_verification_reports: owner deletes" on public.chip_lab_verification_reports for delete to authenticated using (user_id = (select auth.uid()));

create trigger zz_rate_limit before insert on public.chip_lab_specs for each row execute function private.rate_limit_insert('120', '3600');
create trigger zz_rate_limit before insert on public.chip_lab_spec_versions for each row execute function private.rate_limit_insert('300', '3600');
create trigger zz_rate_limit before insert on public.chip_lab_artifacts for each row execute function private.rate_limit_insert('300', '3600');
create trigger zz_rate_limit before insert on public.chip_lab_verification_reports for each row execute function private.rate_limit_insert('60', '3600');
create trigger zz_row_cap before insert on public.chip_lab_specs for each row execute function private.cap_rows_per_user('2000');
create trigger zz_row_cap before insert on public.chip_lab_artifacts for each row execute function private.cap_rows_per_user('4000');
create trigger zz_row_cap before insert on public.chip_lab_verification_reports for each row execute function private.cap_rows_per_user('2000');

-- ------------------------------------------------------------------ 6. private document storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('chip-lab-documents', 'chip-lab-documents', false, 10485760,
   array['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json',
         'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png', 'image/jpeg', 'application/zip', 'application/gzip'])
on conflict (id) do nothing;

-- <user id>/<design id>/<object id>; the user must own the design. The object name never contains the file's own
-- name (that is kept in the table). No update policy: a stored file is never changed, only replaced by a new one.
create policy "chip lab documents: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'chip-lab-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "chip lab documents: owner uploads" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chip-lab-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and exists (select 1 from public.chip_lab_designs d where d.id::text = (storage.foldername(objects.name))[2] and d.user_id = (select auth.uid()) and d.deleted_at is null)
    and objects.name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}$'
  );
create policy "chip lab documents: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'chip-lab-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ------------------------------------------------------------------ 7. helpers
-- The caller's own project, not in the trash. Raises if it isn't theirs.
create or replace function private.chip_lab_my_project(p_design uuid) returns public.chip_lab_designs
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); d public.chip_lab_designs;
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into d from public.chip_lab_designs where id = p_design and user_id = me;
  if not found then raise exception 'No such project' using errcode = '42501'; end if;
  if d.deleted_at is not null then raise exception 'This project is in the trash. Restore it first.' using errcode = 'check_violation'; end if;
  return d;
end $$;
revoke all on function private.chip_lab_my_project(uuid) from public, anon, authenticated;

-- Checks a file the browser says it uploaded: the object must exist in the caller's folder for this project, and its
-- size and type are read from Storage, not taken from the browser. Returns {size, mime}.
create or replace function private.chip_lab_stored_object(p_design uuid, p_path text, p_allowed text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); m jsonb; sz bigint; mt text;
begin
  if p_path is null or p_path !~ ('^' || me::text || '/' || p_design::text || '/[0-9a-f-]{36}$') then
    raise exception 'That file location isn''t allowed' using errcode = 'check_violation';
  end if;
  select coalesce(o.metadata, '{}'::jsonb) into m from storage.objects o where o.bucket_id = 'chip-lab-documents' and o.name = p_path;
  if not found then raise exception 'The uploaded file wasn''t found. Upload it again.' using errcode = 'check_violation'; end if;
  sz := nullif(m ->> 'size', '')::bigint;
  mt := nullif(m ->> 'mimetype', '');
  if sz is not null and sz > 10485760 then raise exception 'Files can be at most 10 MB' using errcode = 'check_violation'; end if;
  if mt is not null and not (mt = any (p_allowed)) then raise exception 'That file type isn''t allowed here' using errcode = 'check_violation'; end if;
  return jsonb_build_object('size', sz, 'mime', mt);
end $$;
revoke all on function private.chip_lab_stored_object(uuid, text, text[]) from public, anon, authenticated;

-- Adds one version to a specification from {note, body, body_format, source, extraction, extraction_note, file_name,
-- file_path, file_mime, file_bytes, file_sha256}.
create or replace function private.chip_lab_spec_version_add(s public.chip_lab_specs, p jsonb) returns public.chip_lab_spec_versions
language plpgsql security definer set search_path = '' as $$
declare
  v public.chip_lab_spec_versions;
  body text := coalesce(p ->> 'body', '');
  src text := coalesce(p ->> 'source', 'written');
  obj jsonb;
  spec_mimes text[] := array['application/pdf', 'text/plain', 'text/markdown', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'That specification version isn''t valid' using errcode = 'check_violation'; end if;
  if s.current_version >= 100 then
    raise exception 'A specification keeps at most 100 versions. Create a new specification for further changes.' using errcode = 'check_violation';
  end if;
  if src = 'upload' then
    obj := private.chip_lab_stored_object(s.design_id, p ->> 'file_path', spec_mimes);
  elsif src = 'written' and char_length(btrim(body)) = 0 then
    raise exception 'Write some text for the specification first' using errcode = 'check_violation';
  end if;
  insert into public.chip_lab_spec_versions (spec_id, user_id, design_id, version_number, note, body, body_format, body_sha256, source, extraction,
                                             extraction_note, file_name, file_path, file_mime, file_bytes, file_sha256)
  values (s.id, s.user_id, s.design_id, s.current_version + 1, left(coalesce(p ->> 'note', ''), 300), body, coalesce(p ->> 'body_format', 'text'),
          encode(sha256(convert_to(body, 'UTF8')), 'hex'), src,
          case when src = 'written' then 'written' else coalesce(p ->> 'extraction', 'none') end,
          left(coalesce(p ->> 'extraction_note', ''), 500),
          case when src = 'upload' then left(p ->> 'file_name', 200) end,
          case when src = 'upload' then p ->> 'file_path' end,
          case when src = 'upload' then coalesce(obj ->> 'mime', p ->> 'file_mime') end,
          case when src = 'upload' then coalesce((obj ->> 'size')::integer, (p ->> 'file_bytes')::integer) end,
          case when src = 'upload' then nullif(p ->> 'file_sha256', '') end)
  returning * into v;
  update public.chip_lab_specs set current_version = v.version_number, updated_at = now() where id = s.id;
  return v;
end $$;
revoke all on function private.chip_lab_spec_version_add(public.chip_lab_specs, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ 8. specification functions
create or replace function public.chip_lab_create_spec(p_design uuid, p_title text, p_description text, p_folder text, p_version jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.chip_lab_designs; s public.chip_lab_specs; v public.chip_lab_spec_versions;
begin
  d := private.chip_lab_my_project(p_design);
  if (select count(*) from public.chip_lab_specs where design_id = d.id) >= 100 then
    raise exception 'A project can have at most 100 specifications' using errcode = 'check_violation';
  end if;
  insert into public.chip_lab_specs (user_id, design_id, title, description, folder)
  values (d.user_id, d.id, btrim(coalesce(p_title, '')), left(coalesce(p_description, ''), 2000), coalesce(p_folder, ''))
  returning * into s;
  v := private.chip_lab_spec_version_add(s, p_version);
  return jsonb_build_object('spec_id', s.id, 'version_id', v.id, 'version_number', v.version_number);
end $$;

-- A new version, only if nobody added one since the caller read version p_expected (otherwise 'conflict').
create or replace function public.chip_lab_add_spec_version(p_spec uuid, p_expected integer, p_version jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.chip_lab_specs; v public.chip_lab_spec_versions;
begin
  if auth.uid() is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into s from public.chip_lab_specs where id = p_spec and user_id = auth.uid() for update;
  if not found then raise exception 'No such specification' using errcode = '42501'; end if;
  perform private.chip_lab_my_project(s.design_id);
  if s.current_version <> p_expected then
    return jsonb_build_object('status', 'conflict', 'current_version', s.current_version);
  end if;
  v := private.chip_lab_spec_version_add(s, p_version);
  return jsonb_build_object('status', 'saved', 'version_id', v.id, 'version_number', v.version_number);
end $$;

create or replace function public.chip_lab_update_spec(p_spec uuid, p_title text, p_description text, p_folder text, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.chip_lab_specs;
begin
  if auth.uid() is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into s from public.chip_lab_specs where id = p_spec and user_id = auth.uid();
  if not found then raise exception 'No such specification' using errcode = '42501'; end if;
  perform private.chip_lab_my_project(s.design_id);
  update public.chip_lab_specs
     set title = btrim(coalesce(p_title, title)), description = left(coalesce(p_description, description), 2000),
         folder = coalesce(p_folder, folder), status = coalesce(p_status, status), updated_at = now()
   where id = s.id;
end $$;

-- Links (or unlinks) a specification to a design file or a testbench of the same project.
create or replace function public.chip_lab_link_spec(p_spec uuid, p_kind text, p_target text, p_linked boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.chip_lab_specs;
begin
  if auth.uid() is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into s from public.chip_lab_specs where id = p_spec and user_id = auth.uid();
  if not found then raise exception 'No such specification' using errcode = '42501'; end if;
  perform private.chip_lab_my_project(s.design_id);
  if p_linked then
    if (select count(*) from public.chip_lab_spec_links where spec_id = s.id) >= 200 then
      raise exception 'A specification can have at most 200 links' using errcode = 'check_violation';
    end if;
    insert into public.chip_lab_spec_links (spec_id, user_id, design_id, kind, target) values (s.id, s.user_id, s.design_id, p_kind, p_target)
    on conflict (spec_id, kind, target) do nothing;
  else
    delete from public.chip_lab_spec_links where spec_id = s.id and kind = p_kind and target = p_target;
  end if;
end $$;

-- Deletes a specification with all its versions and links. Returns the stored files the browser should remove.
-- Verification reports that cite it keep their own copy of what they cited.
create or replace function public.chip_lab_delete_spec(p_spec uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.chip_lab_specs; files jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into s from public.chip_lab_specs where id = p_spec and user_id = auth.uid();
  if not found then raise exception 'No such specification' using errcode = '42501'; end if;
  perform private.chip_lab_my_project(s.design_id);
  select coalesce(jsonb_agg(file_path) filter (where file_path is not null), '[]'::jsonb) into files from public.chip_lab_spec_versions where spec_id = s.id;
  delete from public.chip_lab_specs where id = s.id;
  return jsonb_build_object('documents', files);
end $$;

-- ------------------------------------------------------------------ 9. artifact functions
-- Records a file already uploaded to chip-lab-documents: {path, kind, storage_path, mime, sha256, note, source_run_id}.
create or replace function public.chip_lab_register_artifact(p_design uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare d public.chip_lab_designs; obj jsonb; aid uuid; run uuid;
begin
  d := private.chip_lab_my_project(p_design);
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'That file record isn''t valid' using errcode = 'check_violation'; end if;
  if (select count(*) from public.chip_lab_artifacts where design_id = d.id) >= 200 then
    raise exception 'A project can keep at most 200 documents and generated files' using errcode = 'check_violation';
  end if;
  if (select coalesce(sum(bytes), 0) from public.chip_lab_artifacts where design_id = d.id) > 200 * 1048576 then
    raise exception 'This project already stores 200 MB of files. Delete some first.' using errcode = 'check_violation';
  end if;
  obj := private.chip_lab_stored_object(d.id, p ->> 'storage_path',
           array['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json',
                 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png', 'image/jpeg', 'application/zip', 'application/gzip']);
  run := nullif(p ->> 'source_run_id', '')::uuid;
  if run is not null and not exists (select 1 from public.chip_lab_runs where id = run and design_id = d.id) then
    raise exception 'That run isn''t part of this project' using errcode = 'check_violation';
  end if;
  insert into public.chip_lab_artifacts (user_id, design_id, path, kind, mime, bytes, sha256, storage_path, note, source_run_id)
  values (d.user_id, d.id, p ->> 'path', coalesce(p ->> 'kind', 'document'), coalesce(obj ->> 'mime', p ->> 'mime'),
          coalesce((obj ->> 'size')::integer, (p ->> 'bytes')::integer, 0), nullif(p ->> 'sha256', ''), p ->> 'storage_path',
          left(coalesce(p ->> 'note', ''), 300), run)
  returning id into aid;
  return aid;
end $$;

create or replace function public.chip_lab_rename_artifact(p_artifact uuid, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.chip_lab_artifacts;
begin
  if auth.uid() is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into a from public.chip_lab_artifacts where id = p_artifact and user_id = auth.uid();
  if not found then raise exception 'No such file' using errcode = '42501'; end if;
  perform private.chip_lab_my_project(a.design_id);
  update public.chip_lab_artifacts set path = p_path, updated_at = now() where id = a.id;
end $$;

-- ------------------------------------------------------------------ 10. runs kept as evidence
create or replace function public.chip_lab_keep_run(p_run uuid, p_keep boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.chip_lab_runs;
begin
  if auth.uid() is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  select * into r from public.chip_lab_runs where id = p_run and user_id = auth.uid();
  if not found then raise exception 'No such run' using errcode = '42501'; end if;
  if p_keep and not r.kept and (select count(*) from public.chip_lab_runs where design_id = r.design_id and kept) >= public.chip_lab_kept_run_limit() then
    raise exception 'A project can keep at most % runs as evidence. Stop keeping an older one first.', public.chip_lab_kept_run_limit() using errcode = 'check_violation';
  end if;
  update public.chip_lab_runs set kept = p_keep where id = r.id;
end $$;

-- Same as migration 21, except that runs kept as evidence are never removed (nor their waveforms cleared).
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
revoke all on function private.chip_lab_record_run_impl(uuid, jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------------ 11. verification reports
-- p_review: [{spec_id, judgement, note}], judgement one of not-reviewed | evidence-missing | partly-covered |
-- reviewer-accepts. The snapshot is built here from the stored rows. The cited runs are kept as evidence.
create or replace function public.chip_lab_create_report(p_design uuid, p_title text, p_run_ids uuid[], p_spec_ids uuid[], p_review jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare d public.chip_lab_designs; snap jsonb; rev jsonb; rid uuid; n_runs integer;
begin
  d := private.chip_lab_my_project(p_design);
  if coalesce(array_length(p_run_ids, 1), 0) = 0 then
    raise exception 'Choose at least one run as evidence' using errcode = 'check_violation';
  end if;
  if array_length(p_run_ids, 1) > public.chip_lab_kept_run_limit() or coalesce(array_length(p_spec_ids, 1), 0) > 100 then
    raise exception 'Too many runs or specifications for one report' using errcode = 'check_violation';
  end if;
  select count(*) into n_runs from public.chip_lab_runs where id = any (p_run_ids) and design_id = d.id;
  if n_runs <> (select count(distinct x) from unnest(p_run_ids) x) then
    raise exception 'Every run must belong to this project' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.chip_lab_specs where id = any (coalesce(p_spec_ids, '{}')) and design_id = d.id)
     <> (select count(distinct x) from unnest(coalesce(p_spec_ids, '{}')) x) then
    raise exception 'Every specification must belong to this project' using errcode = 'check_violation';
  end if;
  -- Only judgements about the cited specifications, with known values.
  select coalesce(jsonb_agg(jsonb_build_object('spec_id', e ->> 'spec_id', 'judgement', e ->> 'judgement', 'note', left(coalesce(e ->> 'note', ''), 1000))), '[]'::jsonb)
    into rev
    from jsonb_array_elements(coalesce(p_review, '[]'::jsonb)) e;
  if exists (select 1 from jsonb_array_elements(rev) e
              where not (e ->> 'judgement' in ('not-reviewed', 'evidence-missing', 'partly-covered', 'reviewer-accepts'))
                 or not ((e ->> 'spec_id') = any (select x::text from unnest(coalesce(p_spec_ids, '{}')) x))) then
    raise exception 'A review entry is not valid' using errcode = 'check_violation';
  end if;

  snap := jsonb_build_object(
    'format', 'semitree.chip-lab.verification-report', 'version', 1, 'made_at', now(),
    'project', jsonb_build_object('id', d.id, 'name', d.name, 'revision', d.revision, 'version_number', d.version_number, 'top_module', d.top_module),
    'repository', (select jsonb_build_object('repo', l.repo_full_name, 'branch', l.branch, 'synced_commit', l.base_commit)
                     from public.chip_lab_repo_links l where l.design_id = d.id),
    'specifications', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'title', s.title, 'status', s.status, 'version', s.current_version,
               'body_sha256', v.body_sha256, 'file_name', v.file_name, 'file_sha256', v.file_sha256,
               'links', coalesce((select jsonb_agg(jsonb_build_object('kind', k.kind, 'target', k.target) order by k.kind, k.target)
                                    from public.chip_lab_spec_links k where k.spec_id = s.id), '[]'::jsonb))
             order by s.folder, s.title)
        from public.chip_lab_specs s
        left join public.chip_lab_spec_versions v on v.spec_id = s.id and v.version_number = s.current_version
       where s.id = any (coalesce(p_spec_ids, '{}'))), '[]'::jsonb),
    'runs', (
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'kind', r.kind, 'status', r.status, 'verdict', r.verdict, 'testbench', r.testbench, 'top_module', r.top_module,
               'engine', r.engine, 'engine_version', r.engine_version, 'design_revision', r.design_revision,
               'design_version', (select max(x.version_number) from public.chip_lab_design_versions x where x.design_id = d.id and x.design_revision = r.design_revision),
               'files_sha256', r.files_sha256, 'git_repo', r.git_repo, 'git_branch', r.git_branch, 'git_commit', r.git_commit, 'git_dirty', r.git_dirty,
               'errors', r.errors, 'warnings', r.warnings, 'created_at', r.created_at, 'has_waveform', r.wave_path is not null,
               -- The testbench's own PASS:/FAIL: check counts, when the run recorded them.
               'checks', case when jsonb_typeof(r.summary -> 'verdict' -> 'passed') = 'number'
                              then jsonb_build_object('passed', r.summary -> 'verdict' -> 'passed', 'failed', r.summary -> 'verdict' -> 'failed') end,
               'assertions', (select jsonb_build_object(
                                'sites', count(*), 'passed', count(*) filter (where a.status = 'passed'), 'failed', count(*) filter (where a.status = 'failed'),
                                'not_executed', count(*) filter (where a.status = 'not-executed'),
                                'other', count(*) filter (where a.status not in ('passed', 'failed', 'not-executed')))
                                from public.chip_lab_run_assertions a where a.run_id = r.id),
               'coverage', coalesce((select jsonb_agg(jsonb_build_object('category', c.category, 'metric', c.metric, 'covered', c.covered, 'total', c.total, 'source', c.source) order by c.category, c.metric)
                                       from public.chip_lab_run_coverage c where c.run_id = r.id), '[]'::jsonb))
             order by r.created_at)
        from public.chip_lab_runs r where r.id = any (p_run_ids)),
    'statement', 'This report lists recorded evidence. Passing simulations and assertions show only that the checks which were run passed for the stimulus that was applied; they do not show that a specification is fully verified.'
  );

  update public.chip_lab_runs set kept = true where id = any (p_run_ids) and design_id = d.id;
  if (select count(*) from public.chip_lab_runs where design_id = d.id and kept) > public.chip_lab_kept_run_limit() then
    raise exception 'A project can keep at most % runs as evidence. Stop keeping an older one first.', public.chip_lab_kept_run_limit() using errcode = 'check_violation';
  end if;

  insert into public.chip_lab_verification_reports (user_id, design_id, project_name, title, snapshot, review)
  values (d.user_id, d.id, d.name, btrim(coalesce(p_title, '')), snap, rev)
  returning id into rid;
  return rid;
end $$;

-- ------------------------------------------------------------------ 12. recent activity
-- What happened in a project, newest first, from the rows that already exist (Row Level Security applies).
create or replace function public.chip_lab_project_activity(p_design uuid, p_limit integer default 50) returns table (happened_at timestamptz, kind text, title text, detail text, ref text)
language sql stable security invoker set search_path = '' as $$
  select * from (
    select v.created_at, 'version', 'Saved version ' || v.version_number, coalesce(v.label, v.reason), v.id::text
      from public.chip_lab_design_versions v where v.design_id = p_design
    union all
    select r.created_at, r.kind, case r.kind when 'compile' then 'Compiled' else 'Simulated' end || coalesce(' ' || r.testbench, ''),
           r.status || coalesce(' · ' || r.verdict, ''), r.id::text
      from public.chip_lab_runs r where r.design_id = p_design
    union all
    select sv.created_at, 'spec', s.title || ' v' || sv.version_number, case sv.source when 'upload' then 'Uploaded ' || coalesce(sv.file_name, '') else 'Edited' end, s.id::text
      from public.chip_lab_spec_versions sv join public.chip_lab_specs s on s.id = sv.spec_id where sv.design_id = p_design
    union all
    select a.created_at, 'file', 'Added ' || a.path, a.kind, a.id::text
      from public.chip_lab_artifacts a where a.design_id = p_design
    union all
    select vr.created_at, 'report', 'Verification report: ' || vr.title, null, vr.id::text
      from public.chip_lab_verification_reports vr where vr.design_id = p_design
    union all
    select g.created_at, 'git', 'Git: ' || g.action, coalesce(g.repo_full_name, '') || coalesce(' ' || left(g.commit_sha, 7), ''), g.id::text
      from public.chip_lab_git_audit g where g.design_id = p_design and g.ok
  ) x order by 1 desc limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- Assertion totals per run of a project, for the Results and Traceability views (Row Level Security applies).
create or replace function public.chip_lab_run_assertion_counts(p_design uuid) returns table (run_id uuid, sites integer, passed integer, failed integer, not_executed integer, other integer)
language sql stable security invoker set search_path = '' as $$
  select a.run_id, count(*)::integer, (count(*) filter (where a.status = 'passed'))::integer, (count(*) filter (where a.status = 'failed'))::integer,
         (count(*) filter (where a.status = 'not-executed'))::integer, (count(*) filter (where a.status not in ('passed', 'failed', 'not-executed')))::integer
    from public.chip_lab_run_assertions a where a.design_id = p_design group by a.run_id
$$;

-- ------------------------------------------------------------------ 13. trash and delete forever
create or replace function public.chip_lab_trash_design(p_design uuid, p_trash boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  update public.chip_lab_designs
     set deleted_at = case when p_trash then coalesce(deleted_at, now()) end,
         client_updated_at = greatest(now(), client_updated_at + interval '1 millisecond')
   where id = p_design and user_id = auth.uid();
  if not found then raise exception 'No such project' using errcode = '42501'; end if;
end $$;

-- Deletes a project in the trash for good. p_confirm must be the project's name. Its files, versions, runs, specs and
-- links go; its verification reports stay (detached, with their snapshot) unless p_keep_reports is false. The linked
-- GitHub repository is never touched (only the link row goes). Returns the stored files the browser should remove.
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

do $$
declare f text;
begin
  foreach f in array array[
    'public.chip_lab_create_spec(uuid, text, text, text, jsonb)', 'public.chip_lab_add_spec_version(uuid, integer, jsonb)',
    'public.chip_lab_update_spec(uuid, text, text, text, text)', 'public.chip_lab_link_spec(uuid, text, text, boolean)',
    'public.chip_lab_delete_spec(uuid)', 'public.chip_lab_register_artifact(uuid, jsonb)', 'public.chip_lab_rename_artifact(uuid, text)',
    'public.chip_lab_keep_run(uuid, boolean)', 'public.chip_lab_create_report(uuid, text, uuid[], uuid[], jsonb)',
    'public.chip_lab_project_activity(uuid, integer)', 'public.chip_lab_run_assertion_counts(uuid)', 'public.chip_lab_trash_design(uuid, boolean)', 'public.chip_lab_purge_design(uuid, text, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- A shared link of a project in the trash stops working until the project is restored (same as migration 15
-- otherwise). Migration 16 moved the body to private.get_chip_lab_share_impl behind a rate-limited wrapper.
create or replace function private.get_chip_lab_share_impl(p_token text) returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select s.content || jsonb_build_object(
           'shared_at', s.created_at,
           'expires_at', s.expires_at,
           'author_label', s.author_label,
           'includes', jsonb_build_object('testbench', s.include_testbench, 'description', s.include_description, 'simulation', s.include_simulation))
    from public.chip_lab_shares s
    join public.chip_lab_designs d on d.id = s.design_id and d.deleted_at is null
   where p_token ~ '^[A-Za-z0-9_-]{43}$'
     and s.token_hash = extensions.digest(p_token, 'sha256')
     and s.revoked_at is null
     and (s.expires_at is null or s.expires_at > now())
$$;
revoke all on function private.get_chip_lab_share_impl(text) from public, anon, authenticated;

-- ------------------------------------------------------------------ 14. personal data export
-- Same as migration 21, with the project workspace tables added.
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
