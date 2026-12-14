-- Migration 15 (Chip Lab Phase 7, 2026-12-13): design storage, version history, autosave with conflict checks,
-- and unlisted read-only share links.
--
-- Reuses migration 14's chip_lab_designs (one row per design, owner-only by RLS) and adds:
--  * description, template_id, version_number and an optional simulation_summary on each design;
--  * chip_lab_design_versions: up to 30 saved versions per design, written only by the functions below;
--  * chip_lab_shares: unlisted, read-only share links. The link holds a 256-bit random token; the database keeps
--    only its SHA-256 hash, so the token can't be read back from the table (the owner copies the link once, when
--    it is made). A share is a frozen copy of exactly the parts the owner picked, so later edits, the owner's
--    account details and anything not picked are never visible through the link.
--
-- Security model (unchanged from migration 14: the site is static, so the database is the only place access is
-- enforced):
--  * Visitors (anon) have no rights on any Chip Lab table. The ONLY thing they can do is call
--    get_chip_lab_share(token), which returns the frozen shared copy for a live, unexpired token and nothing else.
--  * Every write that touches versions or shares goes through a security definer function that checks
--    auth.uid() owns the design. The same "not found" answer is given for "no such design" and "someone else's".
--  * Nothing here returns an email address, a user id or any profile field to anyone but the owner.

-- ------------------------------------------------------------------ design columns
alter table public.chip_lab_designs
  add column description text not null default '' check (char_length(description) <= 2000),
  add column template_id text check (template_id ~ '^[a-z0-9_-]{1,64}$'),
  -- The number of the latest entry in this design's version history (1 when created). Autosaves that don't make a
  -- history entry leave it unchanged.
  add column version_number integer not null default 1 check (version_number >= 1),
  -- The last simulation result the owner chose to keep with the design: verdict, check counts, when it ran and a
  -- hash of the sources it ran on. Small and optional; null when there is none or the code changed since.
  add column simulation_summary jsonb check (simulation_summary is null or (jsonb_typeof(simulation_summary) = 'object' and pg_column_size(simulation_summary) <= 8192));

alter table public.chip_lab_designs drop constraint chip_lab_designs_origin_check;
alter table public.chip_lab_designs add constraint chip_lab_designs_origin_check
  check (origin in ('chip-lab', 'browser-import', 'shared-copy'));

-- New designs always start at version 1, whatever the client sends.
create or replace function public.chip_lab_designs_start_version() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version_number := 1;
  return new;
end
$$;
revoke all on function public.chip_lab_designs_start_version() from public, anon, authenticated;
create trigger chip_lab_designs_version_start before insert on public.chip_lab_designs
  for each row execute function public.chip_lab_designs_start_version();

-- ------------------------------------------------------------------ version history
create table public.chip_lab_design_versions (
  id                 uuid primary key default gen_random_uuid(),
  design_id          uuid not null references public.chip_lab_designs (id) on delete cascade,
  user_id            uuid not null references auth.users (id) on delete cascade,
  version_number     integer not null check (version_number >= 1),
  -- Why this entry exists. before-restore / before-overwrite keep the copy that a restore or a "keep mine"
  -- conflict choice replaced, so neither can lose work.
  reason             text not null check (reason in ('created', 'save', 'autosave', 'restore', 'before-restore', 'before-overwrite', 'duplicate', 'shared-copy')),
  label              text check (char_length(label) <= 120),
  name               text not null,
  description        text not null default '',
  files              jsonb not null check (jsonb_typeof(files) = 'object' and pg_column_size(files) <= 262144),
  top_module         text,
  template_id        text,
  simulation_summary jsonb,
  design_revision    integer not null,
  created_at         timestamptz not null default now(),
  unique (design_id, version_number)
);
create index chip_lab_design_versions_design on public.chip_lab_design_versions (design_id, version_number desc);
create index chip_lab_design_versions_user on public.chip_lab_design_versions (user_id);

-- How many history entries each design keeps; older ones are removed as new ones arrive.
create or replace function public.chip_lab_version_limit() returns integer
language sql immutable
set search_path = ''
as $$ select 30 $$;

-- Internal: adds a history entry for the design as it is now. Not callable by API roles.
create or replace function public.chip_lab_add_version(d public.chip_lab_designs, p_number integer, p_reason text, p_label text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.chip_lab_design_versions
    (design_id, user_id, version_number, reason, label, name, description, files, top_module, template_id, simulation_summary, design_revision)
  values
    (d.id, d.user_id, p_number, p_reason, left(p_label, 120), d.name, d.description, d.files, d.top_module, d.template_id, d.simulation_summary, d.revision);
  delete from public.chip_lab_design_versions
   where design_id = d.id and version_number <= p_number - public.chip_lab_version_limit();
end
$$;
revoke all on function public.chip_lab_add_version(public.chip_lab_designs, integer, text, text) from public, anon, authenticated;

create or replace function public.chip_lab_next_version(p_design_id uuid) returns integer
language sql stable
security definer
set search_path = ''
as $$
  select coalesce(max(version_number), 0) + 1 from public.chip_lab_design_versions where design_id = p_design_id
$$;
revoke all on function public.chip_lab_next_version(uuid) from public, anon, authenticated;

-- Every new design (created, imported, duplicated, saved as) starts its history with version 1.
create or replace function public.chip_lab_designs_first_version() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.chip_lab_add_version(new, 1, 'created', null);
  return null;
end
$$;
revoke all on function public.chip_lab_designs_first_version() from public, anon, authenticated;
create trigger chip_lab_designs_first_version after insert on public.chip_lab_designs
  for each row execute function public.chip_lab_designs_first_version();

-- Existing designs (made before this migration) get their version 1 now.
insert into public.chip_lab_design_versions (design_id, user_id, version_number, reason, name, description, files, top_module, template_id, design_revision)
select d.id, d.user_id, 1, 'created', d.name, d.description, d.files, d.top_module, d.template_id, d.revision
  from public.chip_lab_designs d
 where not exists (select 1 from public.chip_lab_design_versions v where v.design_id = d.id);

-- Internal: are these files a well-formed { "<path>": "<text>" } map the editor can use?
create or replace function public.chip_lab_files_ok(p_files jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select jsonb_typeof(p_files) = 'object'
     and (select count(*) from jsonb_object_keys(p_files)) between 1 and 16
     and not exists (
       select 1 from jsonb_each(p_files) e
        where jsonb_typeof(e.value) <> 'string' or e.key !~ '^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,127}$' or e.key ~ '\.\.'
     )
$$;

-- Internal: is this a simulation summary of the expected shape?
create or replace function public.chip_lab_summary_ok(p jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select p is null or (
    jsonb_typeof(p) = 'object'
    and pg_column_size(p) <= 8192
    and p->>'verdict' in ('PASS', 'FAIL', 'INCOMPLETE')
    and jsonb_typeof(p->'passed') = 'number' and jsonb_typeof(p->'failed') = 'number'
  )
$$;

-- ------------------------------------------------------------------ save (manual and autosave), with conflict checks
-- Saves the owner's edit if p_expected_revision still matches the stored design. Returns JSON:
--   { "status": "saved", "revision", "updated_at", "version_number", "version_created" }
--   { "status": "conflict", "revision", "updated_at", "version_number" }   -- saved elsewhere since; nothing written
--   { "status": "not_found" }                                              -- no such design, or not the caller's
-- p_mode:
--   'save'      a manual Save: always adds a history entry.
--   'autosave'  adds a history entry only if the last one is more than 10 minutes old.
--   'overwrite' "keep my version" after a conflict: skips the revision check, but first keeps the stored copy as a
--               'before-overwrite' history entry, then saves and adds a history entry.
create or replace function public.chip_lab_save_design(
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
    raise exception 'These files can''t be saved (1 to 16 text files with simple names).' using errcode = 'check_violation';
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

-- Rename (and optionally re-describe) a design from the design list. No revision check: an editor open elsewhere
-- will see a conflict on its next save and can choose what to keep.
create or replace function public.chip_lab_rename_design(p_design_id uuid, p_name text, p_description text default null) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d public.chip_lab_designs;
begin
  if auth.uid() is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 120 then
    raise exception 'Give the design a name of 1 to 120 characters.' using errcode = 'check_violation';
  end if;
  update public.chip_lab_designs
     set name = btrim(p_name), description = coalesce(p_description, description), client_updated_at = greatest(now(), client_updated_at + interval '1 millisecond')
   where id = p_design_id and user_id = auth.uid()
  returning * into d;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'saved', 'revision', d.revision, 'updated_at', d.updated_at, 'name', d.name);
end
$$;

-- Restore an earlier version: its files, top module and simulation summary come back as a new history entry. The
-- name and description stay as they are now. If the current copy isn't already in the history, it is kept first
-- ('before-restore'), so a restore never loses work.
create or replace function public.chip_lab_restore_version(p_version_id uuid, p_expected_revision integer) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  v public.chip_lab_design_versions;
  d public.chip_lab_designs;
  latest public.chip_lab_design_versions;
  next_v integer;
begin
  if me is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  select * into v from public.chip_lab_design_versions where id = p_version_id and user_id = me;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into d from public.chip_lab_designs where id = v.design_id and user_id = me for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if d.revision is distinct from p_expected_revision then
    return jsonb_build_object('status', 'conflict', 'revision', d.revision, 'updated_at', d.updated_at, 'version_number', d.version_number);
  end if;

  select * into latest from public.chip_lab_design_versions where design_id = d.id order by version_number desc limit 1;
  if latest.id is null or latest.files is distinct from d.files or latest.top_module is distinct from d.top_module then
    perform public.chip_lab_add_version(d, public.chip_lab_next_version(d.id), 'before-restore', 'Kept before restoring version ' || v.version_number);
  end if;

  next_v := public.chip_lab_next_version(d.id);
  update public.chip_lab_designs set
    files = v.files,
    top_module = v.top_module,
    simulation_summary = v.simulation_summary,
    version_number = next_v,
    client_updated_at = greatest(now(), d.client_updated_at + interval '1 millisecond')
  where id = d.id
  returning * into d;
  perform public.chip_lab_add_version(d, next_v, 'restore', 'Restored version ' || v.version_number);

  return jsonb_build_object('status', 'saved', 'revision', d.revision, 'updated_at', d.updated_at, 'version_number', d.version_number, 'version_created', true);
end
$$;

-- Duplicate one of your designs (as it is saved now). Returns the new design's id, or null if the source isn't yours.
create or replace function public.chip_lab_duplicate_design(p_design_id uuid, p_name text default null) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  src public.chip_lab_designs;
  new_id uuid;
  new_name text;
begin
  if me is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  select * into src from public.chip_lab_designs where id = p_design_id and user_id = me;
  if not found then
    return null;
  end if;
  new_name := left(coalesce(nullif(btrim(p_name), ''), 'Copy of ' || src.name), 120);
  insert into public.chip_lab_designs (user_id, client_id, name, description, kind, language, files, top_module, template_id, simulation_summary, origin, client_updated_at)
  values (me, 'd-' || replace(gen_random_uuid()::text, '-', ''), new_name, src.description, src.kind, src.language, src.files, src.top_module, src.template_id, src.simulation_summary, 'chip-lab', now())
  returning id into new_id;
  update public.chip_lab_design_versions set reason = 'duplicate', label = left('Duplicated from "' || src.name || '"', 120)
   where design_id = new_id and version_number = 1;
  return new_id;
end
$$;

-- ------------------------------------------------------------------ share links
create table public.chip_lab_shares (
  id                    uuid primary key default gen_random_uuid(),
  design_id             uuid not null references public.chip_lab_designs (id) on delete cascade,
  user_id               uuid not null references auth.users (id) on delete cascade,
  -- SHA-256 of the token in the link. The token itself is never stored.
  token_hash            bytea not null unique check (octet_length(token_hash) = 32),
  -- The token's last 4 characters, so the owner can tell links apart.
  token_hint            text not null check (token_hint ~ '^[A-Za-z0-9_-]{4}$'),
  -- What the owner chose to show.
  include_testbench     boolean not null,
  include_description   boolean not null,
  include_simulation    boolean not null,
  author_label          text check (char_length(btrim(author_label)) between 1 and 60),
  -- The frozen copy shown through the link: only the parts chosen above.
  content               jsonb not null check (jsonb_typeof(content) = 'object' and pg_column_size(content) <= 600000),
  source_version_number integer not null,
  expires_at            timestamptz,
  revoked_at            timestamptz,
  created_at            timestamptz not null default now()
);
create index chip_lab_shares_design on public.chip_lab_shares (design_id, created_at desc);
create index chip_lab_shares_user on public.chip_lab_shares (user_id);

-- Internal: the same testbench naming rule as the editor (design-files.ts isTestbenchPath).
create or replace function public.chip_lab_is_testbench(p_path text) returns boolean
language sql immutable
set search_path = ''
as $$
  select regexp_replace(p_path, '^.*/', '') ~* '(^|[_.\-])tb([_.\-]|$)|testbench'
$$;

-- Make a share link for one of your designs, as it is saved now. Returns { id, token, expires_at }. The token is
-- shown once: only its hash is kept. p_expires_in_days: null for no expiry, otherwise 1 to 365.
create or replace function public.create_chip_lab_share(
  p_design_id uuid,
  p_include_testbench boolean default true,
  p_include_description boolean default false,
  p_include_simulation boolean default false,
  p_author_label text default null,
  p_expires_in_days integer default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  d public.chip_lab_designs;
  tok text;
  design_files jsonb;
  tb_files jsonb;
  body jsonb;
  r public.chip_lab_shares;
begin
  if me is null then
    raise exception 'Sign in to share a design.' using errcode = '42501';
  end if;
  select * into d from public.chip_lab_designs where id = p_design_id and user_id = me;
  if not found then
    raise exception 'Design not found' using errcode = '42501';
  end if;
  if d.kind <> 'hdl' then
    raise exception 'Only Verilog, SystemVerilog and VHDL designs can be shared.' using errcode = 'check_violation';
  end if;
  if p_expires_in_days is not null and p_expires_in_days not between 1 and 365 then
    raise exception 'Choose an expiry of 1 to 365 days, or none.' using errcode = 'check_violation';
  end if;
  if p_author_label is not null and char_length(btrim(p_author_label)) not between 1 and 60 then
    raise exception 'Use 1 to 60 characters for the name shown on the link, or leave it empty.' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.chip_lab_shares where design_id = d.id and revoked_at is null and (expires_at is null or expires_at > now())) >= 10 then
    raise exception 'This design already has 10 working links. Turn one off first.' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.chip_lab_shares where user_id = me) >= 200 then
    raise exception 'You have made 200 share links. Delete some old ones first.' using errcode = 'check_violation';
  end if;

  select coalesce(jsonb_object_agg(key, value) filter (where not public.chip_lab_is_testbench(key)), '{}'::jsonb),
         coalesce(jsonb_object_agg(key, value) filter (where public.chip_lab_is_testbench(key)), '{}'::jsonb)
    into design_files, tb_files
    from jsonb_each(d.files);

  body := jsonb_build_object(
    'format', 'semitree.chip-lab-share',
    'version', 1,
    'name', d.name,
    'language', d.language,
    'top_module', d.top_module,
    'template_id', d.template_id,
    'design_version', d.version_number,
    'files', design_files
  );
  if p_include_testbench then body := body || jsonb_build_object('testbench_files', tb_files); end if;
  if p_include_description and btrim(d.description) <> '' then body := body || jsonb_build_object('description', d.description); end if;
  if p_include_simulation and d.simulation_summary is not null then body := body || jsonb_build_object('simulation_summary', d.simulation_summary); end if;

  -- 32 random bytes = 256 bits, written as 43 URL-safe characters.
  tok := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  insert into public.chip_lab_shares (design_id, user_id, token_hash, token_hint, include_testbench, include_description, include_simulation, author_label, content, source_version_number, expires_at)
  values (d.id, me, extensions.digest(tok, 'sha256'), right(tok, 4), p_include_testbench, p_include_description, p_include_simulation, nullif(btrim(p_author_label), ''), body, d.version_number,
          case when p_expires_in_days is null then null else now() + make_interval(days => p_expires_in_days) end)
  returning * into r;
  return jsonb_build_object('id', r.id, 'token', tok, 'expires_at', r.expires_at, 'created_at', r.created_at);
end
$$;

-- Turn a link off. It stops working at once; the row is kept so the owner can see it was turned off.
create or replace function public.revoke_chip_lab_share(p_share_id uuid) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to use Chip Lab' using errcode = '42501';
  end if;
  update public.chip_lab_shares set revoked_at = coalesce(revoked_at, now()) where id = p_share_id and user_id = auth.uid();
  return found;
end
$$;

-- The one thing visitors can call: the frozen shared copy for a working token, or null. Null for a malformed,
-- unknown, turned-off or expired token alike, so a caller learns nothing about which. Never returns a user id,
-- email or profile field; the only name shown is the label the owner typed for this link, if any.
create or replace function public.get_chip_lab_share(p_token text) returns jsonb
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
   where p_token ~ '^[A-Za-z0-9_-]{43}$'
     and s.token_hash = extensions.digest(p_token, 'sha256')
     and s.revoked_at is null
     and (s.expires_at is null or s.expires_at > now())
$$;

-- A signed-in viewer can keep their own copy of a shared design. The copy is a new design in the viewer's account;
-- the owner's design and the share are not touched.
create or replace function public.chip_lab_copy_shared_design(p_token text, p_name text default null) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  c jsonb;
  new_id uuid;
begin
  if me is null then
    raise exception 'Sign in to keep a copy.' using errcode = '42501';
  end if;
  c := public.get_chip_lab_share(p_token);
  if c is null then
    return null;
  end if;
  insert into public.chip_lab_designs (user_id, client_id, name, description, kind, language, files, top_module, template_id, origin, client_updated_at)
  values (me, 'd-' || replace(gen_random_uuid()::text, '-', ''), left(coalesce(nullif(btrim(p_name), ''), 'Copy of ' || (c->>'name')), 120),
          coalesce(c->>'description', ''), 'hdl', c->>'language', (c->'files') || coalesce(c->'testbench_files', '{}'::jsonb), c->>'top_module',
          c->>'template_id', 'shared-copy', now())
  returning id into new_id;
  update public.chip_lab_design_versions set reason = 'shared-copy', label = 'Copied from a shared link'
   where design_id = new_id and version_number = 1;
  return new_id;
end
$$;

-- ------------------------------------------------------------------ access rules
alter table public.chip_lab_design_versions enable row level security;
alter table public.chip_lab_shares enable row level security;
revoke all on public.chip_lab_design_versions, public.chip_lab_shares from anon, authenticated, public;

-- Versions: the owner reads and may delete entries; only the functions above add or change them.
grant select, delete on public.chip_lab_design_versions to authenticated;
create policy "chip lab versions: owner" on public.chip_lab_design_versions for all to authenticated
  using (user_id = (select auth.uid()));

-- Shares: the owner lists and may delete their links; only create_chip_lab_share / revoke_chip_lab_share write them.
grant select, delete on public.chip_lab_shares to authenticated;
create policy "chip lab shares: owner" on public.chip_lab_shares for all to authenticated
  using (user_id = (select auth.uid()));

revoke all on function
  public.chip_lab_save_design(uuid, integer, text, text, text, jsonb, text, jsonb, boolean, text),
  public.chip_lab_rename_design(uuid, text, text),
  public.chip_lab_restore_version(uuid, integer),
  public.chip_lab_duplicate_design(uuid, text),
  public.create_chip_lab_share(uuid, boolean, boolean, boolean, text, integer),
  public.revoke_chip_lab_share(uuid),
  public.chip_lab_copy_shared_design(text, text),
  public.get_chip_lab_share(text),
  public.chip_lab_files_ok(jsonb),
  public.chip_lab_summary_ok(jsonb),
  public.chip_lab_is_testbench(text),
  public.chip_lab_version_limit()
from public, anon;
grant execute on function
  public.chip_lab_save_design(uuid, integer, text, text, text, jsonb, text, jsonb, boolean, text),
  public.chip_lab_rename_design(uuid, text, text),
  public.chip_lab_restore_version(uuid, integer),
  public.chip_lab_duplicate_design(uuid, text),
  public.create_chip_lab_share(uuid, boolean, boolean, boolean, text, integer),
  public.revoke_chip_lab_share(uuid),
  public.chip_lab_copy_shared_design(text, text),
  public.get_chip_lab_share(text),
  public.chip_lab_files_ok(jsonb),
  public.chip_lab_summary_ok(jsonb),
  public.chip_lab_is_testbench(text),
  public.chip_lab_version_limit()
to authenticated;
-- Visitors: only the shared-copy reader.
grant execute on function public.get_chip_lab_share(text) to anon;

-- ------------------------------------------------------------------ personal data export
-- Same as migration 14, with the two new tables added.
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
    'quiz_attempts', 'chip_lab_profiles', 'chip_lab_designs', 'chip_lab_design_versions', 'chip_lab_shares',
    'chip_lab_jobs', 'anonymous_imports'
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
