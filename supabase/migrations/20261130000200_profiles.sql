-- Migration 2: profiles and user_preferences, created for every new auth user.

create table public.profiles (
  id                   uuid primary key references auth.users (id) on delete cascade,
  first_name           text check (char_length(first_name) <= 80),
  last_name            text check (char_length(last_name) <= 80),
  username             extensions.citext unique check (username ~ '^[a-z0-9_]{3,30}$'),
  avatar_url           text check (char_length(avatar_url) <= 500),
  bio                  text check (char_length(bio) <= 1000),
  user_type            public.user_type,
  institution          text check (char_length(institution) <= 160),
  course               text check (char_length(course) <= 160),
  graduation_year      smallint check (graduation_year between 1950 and 2100),
  company              text check (char_length(company) <= 160),
  job_title            text check (char_length(job_title) <= 160),
  industry             text check (char_length(industry) <= 160),
  years_of_experience  smallint check (years_of_experience between 0 and 70),
  experience_level     public.experience_level,
  areas_of_interest    jsonb not null default '[]'::jsonb check (jsonb_typeof(areas_of_interest) = 'array' and pg_column_size(areas_of_interest) <= 4096),
  learning_goals       jsonb not null default '[]'::jsonb check (jsonb_typeof(learning_goals) = 'array' and pg_column_size(learning_goals) <= 4096),
  profile_visibility   public.profile_visibility not null default 'private',
  onboarding_completed boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
comment on table public.profiles is 'One row per auth user. Private by default; others see only the safe columns returned by get_public_profile().';

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

create table public.user_preferences (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid not null unique references auth.users (id) on delete cascade default auth.uid(),
  preferred_theme          public.theme_preference not null default 'system',
  preferred_learning_mode  public.learning_mode not null default 'all',
  notification_preferences jsonb not null default '{}'::jsonb check (jsonb_typeof(notification_preferences) = 'object' and pg_column_size(notification_preferences) <= 4096),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create trigger user_preferences_touch before update on public.user_preferences
  for each row execute function public.touch_updated_at();

-- New auth user: create the profile (name and avatar from the sign-in provider, if any) and default preferences.
create or replace function public.handle_new_user() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, first_name, last_name, avatar_url)
  values (
    new.id,
    left(coalesce(meta ->> 'given_name', meta ->> 'first_name', split_part(coalesce(meta ->> 'full_name', meta ->> 'name', ''), ' ', 1)), 80),
    left(coalesce(meta ->> 'family_name', meta ->> 'last_name'), 80),
    left(meta ->> 'avatar_url', 500)
  );
  insert into public.user_preferences (user_id) values (new.id);
  return new;
end
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
