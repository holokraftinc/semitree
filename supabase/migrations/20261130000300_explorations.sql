-- Migration 3: saved explorations and their shares.
-- A saved exploration stores a reference to a standard model (model_id + model_version)
-- and the engine's versioned state export; models are never copied per user.

create table public.saved_explorations (
  id                     uuid primary key default gen_random_uuid(),
  user_id                uuid not null references auth.users (id) on delete cascade default auth.uid(),
  title                  text not null check (char_length(title) between 1 and 120),
  description            text check (char_length(description) <= 2000),
  model_id               text not null check (model_id ~ '^[a-z0-9-]{1,64}$'),
  model_version          integer not null check (model_version >= 1),
  exploration_level      text check (exploration_level ~ '^[A-Za-z0-9_-]{1,64}$'),
  selected_component_id  text check (selected_component_id ~ '^[A-Za-z0-9_-]{1,64}$'),
  camera_state           jsonb not null default '{}'::jsonb check (jsonb_typeof(camera_state) = 'object'),
  layer_visibility       jsonb not null default '{}'::jsonb check (jsonb_typeof(layer_visibility) = 'object'),
  exploded_view_state    jsonb not null default '{}'::jsonb check (jsonb_typeof(exploded_view_state) = 'object'),
  visualization_settings jsonb not null default '{}'::jsonb check (jsonb_typeof(visualization_settings) = 'object'),
  -- The engine's export (src/three/state/explorationState.ts): format "semitree.exploration", integer version.
  snapshot               jsonb not null,
  -- Storage path in the exploration-thumbnails bucket: '<user_id>/<file>'.
  thumbnail_url          text check (thumbnail_url ~ '^[0-9a-f-]{36}/[A-Za-z0-9_.-]{1,100}$'),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint saved_explorations_snapshot_format check (
    jsonb_typeof(snapshot) = 'object'
    and snapshot ->> 'format' = 'semitree.exploration'
    and jsonb_typeof(snapshot -> 'version') = 'number'
    and snapshot -> 'model' ->> 'id' = model_id
    and pg_column_size(snapshot) <= 65536
  ),
  check (pg_column_size(camera_state) + pg_column_size(layer_visibility) + pg_column_size(exploded_view_state) + pg_column_size(visualization_settings) <= 32768)
);
create index saved_explorations_user_updated on public.saved_explorations (user_id, updated_at desc);
create index saved_explorations_user_model on public.saved_explorations (user_id, model_id);

create trigger saved_explorations_touch before update on public.saved_explorations
  for each row execute function public.touch_updated_at();

-- A thumbnail must sit in the owner's own folder.
alter table public.saved_explorations add constraint saved_explorations_thumbnail_owner
  check (thumbnail_url is null or split_part(thumbnail_url, '/', 1) = user_id::text);

create table public.exploration_shares (
  id              uuid primary key default gen_random_uuid(),
  exploration_id  uuid not null references public.saved_explorations (id) on delete cascade,
  -- The exploration's owner (always copied from the exploration by a trigger).
  user_id         uuid not null references auth.users (id) on delete cascade default auth.uid(),
  share_slug      text not null unique check (share_slug ~ '^[A-Za-z0-9_-]{10,32}$'),
  visibility      public.share_visibility not null default 'unlisted',
  title           text check (char_length(title) <= 120),
  description     text check (char_length(description) <= 2000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  revoked_at      timestamptz
);
create index exploration_shares_exploration on public.exploration_shares (exploration_id);
create index exploration_shares_user on public.exploration_shares (user_id, created_at desc);
create index exploration_shares_public on public.exploration_shares (created_at desc) where visibility = 'public' and revoked_at is null;

create trigger exploration_shares_touch before update on public.exploration_shares
  for each row execute function public.touch_updated_at();

-- A share always belongs to the exploration's owner, and cannot be moved to another exploration.
create or replace function public.exploration_shares_owner() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.exploration_id <> old.exploration_id then
    raise exception 'A share cannot be moved to another exploration.' using errcode = '42501';
  end if;
  select e.user_id into new.user_id from public.saved_explorations e where e.id = new.exploration_id;
  if new.user_id is null then
    raise exception 'Exploration not found.' using errcode = '23503';
  end if;
  return new;
end
$$;

create trigger exploration_shares_owner before insert or update on public.exploration_shares
  for each row execute function public.exploration_shares_owner();
