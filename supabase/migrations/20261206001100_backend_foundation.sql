-- Migration 11 (Phase 8): the rest of the backend foundation.
--  * Course content (learning_paths, lessons, quizzes, project_templates): public to read when published, never writable by a client.
--  * Quiz answer keys live in quiz_answer_keys, which no client role can touch. Answers are graded by
--    public.submit_quiz_attempt(), a security definer function; the score is always computed in the database.
--  * Private learner data (student_projects, project_notes, quiz_attempts): owner only.
--  * Buckets project-attachments and student-submissions (private, one folder per user id).
-- Existing tables keep their names (brief name -> table: interests = profiles.areas_of_interest,
-- exploration_state = saved_explorations.snapshot); see docs/SUPABASE.md.

-- Hardening: saved_explorations' snapshot check let a snapshot with a missing key through (a CHECK passes on NULL).
alter table public.saved_explorations drop constraint saved_explorations_snapshot_format;
alter table public.saved_explorations add constraint saved_explorations_snapshot_format check (
  coalesce(
    jsonb_typeof(snapshot) = 'object'
    and snapshot ->> 'format' = 'semitree.exploration'
    and jsonb_typeof(snapshot -> 'version') = 'number'
    and snapshot -> 'model' ->> 'id' = model_id
    and pg_column_size(snapshot) <= 65536,
    false)
);

-- ------------------------------------------------------------------ course content
create table public.project_templates (
  id                    text primary key check (id ~ '^[a-z0-9-]{1,64}$'),
  title                 text not null check (char_length(title) between 1 and 160),
  description           text not null default '',
  category              text not null default 'general',
  difficulty            text not null default 'beginner' check (difficulty in ('beginner', 'intermediate', 'advanced')),
  prerequisites         jsonb not null default '[]'::jsonb check (jsonb_typeof(prerequisites) = 'array'),
  instructions          jsonb not null default '[]'::jsonb check (jsonb_typeof(instructions) = 'array'),
  default_configuration jsonb not null default '{}'::jsonb check (jsonb_typeof(default_configuration) = 'object'),
  published             boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create trigger project_templates_touch before update on public.project_templates
  for each row execute function public.touch_updated_at();

create table public.learning_paths (
  id          text primary key check (id ~ '^[A-Za-z0-9_:.-]{1,100}$'),
  title       text not null check (char_length(title) between 1 and 200),
  description text not null default '',
  difficulty  text not null default 'beginner' check (difficulty in ('beginner', 'intermediate', 'advanced')),
  published   boolean not null default false,
  content     jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object')
);

create table public.lessons (
  id               text primary key check (id ~ '^[A-Za-z0-9_:.-]{1,100}$'),
  learning_path_id text references public.learning_paths (id) on delete cascade,
  title            text not null check (char_length(title) between 1 and 200),
  content          jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'),
  lab_model_id     text check (lab_model_id is null or lab_model_id ~ '^[a-z0-9-]{1,64}$'),
  sequence_number  integer not null default 0 check (sequence_number >= 0),
  published        boolean not null default false
);
create index lessons_path_seq on public.lessons (learning_path_id, sequence_number);

-- Public quiz rows never contain answers: questions hold prompts, options and shuffled items only.
create table public.quizzes (
  id             text primary key check (id ~ '^[a-z0-9-]{1,64}$'),
  title          text not null check (char_length(title) between 1 and 200),
  lesson_id      text check (lesson_id is null or lesson_id ~ '^[A-Za-z0-9_:.-]{1,100}$'),
  difficulty     text not null default 'medium' check (difficulty in ('easy', 'medium', 'hard')),
  time_limit_sec integer check (time_limit_sec is null or time_limit_sec > 0),
  questions      jsonb not null default '[]'::jsonb check (jsonb_typeof(questions) = 'array'),
  published      boolean not null default false
);
create index quizzes_lesson on public.quizzes (lesson_id);

-- The answer keys. keys = { "<question id>": { "kind": ..., "answer": ..., "explanation": ... } }.
create table public.quiz_answer_keys (
  quiz_id text primary key references public.quizzes (id) on delete cascade,
  keys    jsonb not null check (jsonb_typeof(keys) = 'object')
);

-- ------------------------------------------------------------------ private learner data
create table public.student_projects (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users (id) on delete cascade default auth.uid(),
  project_template_id   text references public.project_templates (id) on delete set null,
  title                 text not null check (char_length(title) between 1 and 160),
  description           text not null default '' check (char_length(description) <= 5000),
  project_state         jsonb not null default '{"format": "semitree.project", "version": 1}'::jsonb,
  status                text not null default 'in_progress' check (status in ('in_progress', 'submitted', 'completed')),
  completion_percentage smallint not null default 0 check (completion_percentage between 0 and 100),
  thumbnail_url         text check (thumbnail_url is null or char_length(thumbnail_url) <= 500),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  -- Versioned JSON, like saved explorations: the format and a numeric version are required.
  -- coalesce: a missing key makes the comparison NULL, and a CHECK lets NULL through.
  constraint student_projects_state_format check (
    coalesce(
      jsonb_typeof(project_state) = 'object'
      and project_state ->> 'format' = 'semitree.project'
      and jsonb_typeof(project_state -> 'version') = 'number'
      and pg_column_size(project_state) <= 262144,
      false)
  )
);
create index student_projects_user_updated on public.student_projects (user_id, updated_at desc);
create index student_projects_template on public.student_projects (project_template_id);
create trigger student_projects_touch before update on public.student_projects
  for each row execute function public.touch_updated_at();

create table public.project_notes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade default auth.uid(),
  project_id uuid not null references public.student_projects (id) on delete cascade,
  content    text not null default '' check (char_length(content) <= 20000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index project_notes_project on public.project_notes (project_id, updated_at desc);
create index project_notes_user on public.project_notes (user_id);
create trigger project_notes_touch before update on public.project_notes
  for each row execute function public.touch_updated_at();

create table public.quiz_attempts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade default auth.uid(),
  quiz_id         text not null references public.quizzes (id) on delete cascade,
  score           integer not null check (score >= 0),
  total_questions integer not null check (total_questions > 0),
  answers         jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  results         jsonb not null default '[]'::jsonb,
  seconds         integer check (seconds is null or seconds >= 0),
  completed_at    timestamptz not null default now(),
  check (score <= total_questions)
);
create index quiz_attempts_user_quiz on public.quiz_attempts (user_id, quiz_id, completed_at desc);

-- A note can only be attached to the writer's own project.
create or replace function public.check_note_project_owner() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.student_projects p where p.id = new.project_id and p.user_id = new.user_id) then
    raise exception 'That project is not yours.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function public.check_note_project_owner() from public, anon, authenticated;
create trigger project_notes_owner before insert or update on public.project_notes
  for each row execute function public.check_note_project_owner();

-- A learner can keep up to 200 projects.
create or replace function public.limit_student_projects() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.student_projects where user_id = new.user_id) >= 200 then
    raise exception 'You can keep up to 200 projects.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function public.limit_student_projects() from public, anon, authenticated;
create trigger student_projects_limit before insert on public.student_projects
  for each row execute function public.limit_student_projects();

-- ------------------------------------------------------------------ row level security
alter table public.project_templates enable row level security;
alter table public.learning_paths    enable row level security;
alter table public.lessons           enable row level security;
alter table public.quizzes           enable row level security;
alter table public.quiz_answer_keys  enable row level security;
alter table public.student_projects  enable row level security;
alter table public.project_notes     enable row level security;
alter table public.quiz_attempts     enable row level security;

revoke all on public.project_templates, public.learning_paths, public.lessons, public.quizzes,
  public.quiz_answer_keys, public.student_projects, public.project_notes, public.quiz_attempts from anon, authenticated;

-- Published content: read-only for everyone. There is no insert, update or delete policy or grant, so only
-- the service role (migrations, the seed script) can change it.
grant select on public.project_templates, public.learning_paths, public.lessons, public.quizzes to anon, authenticated;
create policy "templates: published are public" on public.project_templates for select to anon, authenticated using (published);
create policy "paths: published are public"     on public.learning_paths    for select to anon, authenticated using (published);
create policy "lessons: published are public"   on public.lessons           for select to anon, authenticated using (published);
create policy "quizzes: published are public"   on public.quizzes           for select to anon, authenticated using (published);
-- quiz_answer_keys: RLS on, no policy, no grant: invisible to every client role.

grant select, insert, update, delete on public.student_projects, public.project_notes to authenticated;
create policy "student projects: owner" on public.student_projects for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "project notes: owner" on public.project_notes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Attempts: read and delete your own. Rows are created only by submit_quiz_attempt (no insert or update grant).
grant select, delete on public.quiz_attempts to authenticated;
create policy "quiz attempts: owner reads"   on public.quiz_attempts for select to authenticated using (user_id = (select auth.uid()));
create policy "quiz attempts: owner deletes" on public.quiz_attempts for delete to authenticated using (user_id = (select auth.uid()));

-- ------------------------------------------------------------------ server-side grading
-- Grades one response against its key. Anything malformed counts as wrong; it never raises.
create or replace function public.grade_response(k jsonb, r jsonb) returns boolean
language plpgsql immutable
set search_path = ''
as $$
declare
  kind text := k ->> 'kind';
  a jsonb := k -> 'answer';
  n numeric;
begin
  if r is null or jsonb_typeof(r) = 'null' then return false; end if;
  case kind
    when 'mcq' then
      return jsonb_typeof(r) = 'number' and r = a;
    when 'true-false' then
      return jsonb_typeof(r) = 'boolean' and r = a;
    when 'logic' then
      return jsonb_typeof(r) = 'number' and r = a;
    when 'identify', 'model' then
      -- a = every accepted id (the seed script expands model components to their children)
      return jsonb_typeof(r) = 'string' and jsonb_typeof(a) = 'array' and a ? (r #>> '{}');
    when 'order' then
      return jsonb_typeof(r) = 'array' and r = a;
    when 'match' then
      return jsonb_typeof(r) = 'object' and r @> a and (select count(*) from jsonb_object_keys(r)) = (select count(*) from jsonb_object_keys(a));
    when 'calculation' then
      if jsonb_typeof(r) <> 'number' then return false; end if;
      n := (r #>> '{}')::numeric;
      return abs(n - (a #>> '{}')::numeric) <= coalesce((k ->> 'tolerance')::numeric, 0);
    else
      return false;
  end case;
exception when others then
  return false;
end
$$;
revoke all on function public.grade_response(jsonb, jsonb) from public, anon, authenticated;

-- Grades a whole quiz. p_answers = { "<question id>": <response> }. The caller's score is never an input.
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
   where q.id = p_quiz_id and q.published;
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
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('project-attachments', 'project-attachments', false, 10485760, array['image/webp', 'image/png', 'image/jpeg', 'application/pdf', 'text/plain', 'application/json']),
  ('student-submissions', 'student-submissions', false, 20971520, array['image/webp', 'image/png', 'image/jpeg', 'application/pdf', 'text/plain', 'application/zip', 'application/json'])
on conflict (id) do nothing;

-- Both buckets: private; a user manages only the files in the folder named by their own user id.
create policy "project attachments: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'project-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "project attachments: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'project-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "project attachments: owner replaces" on storage.objects for update to authenticated
  using (bucket_id = 'project-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'project-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "project attachments: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'project-attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "submissions: owner reads" on storage.objects for select to authenticated
  using (bucket_id = 'student-submissions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "submissions: owner uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'student-submissions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "submissions: owner replaces" on storage.objects for update to authenticated
  using (bucket_id = 'student-submissions' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'student-submissions' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "submissions: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'student-submissions' and (storage.foldername(name))[1] = (select auth.uid())::text);
