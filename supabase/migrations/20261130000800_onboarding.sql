-- Migration 8 (Phase 7): onboarding fields, public-field choices, avatars and account deletion.

-- User categories and experience levels from the Phase 7 onboarding. The earlier values stay
-- valid so no existing row breaks; the onboarding form offers only the new list.
alter type public.user_type add value if not exists 'working_professional';
alter type public.user_type add value if not exists 'entrepreneur';
alter type public.user_type add value if not exists 'enthusiast';
alter type public.experience_level add value if not exists 'expert';

alter table public.profiles
  add column if not exists field_of_study    text check (char_length(field_of_study) <= 160),
  add column if not exists startup_name      text check (char_length(startup_name) <= 160),
  add column if not exists business_interest text check (char_length(business_interest) <= 300),
  add column if not exists research_field    text check (char_length(research_field) <= 160),
  -- Company, institution and job title appear on a public profile only when the owner ticks them.
  add column if not exists show_company      boolean not null default false,
  add column if not exists show_institution  boolean not null default false,
  add column if not exists show_job_title    boolean not null default false;

-- A public profile: the same safe columns as before, but company, institution and job title
-- only when the owner chose to show them. Never the email, course, graduation year or goals.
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
         p.user_type,
         case when p.show_institution then p.institution end,
         case when p.show_company then p.company end,
         case when p.show_job_title then p.job_title end,
         p.experience_level, p.areas_of_interest
  from public.profiles p
  where p.username = p_username::extensions.citext and public.profile_visible_to_caller(p)
$$;

-- Whether a username is free, for the onboarding form. RLS hides other profiles, so the
-- form cannot check this itself. Returns only true or false.
create or replace function public.username_available(p_username text) returns boolean
language sql stable
security definer
set search_path = ''
as $$
  select p_username ~ '^[a-z0-9_]{3,30}$'
     and not exists (select 1 from public.profiles p where p.username = p_username::extensions.citext and p.id <> auth.uid())
$$;

-- Delete the signed-in user's account. Every row they own goes with it (on delete cascade).
-- The site removes their storage files first, through the storage API.
create or replace function public.delete_my_account() returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  delete from auth.users where id = me;
end
$$;

revoke all on function public.username_available(text), public.delete_my_account() from public, anon;
grant execute on function public.username_available(text), public.delete_my_account() to authenticated;

-- Profile pictures: a public bucket so avatars load on public profiles and shared explorations.
-- File names are random, and each user writes only in their own folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('avatars', 'avatars', true, 1048576, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

create policy "avatars: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: owner replaces" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
