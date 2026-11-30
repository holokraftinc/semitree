-- Migration 5: row level security on every application table.
-- Rule: a row is the signed-in user's own (user_id = auth.uid()) or it is not visible.
-- user_id values sent by the client are never trusted: every write is checked against auth.uid(),
-- and user_id defaults to auth.uid() so the client does not need to send it.
-- Public access to shared explorations and to profiles goes only through the security definer
-- functions in the next migration, which return a fixed set of safe columns.

alter table public.profiles            enable row level security;
alter table public.user_preferences    enable row level security;
alter table public.saved_explorations  enable row level security;
alter table public.exploration_shares  enable row level security;
alter table public.exploration_notes   enable row level security;
alter table public.bookmarks           enable row level security;
alter table public.learning_progress   enable row level security;
alter table public.learning_activity   enable row level security;

-- Visitors who are not signed in get no direct table access at all.
revoke all on public.profiles, public.user_preferences, public.saved_explorations, public.exploration_shares,
  public.exploration_notes, public.bookmarks, public.learning_progress, public.learning_activity from anon;

-- profiles: read and update your own row. Rows are created by the sign-up trigger and removed with the account.
create policy "profiles: owner reads" on public.profiles for select to authenticated
  using (id = (select auth.uid()));
create policy "profiles: owner updates" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke insert, delete on public.profiles from authenticated;

-- user_preferences: owner only.
create policy "preferences: owner reads" on public.user_preferences for select to authenticated
  using (user_id = (select auth.uid()));
create policy "preferences: owner updates" on public.user_preferences for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "preferences: owner inserts" on public.user_preferences for insert to authenticated
  with check (user_id = (select auth.uid()));
revoke delete on public.user_preferences from authenticated;

-- Owner-only tables: full access to your own rows, nothing else.
create policy "explorations: owner" on public.saved_explorations for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notes: owner" on public.exploration_notes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "bookmarks: owner" on public.bookmarks for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "progress: owner" on public.learning_progress for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "shares: owner" on public.exploration_shares for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- A note can only be attached to an exploration you own.
create policy "notes: exploration must be yours" on public.exploration_notes as restrictive for all to authenticated
  using (true)
  with check (exploration_id is null or exists (
    select 1 from public.saved_explorations e where e.id = exploration_id and e.user_id = (select auth.uid())));

-- A share can only be created for an exploration you own (the trigger also copies its owner).
create policy "shares: exploration must be yours" on public.exploration_shares as restrictive for all to authenticated
  using (true)
  with check (exists (
    select 1 from public.saved_explorations e where e.id = exploration_id and e.user_id = (select auth.uid())));

-- learning_activity is an append-only log: read, add and delete your own; no edits.
create policy "activity: owner reads" on public.learning_activity for select to authenticated
  using (user_id = (select auth.uid()));
create policy "activity: owner adds" on public.learning_activity for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "activity: owner deletes" on public.learning_activity for delete to authenticated
  using (user_id = (select auth.uid()));
revoke update on public.learning_activity from authenticated;
