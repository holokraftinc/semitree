-- Migration 10 (Phase 7): project progress.
-- One row per learner copy of a project (the first run, or a duplicate). Owner-only, like notes.
--  * copy_id is "<project id>" or "<project id>~<n>" (a duplicate); project ids come from src/content/projects.
--  * Older writes never overwrite newer ones: a client sends the time it last changed its copy, and an update
--    carrying an older time is ignored (the row keeps what it had), so two devices cannot erase each other's work.
--  * The revision comes from the database (same triggers as notes), and each user is limited to 100 copies.
--  * Nothing here is public: no anonymous access, and shares of explorations are untouched.

create table public.project_progress (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade default auth.uid(),
  copy_id           text not null check (copy_id ~ '^[a-z0-9-]{1,64}(~[0-9]{1,3})?$'),
  project_id        text not null check (project_id ~ '^[a-z0-9-]{1,64}$'),
  name              text not null check (char_length(name) between 1 and 120),
  status            text not null default 'in_progress' check (status in ('in_progress', 'completed')),
  steps_done        smallint[] not null default '{}' check (cardinality(steps_done) <= 100),
  notes             text not null default '' check (char_length(notes) <= 5000),
  answers           jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) <= 32768),
  thumbnail         text check (thumbnail is null or (char_length(thumbnail) <= 60000 and thumbnail like 'data:image/%')),
  client_updated_at timestamptz not null default now(),
  submitted_at      timestamptz,
  revision          integer not null default 1,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (user_id, copy_id),
  check (status <> 'completed' or submitted_at is not null)
);
create index project_progress_user_updated on public.project_progress (user_id, updated_at desc);

create trigger project_progress_touch before update on public.project_progress
  for each row execute function public.touch_updated_at();
create trigger project_progress_revision before update on public.project_progress
  for each row execute function public.bump_revision();
create trigger project_progress_revision_start before insert on public.project_progress
  for each row execute function public.start_revision();

-- An update based on an older version of the copy than the one stored changes nothing.
create or replace function public.ignore_stale_project_update() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.client_updated_at < old.client_updated_at then
    return null;
  end if;
  return new;
end
$$;
revoke all on function public.ignore_stale_project_update() from public, anon, authenticated;
-- Runs before the revision and touch triggers (triggers fire in name order).
create trigger project_progress_a_stale before update on public.project_progress
  for each row execute function public.ignore_stale_project_update();

create or replace function public.limit_project_copies() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.project_progress where user_id = new.user_id) >= 100 then
    raise exception 'You can keep up to 100 project copies. Delete one first.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function public.limit_project_copies() from public, anon, authenticated;
create trigger project_progress_limit before insert on public.project_progress
  for each row execute function public.limit_project_copies();

alter table public.project_progress enable row level security;
revoke all on public.project_progress from anon;
create policy "project progress: owner" on public.project_progress for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
