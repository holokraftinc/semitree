-- Chip Lab Phase 4 of the design and verification environment: GitHub repository integration.
--
-- Chip Lab talks to GitHub only through the chip-lab-git Edge Function, acting as a GitHub App. No GitHub token is
-- ever stored: the function mints a short-lived installation token for each request (from the App's private key,
-- an Edge Function secret) and drops it. The user's own GitHub authorization is used once, at connect time, to prove
-- which App installations that GitHub user can access, and is then discarded.
--
-- * chip_lab_github_accounts: the GitHub user linked to a Semitree user (id and login only).
-- * chip_lab_github_installations: App installations that user proved access to (no tokens).
-- * chip_lab_repo_links: one repository linked to a Chip Lab design: branch, the commit the design was last synced to,
--   that commit's blob ids for the mapped files (to tell local and remote changes apart), and the folder mapping.
--   Git history stays on GitHub.
-- * chip_lab_git_audit: one row per Git action (who, which design and repository, what, result). Also the counter for
--   the Git rate limits.
-- * chip_lab_runs gains the repository, branch and commit a run's code came from, and whether it had local changes.
--
-- Students can read their own rows (and remove their own links and accounts through functions); every other write is
-- made by the Edge Function with the service role.

do $$
begin
  if to_regclass('public.chip_lab_run_coverage') is null then
    raise exception 'Run 20261220002000_chip_lab_waveforms_coverage.sql (Chip Lab waveforms and coverage) before this file.';
  end if;
end $$;

create table public.chip_lab_github_accounts (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  github_user_id bigint not null,
  login          text not null check (login ~ '^[A-Za-z0-9-]{1,39}$'),
  linked_at      timestamptz not null default now()
);

create table public.chip_lab_github_installations (
  id                   bigint generated always as identity primary key,
  user_id              uuid not null references auth.users (id) on delete cascade,
  installation_id      bigint not null check (installation_id > 0),
  account_login        text not null check (char_length(account_login) between 1 and 39),
  account_type         text not null check (account_type in ('User', 'Organization')),
  repository_selection text not null check (repository_selection in ('all', 'selected')),
  -- The repositories of this installation that this GitHub user could access when they connected (GitHub's
  -- /user/installations/{id}/repositories). Chip Lab offers and links only these.
  repo_ids             bigint[] not null default '{}' check (cardinality(repo_ids) <= 5000),
  status               text not null default 'active' check (status in ('active', 'revoked', 'suspended')),
  updated_at           timestamptz not null default now(),
  unique (user_id, installation_id)
);
create index chip_lab_github_installations_inst on public.chip_lab_github_installations (installation_id);

create table public.chip_lab_repo_links (
  design_id       uuid primary key references public.chip_lab_designs (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  installation_id bigint not null check (installation_id > 0),
  repo_id         bigint not null check (repo_id > 0),
  repo_full_name  text not null check (repo_full_name ~ '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$'),
  private         boolean not null,
  default_branch  text not null check (char_length(default_branch) between 1 and 255),
  branch          text not null check (char_length(branch) between 1 and 255),
  base_commit     text check (base_commit is null or base_commit ~ '^[0-9a-f]{40}$'),
  -- Repository path -> blob id at base_commit, for the files mapped into the design.
  base_blobs      jsonb not null default '{}'::jsonb check (jsonb_typeof(base_blobs) = 'object' and pg_column_size(base_blobs) <= 200000),
  -- [{ "repo": "src/", "chip": "rtl/" }, ...]; "" means the repository root.
  mapping         jsonb not null default '[{"repo": "", "chip": ""}]'::jsonb check (jsonb_typeof(mapping) = 'array' and jsonb_array_length(mapping) between 1 and 20),
  status          text not null default 'active' check (status in ('active', 'revoked')),
  synced_at       timestamptz,
  created_at      timestamptz not null default now()
);
create index chip_lab_repo_links_user on public.chip_lab_repo_links (user_id);
create index chip_lab_repo_links_inst on public.chip_lab_repo_links (installation_id, repo_id);

create table public.chip_lab_git_audit (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references auth.users (id) on delete cascade,
  design_id      uuid references public.chip_lab_designs (id) on delete set null,
  action         text not null check (action ~ '^[a-z-]{2,32}$'),
  repo_full_name text check (repo_full_name is null or char_length(repo_full_name) <= 140),
  ref            text check (ref is null or char_length(ref) <= 255),
  commit_sha     text check (commit_sha is null or commit_sha ~ '^[0-9a-f]{40}$'),
  ok             boolean not null,
  detail         text check (detail is null or char_length(detail) <= 300),
  created_at     timestamptz not null default now()
);
create index chip_lab_git_audit_user on public.chip_lab_git_audit (user_id, created_at desc);

alter table public.chip_lab_runs
  add column git_repo   text check (git_repo is null or char_length(git_repo) <= 140),
  add column git_branch text check (git_branch is null or char_length(git_branch) <= 255),
  add column git_commit text check (git_commit is null or git_commit ~ '^[0-9a-f]{40}$'),
  add column git_dirty  boolean;

-- Owners read their own rows. Nobody but the service role (the Edge Function) writes them.
do $$
declare t text;
begin
  foreach t in array array['chip_lab_github_accounts', 'chip_lab_github_installations', 'chip_lab_repo_links', 'chip_lab_git_audit'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated, public', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('create policy "%s: owner reads" on public.%I for select to authenticated using (user_id = (select auth.uid()))', t, t);
  end loop;
end $$;
grant usage on sequence public.chip_lab_github_installations_id_seq, public.chip_lab_git_audit_id_seq to service_role;

-- A student may unlink a repository from their own design, or forget their GitHub connection, without the Edge
-- Function (the repository on GitHub is never touched).
create or replace function public.chip_lab_unlink_repo(p_design_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  delete from public.chip_lab_repo_links where design_id = p_design_id and user_id = me;
  insert into public.chip_lab_git_audit (user_id, design_id, action, ok) values (me, p_design_id, 'unlink', true);
end $$;
create or replace function public.chip_lab_forget_github() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in to use Chip Lab' using errcode = '42501'; end if;
  delete from public.chip_lab_repo_links where user_id = me;
  delete from public.chip_lab_github_installations where user_id = me;
  delete from public.chip_lab_github_accounts where user_id = me;
  insert into public.chip_lab_git_audit (user_id, action, ok) values (me, 'disconnect-github', true);
end $$;
revoke all on function public.chip_lab_unlink_repo(uuid), public.chip_lab_forget_github() from public, anon;
grant execute on function public.chip_lab_unlink_repo(uuid), public.chip_lab_forget_github() to authenticated;

-- The Edge Function asks this before every Git action: whether the user is within the limits (300 actions an hour;
-- 60 of them changing something on GitHub or in the design). Every action is then written to chip_lab_git_audit.
create or replace function public.chip_lab_git_rate_ok(p_user uuid, p_action text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  n_all integer;
  n_write integer;
begin
  select count(*), count(*) filter (where action in ('import', 'pull-done', 'commit', 'create-branch', 'switch-branch', 'link'))
    into n_all, n_write
    from public.chip_lab_git_audit where user_id = p_user and created_at > now() - interval '1 hour';
  if n_all >= 300 then return false; end if;
  if p_action in ('import', 'pull-done', 'commit', 'create-branch', 'switch-branch', 'link') and n_write >= 60 then return false; end if;
  return true;
end $$;
revoke all on function public.chip_lab_git_rate_ok(uuid, text) from public, anon, authenticated;
grant execute on function public.chip_lab_git_rate_ok(uuid, text) to service_role;

-- ------------------------------------------------------------------ Edge Function bookkeeping (service role only)
-- Everything the chip-lab-git Edge Function stores goes through these functions, so the rules live in one place.

-- What the function needs to know for one request: the GitHub account, installations, the design's link, and
-- whether the design is the caller's.
create or replace function public.chip_lab_git_context(p_user uuid, p_design uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'account', (select jsonb_build_object('github_user_id', a.github_user_id, 'login', a.login) from public.chip_lab_github_accounts a where a.user_id = p_user),
    'installations', coalesce((select jsonb_agg(jsonb_build_object('installation_id', i.installation_id, 'account_login', i.account_login, 'account_type', i.account_type,
        'repository_selection', i.repository_selection, 'repo_ids', to_jsonb(i.repo_ids), 'status', i.status) order by i.installation_id)
      from public.chip_lab_github_installations i where i.user_id = p_user), '[]'::jsonb),
    'design', exists (select 1 from public.chip_lab_designs d where d.id = p_design and d.user_id = p_user),
    'link', (select to_jsonb(l) - 'user_id' from public.chip_lab_repo_links l where l.design_id = p_design and l.user_id = p_user))
$$;

-- After the GitHub sign-in at connect time: the GitHub user and the installations (with repository ids) they proved
-- access to. Installations missing from the list are revoked, and so are links that lost their repository.
create or replace function public.chip_lab_git_save_connection(p_user uuid, p_github_user_id bigint, p_login text, p_installations jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(p_installations) <> 'array' or jsonb_array_length(p_installations) > 50 then
    raise exception 'Too many installations' using errcode = 'check_violation';
  end if;
  insert into public.chip_lab_github_accounts (user_id, github_user_id, login) values (p_user, p_github_user_id, p_login)
    on conflict (user_id) do update set github_user_id = excluded.github_user_id, login = excluded.login, linked_at = now();
  insert into public.chip_lab_github_installations (user_id, installation_id, account_login, account_type, repository_selection, repo_ids, status, updated_at)
  select p_user, (i ->> 'installation_id')::bigint, i ->> 'account_login', i ->> 'account_type', i ->> 'repository_selection',
         coalesce((select array_agg(x::bigint) from jsonb_array_elements_text(i -> 'repo_ids') x), '{}'), 'active', now()
    from jsonb_array_elements(p_installations) i
  on conflict (user_id, installation_id) do update set account_login = excluded.account_login, account_type = excluded.account_type,
    repository_selection = excluded.repository_selection, repo_ids = excluded.repo_ids, status = 'active', updated_at = now();
  update public.chip_lab_github_installations set status = 'revoked', repo_ids = '{}', updated_at = now()
   where user_id = p_user and installation_id not in (select (i ->> 'installation_id')::bigint from jsonb_array_elements(p_installations) i);
  perform private.chip_lab_git_refresh_links(p_user);
  insert into public.chip_lab_git_audit (user_id, action, ok, detail) values (p_user, 'connect', true, jsonb_array_length(p_installations) || ' installation(s)');
end $$;

-- Links are active only while their installation is active and still includes their repository.
create or replace function private.chip_lab_git_refresh_links(p_user uuid) returns void
language sql security definer set search_path = '' as $$
  update public.chip_lab_repo_links l set status = case when exists (
      select 1 from public.chip_lab_github_installations i
       where i.user_id = l.user_id and i.installation_id = l.installation_id and i.status = 'active' and l.repo_id = any (i.repo_ids)) then 'active' else 'revoked' end
   where p_user is null or l.user_id = p_user
$$;
revoke all on function private.chip_lab_git_refresh_links(uuid) from public, anon, authenticated;

-- GitHub webhooks: an installation deleted, suspended or unsuspended; repositories removed from an installation; the
-- user revoked the App's authorization.
create or replace function public.chip_lab_git_set_installation(p_installation bigint, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.chip_lab_github_installations set status = p_status, updated_at = now(),
         repo_ids = case when p_status = 'revoked' then '{}' else repo_ids end
   where installation_id = p_installation;
  update public.chip_lab_repo_links set status = 'revoked' where installation_id = p_installation and p_status <> 'active';
  if p_status = 'active' then perform private.chip_lab_git_refresh_links(null); end if;
end $$;
create or replace function public.chip_lab_git_repos_removed(p_installation bigint, p_repo_ids bigint[]) returns void
language sql security definer set search_path = '' as $$
  update public.chip_lab_github_installations
     set repo_ids = array(select x from unnest(repo_ids) x where x <> all (p_repo_ids)), updated_at = now()
   where installation_id = p_installation;
  update public.chip_lab_repo_links set status = 'revoked' where installation_id = p_installation and repo_id = any (p_repo_ids);
$$;
create or replace function public.chip_lab_git_forget_github_user(p_github_user_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  for u in select user_id from public.chip_lab_github_accounts where github_user_id = p_github_user_id loop
    update public.chip_lab_repo_links set status = 'revoked' where user_id = u;
    delete from public.chip_lab_github_installations where user_id = u;
    delete from public.chip_lab_github_accounts where user_id = u;
    insert into public.chip_lab_git_audit (user_id, action, ok, detail) values (u, 'github-revoked', true, 'Authorization revoked on GitHub');
  end loop;
end $$;

-- Link a repository to a design, after the function checked it on GitHub. Checked again here: the design is the
-- caller's, and the installation is theirs, active and includes the repository.
create or replace function public.chip_lab_git_save_link(p_user uuid, p_design uuid, p_link jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.chip_lab_designs where id = p_design and user_id = p_user) then
    raise exception 'No such design' using errcode = '42501';
  end if;
  if not exists (select 1 from public.chip_lab_github_installations where user_id = p_user and installation_id = (p_link ->> 'installation_id')::bigint
                   and status = 'active' and (p_link ->> 'repo_id')::bigint = any (repo_ids)) then
    raise exception 'That repository isn''t available to you' using errcode = '42501';
  end if;
  insert into public.chip_lab_repo_links (design_id, user_id, installation_id, repo_id, repo_full_name, private, default_branch, branch, mapping)
  values (p_design, p_user, (p_link ->> 'installation_id')::bigint, (p_link ->> 'repo_id')::bigint, p_link ->> 'repo_full_name', (p_link ->> 'private')::boolean,
          p_link ->> 'default_branch', p_link ->> 'branch', coalesce(p_link -> 'mapping', '[{"repo": "", "chip": ""}]'::jsonb))
  on conflict (design_id) do update set installation_id = excluded.installation_id, repo_id = excluded.repo_id, repo_full_name = excluded.repo_full_name,
    private = excluded.private, default_branch = excluded.default_branch, branch = excluded.branch, mapping = excluded.mapping,
    base_commit = null, base_blobs = '{}', status = 'active', synced_at = null, created_at = now()
  where public.chip_lab_repo_links.user_id = p_user;
end $$;

-- Change a link: branch, folder mapping, or the commit the design is now in step with (and its blob ids).
create or replace function public.chip_lab_git_update_link(p_user uuid, p_design uuid, p_patch jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.chip_lab_repo_links set
    branch      = coalesce(p_patch ->> 'branch', branch),
    mapping     = coalesce(p_patch -> 'mapping', mapping),
    base_commit = case when p_patch ? 'base_commit' then p_patch ->> 'base_commit' else base_commit end,
    base_blobs  = coalesce(p_patch -> 'base_blobs', base_blobs),
    synced_at   = case when p_patch ? 'base_commit' then now() else synced_at end
   where design_id = p_design and user_id = p_user and status = 'active';
  if not found then raise exception 'That design has no active repository link' using errcode = '42501'; end if;
end $$;

create or replace function public.chip_lab_git_log(p_user uuid, p_design uuid, p_action text, p_repo text, p_ref text, p_commit text, p_ok boolean, p_detail text) returns void
language sql security definer set search_path = '' as $$
  insert into public.chip_lab_git_audit (user_id, design_id, action, repo_full_name, ref, commit_sha, ok, detail)
  select p_user, d.id, p_action, left(p_repo, 140), left(p_ref, 255), case when p_commit ~ '^[0-9a-f]{40}$' then p_commit end, p_ok, left(p_detail, 300)
    from (select (select id from public.chip_lab_designs where id = p_design and user_id = p_user) id) d
$$;

revoke all on function public.chip_lab_git_context(uuid, uuid), public.chip_lab_git_save_connection(uuid, bigint, text, jsonb),
  public.chip_lab_git_set_installation(bigint, text), public.chip_lab_git_repos_removed(bigint, bigint[]), public.chip_lab_git_forget_github_user(bigint),
  public.chip_lab_git_save_link(uuid, uuid, jsonb), public.chip_lab_git_update_link(uuid, uuid, jsonb),
  public.chip_lab_git_log(uuid, uuid, text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.chip_lab_git_context(uuid, uuid), public.chip_lab_git_save_connection(uuid, bigint, text, jsonb),
  public.chip_lab_git_set_installation(bigint, text), public.chip_lab_git_repos_removed(bigint, bigint[]), public.chip_lab_git_forget_github_user(bigint),
  public.chip_lab_git_save_link(uuid, uuid, jsonb), public.chip_lab_git_update_link(uuid, uuid, jsonb),
  public.chip_lab_git_log(uuid, uuid, text, text, text, text, boolean, text) to service_role;

-- The run record function, now with the source revision (Phase 4).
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

-- ------------------------------------------------------------------ personal data export
-- Same as migration 20, with the GitHub tables added (no tokens are stored, so none are exported).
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
    'chip_lab_design_versions', 'chip_lab_shares', 'chip_lab_jobs', 'anonymous_imports', 'chip_lab_runs', 'chip_lab_run_assertions', 'chip_lab_run_coverage', 'chip_lab_github_accounts', 'chip_lab_github_installations', 'chip_lab_repo_links', 'chip_lab_git_audit'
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
