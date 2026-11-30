-- Semitree Phase 6, migration 1: extensions, shared types and helpers.
-- Applied in order by the Supabase CLI (`supabase db push` / `supabase migration up`).

create extension if not exists citext with schema extensions;

-- Who a learner is (onboarding). Text values match the app's option lists.
create type public.user_type as enum ('student', 'educator', 'researcher', 'engineer', 'industry_professional', 'hobbyist', 'other');
create type public.experience_level as enum ('beginner', 'intermediate', 'advanced');
create type public.profile_visibility as enum ('private', 'members', 'public');
create type public.share_visibility as enum ('unlisted', 'public');
create type public.progress_status as enum ('not_started', 'in_progress', 'completed');
create type public.learning_mode as enum ('beginner', 'intermediate', 'advanced', 'all');
create type public.theme_preference as enum ('system', 'light', 'dark');
-- What a bookmark, note or activity points at. Content lives in the repo, so these are keys, not foreign keys.
create type public.resource_type as enum (
  'category', 'learning_path', 'module', 'lesson', 'quiz', 'glossary_term',
  'material', 'equipment', 'tool', 'lab', 'model', 'model_component', 'exploration', 'shared_exploration'
);

-- Keeps updated_at current on every update.
create or replace function public.touch_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end
$$;

-- A content or lab key: letters, digits and - _ : / . only, at most 200 characters.
create or replace function public.is_resource_key(k text) returns boolean
language sql immutable
set search_path = ''
as $$ select k ~ '^[A-Za-z0-9_:/.-]{1,200}$' $$;
