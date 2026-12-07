-- Migration 14 (Access Control Phase 1, 2026-12-07): roles, resource visibility, admin writes.
--
-- The front end decides what to show with src/lib/access; this migration makes the database apply the
-- same rules, because the browser can be bypassed:
--   * public.user_roles: who is an administrator. No client can grant itself a role; the first admin is
--     added by hand in the SQL Editor (docs/ACCESS_CONTROL_POLICY.md), later ones by an admin.
--   * public.is_admin() and public.my_access_level(): security definer, so policies can ask without
--     recursion and the site can show admin tools.
--   * visibility on content tables: anon reads only public rows, signed-in users read public and
--     authenticated_only rows, admins read everything. Admins (and only admins) may write content.
--   * public.resource_access: admin-managed visibility overrides (public projects, quizzes, previews,
--     lab access). Everyone may read it; only admins write.
--   * storage: lab-assets (private, signed-in read) and lab-previews (public read); admins upload.
-- Student records (explorations, notes, bookmarks, progress, projects, attempts) were already
-- owner-only under RLS and are unchanged.

-- ------------------------------------------------------------------ roles
create type public.resource_visibility as enum ('public', 'authenticated_only', 'admin_only');

create table public.user_roles (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       text not null check (role in ('admin')),
  granted_by uuid references auth.users (id) on delete set null,
  granted_at timestamptz not null default now()
);
alter table public.user_roles enable row level security;
revoke all on public.user_roles from anon, authenticated;

create or replace function public.is_admin(uid uuid default auth.uid()) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select uid is not null and exists (select 1 from public.user_roles r where r.user_id = uid and r.role = 'admin');
$$;
revoke all on function public.is_admin(uuid) from public;
grant execute on function public.is_admin(uuid) to anon, authenticated;

-- 'anon', 'authenticated' or 'admin' for the caller. Used by the site to show admin tools; never trusted alone.
create or replace function public.my_access_level() returns text
language sql stable security definer
set search_path = ''
as $$
  select case when auth.uid() is null then 'anon' when public.is_admin(auth.uid()) then 'admin' else 'authenticated' end;
$$;
revoke all on function public.my_access_level() from public;
grant execute on function public.my_access_level() to anon, authenticated;

-- Admins see and manage roles. A user can read their own row. An admin cannot remove their own admin role,
-- so the last admin cannot lock everyone out by accident.
grant select, insert, delete on public.user_roles to authenticated;
create policy "roles: read own or admin" on public.user_roles for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());
create policy "roles: admin grants" on public.user_roles for insert to authenticated
  with check (public.is_admin() and granted_by = (select auth.uid()));
create policy "roles: admin revokes others" on public.user_roles for delete to authenticated
  using (public.is_admin() and user_id <> (select auth.uid()));

-- ------------------------------------------------------------------ content visibility
-- Lessons and learning paths stay public (course introductions are Category A). Projects and quizzes need
-- an account unless designated public; the seed sets the designated ones from src/lib/access/access-config.ts.
alter table public.learning_paths    add column visibility public.resource_visibility not null default 'public';
alter table public.lessons           add column visibility public.resource_visibility not null default 'public';
alter table public.project_templates add column visibility public.resource_visibility not null default 'authenticated_only';
alter table public.quizzes           add column visibility public.resource_visibility not null default 'authenticated_only';

-- Who may read a row with this visibility. Admins also see unpublished drafts (handled in the policies).
create or replace function public.can_read_visibility(v public.resource_visibility) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case v
    when 'public' then true
    when 'authenticated_only' then auth.uid() is not null
    else public.is_admin(auth.uid())
  end;
$$;
revoke all on function public.can_read_visibility(public.resource_visibility) from public;
grant execute on function public.can_read_visibility(public.resource_visibility) to anon, authenticated;

drop policy "templates: published are public" on public.project_templates;
drop policy "paths: published are public"     on public.learning_paths;
drop policy "lessons: published are public"   on public.lessons;
drop policy "quizzes: published are public"   on public.quizzes;

create policy "templates: read by visibility" on public.project_templates for select to anon, authenticated
  using ((published and public.can_read_visibility(visibility)) or public.is_admin());
create policy "paths: read by visibility"     on public.learning_paths    for select to anon, authenticated
  using ((published and public.can_read_visibility(visibility)) or public.is_admin());
create policy "lessons: read by visibility"   on public.lessons           for select to anon, authenticated
  using ((published and public.can_read_visibility(visibility)) or public.is_admin());
create policy "quizzes: read by visibility"   on public.quizzes           for select to anon, authenticated
  using ((published and public.can_read_visibility(visibility)) or public.is_admin());

-- Admin writes (manage content, publish projects, manage quizzes). Answer keys stay invisible to clients:
-- admins change them through the seed or the service role, never from the browser.
grant insert, update, delete on public.project_templates, public.learning_paths, public.lessons, public.quizzes to authenticated;
create policy "templates: admin writes" on public.project_templates for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "paths: admin writes"     on public.learning_paths    for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "lessons: admin writes"   on public.lessons           for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy "quizzes: admin writes"   on public.quizzes           for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ------------------------------------------------------------------ admin-managed overrides
-- Overrides the visibility in access-config.ts for one resource: e.g. ('project', 'full-adder', 'public').
create table public.resource_access (
  resource_kind text not null check (resource_kind in ('lab', 'project', 'quiz', 'preview')),
  resource_id   text not null check (resource_id ~ '^[a-z0-9-]{1,64}$'),
  visibility    public.resource_visibility not null,
  updated_by    uuid references auth.users (id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (resource_kind, resource_id)
);
create trigger resource_access_touch before update on public.resource_access
  for each row execute function public.touch_updated_at();
alter table public.resource_access enable row level security;
revoke all on public.resource_access from anon, authenticated;
grant select on public.resource_access to anon, authenticated;
grant insert, update, delete on public.resource_access to authenticated;
create policy "resource access: everyone reads" on public.resource_access for select to anon, authenticated using (true);
create policy "resource access: admin writes" on public.resource_access for all to authenticated
  using (public.is_admin()) with check (public.is_admin() and updated_by = (select auth.uid()));

-- ------------------------------------------------------------------ quiz grading respects visibility
create or replace function public.submit_quiz_attempt(p_quiz_id text, p_answers jsonb, p_seconds integer default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  keys jsonb;
  qid text;
  k jsonb;
  ok boolean;
  n_total integer := 0;
  n_right integer := 0;
  res jsonb := '[]'::jsonb;
  attempt uuid;
begin
  if uid is null then
    raise exception 'Sign in to submit a quiz.' using errcode = 'insufficient_privilege';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' or pg_column_size(p_answers) > 65536 then
    raise exception 'Answers must be an object under 64 KB.' using errcode = 'check_violation';
  end if;
  select ak.keys into keys
    from public.quiz_answer_keys ak join public.quizzes q on q.id = ak.quiz_id
   where q.id = p_quiz_id and q.published
     and (q.visibility <> 'admin_only' or public.is_admin(uid));
  if keys is null then
    raise exception 'Unknown quiz.' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.quiz_attempts where user_id = uid and quiz_id = p_quiz_id and completed_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many attempts on this quiz. Try again later.' using errcode = 'check_violation';
  end if;

  for qid, k in select * from jsonb_each(keys) loop
    ok := public.grade_response(k, p_answers -> qid);
    n_total := n_total + 1;
    if ok then n_right := n_right + 1; end if;
    res := res || jsonb_build_object(
      'id', qid, 'correct', ok,
      'answer', coalesce(k -> 'display', k -> 'answer'),
      'explanation', coalesce(k ->> 'explanation', ''));
  end loop;

  insert into public.quiz_attempts (user_id, quiz_id, score, total_questions, answers, results, seconds)
  values (uid, p_quiz_id, n_right, n_total, p_answers, res, greatest(p_seconds, 0))
  returning id into attempt;

  return jsonb_build_object('attempt_id', attempt, 'score', n_right, 'total', n_total, 'results', res);
end
$$;
revoke all on function public.submit_quiz_attempt(text, jsonb, integer) from public, anon;
grant execute on function public.submit_quiz_attempt(text, jsonb, integer) to authenticated;

-- ------------------------------------------------------------------ storage
-- lab-assets: models, textures and lab data that must not be anonymously downloadable (signed-in read,
-- fetched with the user's session or a short signed URL). lab-previews: the intentionally public trial assets.
insert into storage.buckets (id, name, public, file_size_limit) values
  ('lab-assets', 'lab-assets', false, 52428800),
  ('lab-previews', 'lab-previews', true, 52428800)
on conflict (id) do nothing;

create policy "lab assets: signed-in read" on storage.objects for select to authenticated
  using (bucket_id = 'lab-assets');
create policy "lab assets: admin uploads" on storage.objects for insert to authenticated
  with check (bucket_id in ('lab-assets', 'lab-previews') and public.is_admin());
create policy "lab assets: admin replaces" on storage.objects for update to authenticated
  using (bucket_id in ('lab-assets', 'lab-previews') and public.is_admin())
  with check (bucket_id in ('lab-assets', 'lab-previews') and public.is_admin());
create policy "lab assets: admin deletes" on storage.objects for delete to authenticated
  using (bucket_id in ('lab-assets', 'lab-previews') and public.is_admin());
create policy "lab previews: everyone reads" on storage.objects for select to anon, authenticated
  using (bucket_id = 'lab-previews');
