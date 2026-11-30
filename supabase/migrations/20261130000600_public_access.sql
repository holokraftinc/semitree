-- Migration 6: controlled public access. These functions are the only way to read another
-- user's data. They are security definer, run with an empty search_path, and return fixed,
-- safe column lists.

-- Author fields of a profile as others may see them: only when the owner chose to show the profile.
create or replace function public.profile_visible_to_caller(p public.profiles) returns boolean
language sql stable
set search_path = ''
as $$
  select p.id = auth.uid()
      or p.profile_visibility = 'public'
      or (p.profile_visibility = 'members' and auth.uid() is not null)
$$;

-- A profile by username, with safe columns, if the owner made it visible to the caller.
create or replace function public.get_public_profile(p_username text)
returns table (
  username text, first_name text, last_name text, avatar_url text, bio text,
  user_type public.user_type, institution text, company text, job_title text,
  experience_level public.experience_level, areas_of_interest jsonb
)
language sql stable
security definer
set search_path = ''
as $$
  select p.username::text, p.first_name, p.last_name, p.avatar_url, p.bio,
         p.user_type, p.institution, p.company, p.job_title, p.experience_level, p.areas_of_interest
  from public.profiles p
  where p.username = p_username::extensions.citext and public.profile_visible_to_caller(p)
$$;

-- A shared exploration by its link. Revoked shares and deleted explorations return nothing.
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
  select s.share_slug, s.visibility, coalesce(s.title, e.title), coalesce(s.description, e.description), s.created_at,
         e.model_id, e.model_version, e.exploration_level, e.selected_component_id,
         e.snapshot, e.thumbnail_url,
         case when public.profile_visible_to_caller(p) then p.username::text end,
         case when public.profile_visible_to_caller(p) then nullif(concat_ws(' ', p.first_name, p.last_name), '') end
  from public.exploration_shares s
  join public.saved_explorations e on e.id = s.exploration_id
  join public.profiles p on p.id = s.user_id
  where s.share_slug = p_slug and s.revoked_at is null
$$;

-- Public gallery: newest public shares first, at most 50 per page.
create or replace function public.list_public_explorations(p_limit integer default 24, p_before timestamptz default null)
returns table (share_slug text, title text, description text, shared_at timestamptz, model_id text, thumbnail_url text, author_username text)
language sql stable
security definer
set search_path = ''
as $$
  select s.share_slug, coalesce(s.title, e.title), coalesce(s.description, e.description), s.created_at, e.model_id, e.thumbnail_url,
         case when public.profile_visible_to_caller(p) then p.username::text end
  from public.exploration_shares s
  join public.saved_explorations e on e.id = s.exploration_id
  join public.profiles p on p.id = s.user_id
  where s.visibility = 'public' and s.revoked_at is null and (p_before is null or s.created_at < p_before)
  order by s.created_at desc
  limit least(greatest(coalesce(p_limit, 24), 1), 50)
$$;

-- Share one of your explorations: creates a share with an unguessable link.
create or replace function public.create_exploration_share(
  p_exploration_id uuid, p_visibility public.share_visibility default 'unlisted', p_title text default null, p_description text default null
) returns public.exploration_shares
language plpgsql
security invoker
set search_path = ''
as $$
declare
  r public.exploration_shares;
begin
  if auth.uid() is null then
    raise exception 'Sign in to share an exploration.' using errcode = '42501';
  end if;
  -- RLS on exploration_shares checks that the exploration is the caller's.
  insert into public.exploration_shares (exploration_id, share_slug, visibility, title, description)
  values (p_exploration_id, translate(encode(extensions.gen_random_bytes(12), 'base64'), '+/', '-_'), p_visibility, p_title, p_description)
  returning * into r;
  return r;
end
$$;

-- Stop a share: the link stops working; the row is kept so the owner can see it was revoked.
create or replace function public.revoke_exploration_share(p_share_id uuid) returns void
language sql
security invoker
set search_path = ''
as $$
  update public.exploration_shares set revoked_at = coalesce(revoked_at, now()) where id = p_share_id
$$;

-- Used by the storage policy: is this thumbnail attached to a live share?
create or replace function public.is_shared_thumbnail(p_path text) returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.saved_explorations e
    join public.exploration_shares s on s.exploration_id = e.id
    where e.thumbnail_url = p_path and s.revoked_at is null)
$$;

revoke all on function public.get_public_profile(text), public.get_shared_exploration(text),
  public.list_public_explorations(integer, timestamptz), public.is_shared_thumbnail(text),
  public.profile_visible_to_caller(public.profiles) from public;
grant execute on function public.get_public_profile(text), public.get_shared_exploration(text),
  public.list_public_explorations(integer, timestamptz), public.is_shared_thumbnail(text),
  public.profile_visible_to_caller(public.profiles) to anon, authenticated;

revoke all on function public.create_exploration_share(uuid, public.share_visibility, text, text),
  public.revoke_exploration_share(uuid), public.record_progress(text, text, smallint) from public, anon;
grant execute on function public.create_exploration_share(uuid, public.share_visibility, text, text),
  public.revoke_exploration_share(uuid), public.record_progress(text, text, smallint) to authenticated;

-- Internal trigger functions are not callable through the API.
revoke all on function public.handle_new_user(), public.exploration_shares_owner() from public, anon, authenticated;
