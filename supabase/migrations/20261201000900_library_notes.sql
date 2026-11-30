-- Migration 9 (Phase 8): personal chip library and exploration notes.
--  * Notes can belong to a whole chip (model) and its level, not only to a saved exploration,
--    so a learner can write notes in the 3D explorer before saving anything.
--  * A revision number on notes and saved explorations, bumped by the database on every update.
--    Clients update "where revision = the one I loaded", so an older or slower request can never
--    overwrite newer content: it matches no row and the client reports a conflict instead.
--  * Shares show only a description written for the share. The private description of a saved
--    exploration is never shown to anyone else.

alter table public.exploration_notes
  add column model_id text check (model_id ~ '^[a-z0-9-]{1,64}$'),
  add column level_id text check (level_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  add column revision integer not null default 1;

alter table public.exploration_notes drop constraint exploration_notes_check;
alter table public.exploration_notes add constraint exploration_notes_target check (
  exploration_id is not null or learning_module_id is not null or component_id is not null or model_id is not null
);
create index exploration_notes_model on public.exploration_notes (user_id, model_id, component_id) where model_id is not null;

alter table public.saved_explorations add column revision integer not null default 1;

-- The revision always comes from the database: a client can't set it, only match it.
create or replace function public.bump_revision() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := old.revision + 1;
  return new;
end
$$;
revoke all on function public.bump_revision() from public, anon, authenticated;

create trigger exploration_notes_revision before update on public.exploration_notes
  for each row execute function public.bump_revision();
create trigger saved_explorations_revision before update on public.saved_explorations
  for each row execute function public.bump_revision();

-- New rows start at revision 1 whatever the client sends.
create or replace function public.start_revision() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.revision := 1;
  return new;
end
$$;
revoke all on function public.start_revision() from public, anon, authenticated;

create trigger exploration_notes_revision_start before insert on public.exploration_notes
  for each row execute function public.start_revision();
create trigger saved_explorations_revision_start before insert on public.saved_explorations
  for each row execute function public.start_revision();

-- Shares: the share's own description only (never the owner's private one).
create or replace function public.get_shared_exploration(p_slug text)
returns table (
  share_slug text, visibility public.share_visibility, title text, description text, shared_at timestamptz,
  model_id text, model_version integer, exploration_level text, selected_component_id text,
  snapshot jsonb, thumbnail_url text, author_username text, author_name text
)
language sql stable
security definer
set search_path = ''
as $$
  select s.share_slug, s.visibility, coalesce(s.title, e.title), s.description, s.created_at,
         e.model_id, e.model_version, e.exploration_level, e.selected_component_id,
         e.snapshot, e.thumbnail_url,
         case when public.profile_visible_to_caller(p) then p.username::text end,
         case when public.profile_visible_to_caller(p) then nullif(concat_ws(' ', p.first_name, p.last_name), '') end
  from public.exploration_shares s
  join public.saved_explorations e on e.id = s.exploration_id
  join public.profiles p on p.id = s.user_id
  where s.share_slug = p_slug and s.revoked_at is null
$$;

create or replace function public.list_public_explorations(p_limit integer default 24, p_before timestamptz default null)
returns table (share_slug text, title text, description text, shared_at timestamptz, model_id text, thumbnail_url text, author_username text)
language sql stable
security definer
set search_path = ''
as $$
  select s.share_slug, coalesce(s.title, e.title), s.description, s.created_at, e.model_id, e.thumbnail_url,
         case when public.profile_visible_to_caller(p) then p.username::text end
  from public.exploration_shares s
  join public.saved_explorations e on e.id = s.exploration_id
  join public.profiles p on p.id = s.user_id
  where s.visibility = 'public' and s.revoked_at is null
    and (p_before is null or s.created_at < p_before)
  order by s.created_at desc
  limit least(greatest(coalesce(p_limit, 24), 1), 50)
$$;
