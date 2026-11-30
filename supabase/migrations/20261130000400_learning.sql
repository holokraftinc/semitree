-- Migration 4: notes, bookmarks, learning progress and learning activity.

create table public.exploration_notes (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade default auth.uid(),
  exploration_id      uuid references public.saved_explorations (id) on delete cascade,
  -- A part of the 3D model, by its stable component id (e.g. "gate-dielectric").
  component_id        text check (component_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  -- A lesson or module key from the learning content (e.g. "learn:finfet").
  learning_module_id  text check (public.is_resource_key(learning_module_id)),
  title               text check (char_length(title) <= 120),
  content             text not null check (char_length(content) between 1 and 20000),
  is_pinned           boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (exploration_id is not null or learning_module_id is not null or component_id is not null)
);
create index exploration_notes_user_updated on public.exploration_notes (user_id, is_pinned desc, updated_at desc);
create index exploration_notes_exploration on public.exploration_notes (exploration_id, component_id);
create index exploration_notes_module on public.exploration_notes (user_id, learning_module_id) where learning_module_id is not null;

create trigger exploration_notes_touch before update on public.exploration_notes
  for each row execute function public.touch_updated_at();

create table public.bookmarks (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade default auth.uid(),
  resource_type  public.resource_type not null,
  resource_id    text not null check (public.is_resource_key(resource_id)),
  created_at     timestamptz not null default now(),
  unique (user_id, resource_type, resource_id)
);
create index bookmarks_user_created on public.bookmarks (user_id, created_at desc);

create table public.learning_progress (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references auth.users (id) on delete cascade default auth.uid(),
  module_id              text not null check (public.is_resource_key(module_id)),
  lesson_id              text not null check (public.is_resource_key(lesson_id)),
  status                 public.progress_status not null default 'in_progress',
  completion_percentage  smallint not null default 0 check (completion_percentage between 0 and 100),
  last_accessed_at       timestamptz not null default now(),
  completed_at           timestamptz,
  unique (user_id, module_id, lesson_id),
  check ((status = 'completed') = (completed_at is not null))
);
create index learning_progress_user_recent on public.learning_progress (user_id, last_accessed_at desc);

create table public.learning_activity (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade default auth.uid(),
  activity_type  text not null check (activity_type in (
    'lesson_opened', 'lesson_completed', 'lab_opened', 'lab_activity_completed',
    'quiz_attempt', 'exploration_saved', 'exploration_shared', 'note_created', 'bookmark_added'
  )),
  resource_type  public.resource_type not null,
  resource_id    text not null check (public.is_resource_key(resource_id)),
  metadata       jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object' and pg_column_size(metadata) <= 16384),
  created_at     timestamptz not null default now()
);
create index learning_activity_user_created on public.learning_activity (user_id, created_at desc);
create index learning_activity_user_type on public.learning_activity (user_id, activity_type, created_at desc);

-- Record progress with the same rule the site uses in the browser: the percentage never goes
-- down and a completion is never undone. Always for the signed-in user.
create or replace function public.record_progress(p_module_id text, p_lesson_id text, p_percentage smallint)
returns public.learning_progress
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  pct smallint := greatest(0, least(100, p_percentage));
  r public.learning_progress;
begin
  if uid is null then
    raise exception 'Sign in to save progress.' using errcode = '42501';
  end if;
  insert into public.learning_progress as lp (user_id, module_id, lesson_id, status, completion_percentage, completed_at)
  values (uid, p_module_id, p_lesson_id, case when pct = 100 then 'completed' else 'in_progress' end::public.progress_status, pct, case when pct = 100 then now() end)
  on conflict (user_id, module_id, lesson_id) do update set
    completion_percentage = greatest(lp.completion_percentage, excluded.completion_percentage),
    status = case when lp.status = 'completed' or excluded.status = 'completed' then 'completed' else 'in_progress' end::public.progress_status,
    completed_at = coalesce(lp.completed_at, excluded.completed_at),
    last_accessed_at = now()
  returning * into r;
  return r;
end
$$;
