-- Migration 17: quizzes need an account, every attempt is tracked, and students can share an approximate location.
--
--  * public.quizzes: readable only by signed-in users (was: anyone). Questions still carry no answers.
--  * public.quizzes.version: bumped whenever the questions or the answer key change, so an attempt records the
--    version it was taken against.
--  * public.quiz_attempts: one row per attempt, created when the student starts (status in_progress) and finished by
--    submit_quiz_attempt (status completed). The score is always computed here, from quiz_answer_keys, which no
--    client role can read. Students can read their attempts but never insert, change or delete them; account
--    deletion still removes everything (on delete cascade).
--  * public.quiz_attempt_answers: what the student answered for each question, graded here.
--  * public.student_locations: an approximate, IP-based registration location (country, region, city, time zone),
--    stored only after the student agrees. Never coordinates, never the IP address. Written only by
--    security definer functions (the student's own choices) and by the capture-location Edge Function
--    (service role). See docs/QUIZ_TRACKING_AND_LOCATION.md.
--  * reporting.*: aggregate views for future admin reporting. The reporting schema is not exposed to the API;
--    read it in the SQL Editor (or later through an admin-only function).

-- ------------------------------------------------------------------ quizzes: signed-in only
drop policy if exists "quizzes: published are public" on public.quizzes;
revoke select on public.quizzes from anon;
create policy "quizzes: published, signed in" on public.quizzes for select to authenticated using (published);

alter table public.quizzes add column if not exists version integer not null default 1 check (version > 0);

create or replace function public.bump_quiz_version() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.questions is distinct from old.questions or new.time_limit_sec is distinct from old.time_limit_sec then
    new.version := old.version + 1;
  end if;
  return new;
end
$$;
revoke all on function public.bump_quiz_version() from public, anon, authenticated;
drop trigger if exists quizzes_version on public.quizzes;
create trigger quizzes_version before update on public.quizzes for each row execute function public.bump_quiz_version();

create or replace function public.bump_quiz_version_from_key() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.keys is distinct from old.keys then
    update public.quizzes set version = version + 1 where id = new.quiz_id;
  end if;
  return new;
end
$$;
revoke all on function public.bump_quiz_version_from_key() from public, anon, authenticated;
drop trigger if exists quiz_answer_keys_version on public.quiz_answer_keys;
create trigger quiz_answer_keys_version after update on public.quiz_answer_keys for each row execute function public.bump_quiz_version_from_key();

-- ------------------------------------------------------------------ quiz_attempts: the full lifecycle
alter table public.quiz_attempts
  alter column score drop not null,
  alter column total_questions drop not null,
  alter column completed_at drop not null,
  alter column completed_at drop default,
  add column if not exists status               text not null default 'completed',
  add column if not exists quiz_title           text check (quiz_title is null or char_length(quiz_title) <= 200),
  add column if not exists quiz_version         integer,
  add column if not exists started_at           timestamptz,
  add column if not exists submitted_at         timestamptz,
  add column if not exists total_marks          integer check (total_marks is null or total_marks > 0),
  add column if not exists correct_answers      integer check (correct_answers is null or correct_answers >= 0),
  add column if not exists incorrect_answers    integer check (incorrect_answers is null or incorrect_answers >= 0),
  add column if not exists unanswered_questions integer check (unanswered_questions is null or unanswered_questions >= 0),
  add column if not exists percentage           numeric(5, 2) check (percentage is null or percentage between 0 and 100),
  add column if not exists duration_seconds     integer check (duration_seconds is null or duration_seconds >= 0),
  add column if not exists timed                boolean not null default false,
  add column if not exists timed_out            boolean not null default false,
  add column if not exists created_at           timestamptz not null default now();

-- Attempts saved before this migration were all finished: fill in what can be known about them.
update public.quiz_attempts a set
  status               = 'completed',
  quiz_title           = coalesce(a.quiz_title, (select q.title from public.quizzes q where q.id = a.quiz_id)),
  submitted_at         = coalesce(a.submitted_at, a.completed_at),
  started_at           = coalesce(a.started_at, a.completed_at - make_interval(secs => coalesce(a.seconds, 0))),
  total_marks          = coalesce(a.total_marks, a.total_questions),
  correct_answers      = coalesce(a.correct_answers, a.score),
  incorrect_answers    = coalesce(a.incorrect_answers, a.total_questions - a.score),
  unanswered_questions = coalesce(a.unanswered_questions, 0),
  percentage           = coalesce(a.percentage, round(100.0 * a.score / nullif(a.total_questions, 0), 2)),
  duration_seconds     = coalesce(a.duration_seconds, a.seconds),
  created_at           = least(a.created_at, coalesce(a.completed_at, a.created_at))
where a.status = 'completed' and a.submitted_at is null;

alter table public.quiz_attempts alter column status set default 'in_progress';
update public.quiz_attempts set started_at = created_at where started_at is null;
alter table public.quiz_attempts alter column started_at set default now(), alter column started_at set not null;
alter table public.quiz_attempts
  add constraint quiz_attempts_status check (status in ('in_progress', 'completed', 'abandoned', 'failed')),
  -- A completed attempt always has its graded result.
  add constraint quiz_attempts_completed_has_result check (
    status <> 'completed' or (score is not null and total_questions is not null and submitted_at is not null and completed_at is not null)
  ),
  add constraint quiz_attempts_counts check (
    correct_answers is null or total_marks is null
    or correct_answers + coalesce(incorrect_answers, 0) + coalesce(unanswered_questions, 0) = total_marks
  );

create index if not exists quiz_attempts_user_started on public.quiz_attempts (user_id, started_at desc);
create index if not exists quiz_attempts_open on public.quiz_attempts (user_id, quiz_id) where status = 'in_progress';
create index if not exists quiz_attempts_quiz on public.quiz_attempts (quiz_id, status);

-- History is kept: a student reads their attempts but cannot delete or edit them (account deletion still cascades).
drop policy if exists "quiz attempts: owner deletes" on public.quiz_attempts;
revoke all on public.quiz_attempts from anon, authenticated;
grant select on public.quiz_attempts to authenticated;

-- ------------------------------------------------------------------ quiz_attempt_answers
create table if not exists public.quiz_attempt_answers (
  id              uuid primary key default gen_random_uuid(),
  attempt_id      uuid not null references public.quiz_attempts (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  question_id     text not null check (char_length(question_id) between 1 and 100),
  selected_answer jsonb,
  is_correct      boolean not null,
  marks_awarded   numeric(6, 2) not null default 0 check (marks_awarded >= 0),
  submitted_at    timestamptz not null default now(),
  unique (attempt_id, question_id)
);
create index if not exists quiz_attempt_answers_user on public.quiz_attempt_answers (user_id, submitted_at desc);
alter table public.quiz_attempt_answers enable row level security;
revoke all on public.quiz_attempt_answers from anon, authenticated;
grant select on public.quiz_attempt_answers to authenticated;
create policy "quiz answers: owner reads" on public.quiz_attempt_answers for select to authenticated
  using (user_id = (select auth.uid()));

-- ------------------------------------------------------------------ attempt functions
-- Grades one attempt and stores the result. Runs only inside the definer functions below.
create or replace function private.grade_attempt(p_attempt uuid, p_answers jsonb, p_timed boolean) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.quiz_attempts%rowtype;
  keys jsonb;
  qid text;
  k jsonb;
  r jsonb;
  ok boolean;
  answered boolean;
  n_total integer := 0;
  n_right integer := 0;
  n_answered integer := 0;
  limit_sec integer;
  took integer;
begin
  select * into a from public.quiz_attempts where id = p_attempt for update;
  select ak.keys, q.time_limit_sec into keys, limit_sec
    from public.quiz_answer_keys ak join public.quizzes q on q.id = ak.quiz_id
   where q.id = a.quiz_id and q.published;
  if keys is null then
    update public.quiz_attempts set status = 'failed', submitted_at = now() where id = p_attempt;
    return jsonb_build_object('attempt_id', p_attempt, 'status', 'failed', 'message', 'This quiz is no longer available, so the attempt could not be graded.');
  end if;

  for qid, k in select * from jsonb_each(keys) order by 1 loop
    r := p_answers -> qid;
    answered := r is not null and jsonb_typeof(r) <> 'null';
    ok := answered and public.grade_response(k, r);
    n_total := n_total + 1;
    if answered then n_answered := n_answered + 1; end if;
    if ok then n_right := n_right + 1; end if;
    insert into public.quiz_attempt_answers (attempt_id, user_id, question_id, selected_answer, is_correct, marks_awarded)
    values (p_attempt, a.user_id, qid, case when answered then r end, ok, case when ok then 1 else 0 end)
    on conflict (attempt_id, question_id) do nothing;
  end loop;

  -- clock_timestamp(), not now(): the real moment, even inside a longer transaction.
  took := greatest(0, round(extract(epoch from clock_timestamp() - a.started_at)))::integer;
  update public.quiz_attempts set
    status               = 'completed',
    score                = n_right,
    total_questions      = n_total,
    total_marks          = n_total,
    correct_answers      = n_right,
    incorrect_answers    = n_answered - n_right,
    unanswered_questions = n_total - n_answered,
    percentage           = round(100.0 * n_right / greatest(n_total, 1), 2),
    answers              = (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(p_answers) e where keys ? e.key),
    results              = '[]'::jsonb,
    submitted_at         = clock_timestamp(),
    completed_at         = clock_timestamp(),
    duration_seconds     = took,
    seconds              = took,
    timed                = coalesce(p_timed, false),
    -- The clock is the database's: "timed out" means it took longer than the limit (with a minute of grace).
    timed_out            = coalesce(p_timed, false) and limit_sec is not null and took > limit_sec + 60
  where id = p_attempt;
  return private.attempt_review(p_attempt);
end
$$;

-- The result of a finished attempt, with the right answers and explanations (never for an unfinished one).
create or replace function private.attempt_review(p_attempt uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  a public.quiz_attempts%rowtype;
  keys jsonb;
  res jsonb;
begin
  select * into a from public.quiz_attempts where id = p_attempt;
  if a.status <> 'completed' then
    return jsonb_build_object('attempt_id', a.id, 'quiz_id', a.quiz_id, 'status', a.status, 'started_at', a.started_at);
  end if;
  select ak.keys into keys from public.quiz_answer_keys ak where ak.quiz_id = a.quiz_id;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.question_id,
           'correct', x.is_correct,
           'answered', x.selected_answer is not null,
           'response', x.selected_answer,
           'answer', coalesce(keys -> x.question_id -> 'display', keys -> x.question_id -> 'answer'),
           'explanation', coalesce(keys -> x.question_id ->> 'explanation', '')
         ) order by x.question_id), '[]'::jsonb)
    into res from public.quiz_attempt_answers x where x.attempt_id = a.id;
  -- Attempts from before migration 17 have no answer rows; they kept their results in the attempt itself.
  if res = '[]'::jsonb then res := coalesce(a.results, '[]'::jsonb); end if;
  return jsonb_build_object(
    'attempt_id', a.id, 'quiz_id', a.quiz_id, 'quiz_title', a.quiz_title, 'quiz_version', a.quiz_version,
    'status', a.status, 'score', a.score, 'total', a.total_questions, 'total_marks', a.total_marks,
    'correct', a.correct_answers, 'incorrect', a.incorrect_answers, 'unanswered', a.unanswered_questions,
    'percentage', a.percentage, 'started_at', a.started_at, 'submitted_at', a.submitted_at,
    'duration_seconds', a.duration_seconds, 'timed', a.timed, 'timed_out', a.timed_out, 'results', res);
end
$$;
revoke all on function private.grade_attempt(uuid, jsonb, boolean), private.attempt_review(uuid) from public, anon, authenticated;

-- Starts (or resumes) an attempt. An open attempt on the same quiz from the last 24 hours is resumed unless
-- p_fresh is true, in which case it is closed as abandoned and a new one starts. Returns the attempt and the
-- questions (without answers).
create or replace function public.start_quiz_attempt(p_quiz_id text, p_fresh boolean default false) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  q public.quizzes%rowtype;
  a public.quiz_attempts%rowtype;
  resumed boolean := false;
begin
  if uid is null then
    raise exception 'Sign in to take a quiz.' using errcode = 'insufficient_privilege';
  end if;
  select * into q from public.quizzes where id = p_quiz_id and published;
  if not found then
    raise exception 'Unknown quiz.' using errcode = 'check_violation';
  end if;
  -- Attempts left open for a day are abandoned.
  update public.quiz_attempts set status = 'abandoned'
   where user_id = uid and status = 'in_progress' and started_at < now() - interval '24 hours';
  if not coalesce(p_fresh, false) then
    select * into a from public.quiz_attempts
     where user_id = uid and quiz_id = q.id and status = 'in_progress' and quiz_version = q.version
     order by started_at desc, created_at desc limit 1;
    resumed := found;
  end if;
  if not resumed then
    update public.quiz_attempts set status = 'abandoned' where user_id = uid and quiz_id = q.id and status = 'in_progress';
    insert into public.quiz_attempts (user_id, quiz_id, quiz_title, quiz_version, status, started_at)
    values (uid, q.id, q.title, q.version, 'in_progress', clock_timestamp())
    returning * into a;
  end if;
  return jsonb_build_object(
    'attempt_id', a.id, 'started_at', a.started_at, 'resumed', resumed, 'status', a.status,
    'quiz', jsonb_build_object('id', q.id, 'title', q.title, 'version', q.version, 'difficulty', q.difficulty,
                               'time_limit_sec', q.time_limit_sec, 'questions', q.questions));
end
$$;
revoke all on function public.start_quiz_attempt(text, boolean) from public, anon;
grant execute on function public.start_quiz_attempt(text, boolean) to authenticated;

-- Submits an attempt. p_answers = { "<question id>": <response> }; any score the browser sends is ignored.
-- Submitting the same attempt again returns the stored result (no duplicate), so a retry after a network error
-- is safe.
create or replace function public.submit_quiz_attempt(p_attempt_id uuid, p_answers jsonb, p_timed boolean default false) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  a public.quiz_attempts%rowtype;
  out jsonb;
begin
  if uid is null then
    raise exception 'Sign in to submit a quiz.' using errcode = 'insufficient_privilege';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' or pg_column_size(p_answers) > 65536 then
    raise exception 'Answers must be an object under 64 KB.' using errcode = 'check_violation';
  end if;
  select * into a from public.quiz_attempts where id = p_attempt_id and user_id = uid for update;
  if not found then
    raise exception 'Unknown attempt.' using errcode = 'check_violation';
  end if;
  if a.status = 'completed' then
    return private.attempt_review(a.id) || jsonb_build_object('duplicate', true);
  end if;
  if a.status <> 'in_progress' then
    raise exception 'This attempt was closed. Start the quiz again.' using errcode = 'check_violation';
  end if;
  out := private.grade_attempt(a.id, p_answers, p_timed);
  return out || jsonb_build_object('duplicate', false);
end
$$;
revoke all on function public.submit_quiz_attempt(uuid, jsonb, boolean) from public, anon;
grant execute on function public.submit_quiz_attempt(uuid, jsonb, boolean) to authenticated;

-- The result of one of your finished attempts (to reopen it from the history).
create or replace function public.get_quiz_attempt_result(p_attempt_id uuid) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in to see your results.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.quiz_attempts where id = p_attempt_id and user_id = auth.uid()) then
    raise exception 'Unknown attempt.' using errcode = 'check_violation';
  end if;
  return private.attempt_review(p_attempt_id);
end
$$;
revoke all on function public.get_quiz_attempt_result(uuid) from public, anon;
grant execute on function public.get_quiz_attempt_result(uuid) to authenticated;

-- The Phase 8 one-call version (start and submit together) keeps working, now through the same grading path.
create or replace function public.submit_quiz_attempt(p_quiz_id text, p_answers jsonb, p_seconds integer default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  q public.quizzes%rowtype;
  attempt uuid;
  out jsonb;
begin
  if uid is null then
    raise exception 'Sign in to submit a quiz.' using errcode = 'insufficient_privilege';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' or pg_column_size(p_answers) > 65536 then
    raise exception 'Answers must be an object under 64 KB.' using errcode = 'check_violation';
  end if;
  select * into q from public.quizzes where id = p_quiz_id and published;
  if not found or not exists (select 1 from public.quiz_answer_keys where quiz_id = q.id) then
    raise exception 'Unknown quiz.' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.quiz_attempts where user_id = uid and quiz_id = p_quiz_id and started_at > now() - interval '1 hour') >= 30 then
    raise exception 'Too many attempts on this quiz. Try again later.' using errcode = 'check_violation';
  end if;
  insert into public.quiz_attempts (user_id, quiz_id, quiz_title, quiz_version, status, started_at)
  values (uid, q.id, q.title, q.version, 'in_progress', now() - make_interval(secs => greatest(coalesce(p_seconds, 0), 0)))
  returning id into attempt;
  out := private.grade_attempt(attempt, p_answers, false);
  -- Keep the caller's reported time for this older path (it has no start call to measure from).
  if p_seconds is not null then
    update public.quiz_attempts set seconds = greatest(p_seconds, 0), duration_seconds = greatest(p_seconds, 0) where id = attempt;
  end if;
  return jsonb_build_object('attempt_id', attempt, 'score', out -> 'score', 'total', out -> 'total', 'results', out -> 'results');
end
$$;
revoke all on function public.submit_quiz_attempt(text, jsonb, integer) from public, anon;
grant execute on function public.submit_quiz_attempt(text, jsonb, integer) to authenticated;

-- Per student and quiz: attempts, best and latest score. Runs with the caller's rights, so RLS limits it to your own.
create or replace view public.quiz_attempt_summary with (security_invoker = true) as
select
  a.user_id,
  a.quiz_id,
  (array_agg(a.quiz_title order by a.started_at desc))[1]                                            as quiz_title,
  count(*)::integer                                                                                   as attempts,
  count(*) filter (where a.status = 'completed')::integer                                             as completed,
  max(a.percentage) filter (where a.status = 'completed')                                             as best_percentage,
  (array_agg(a.percentage order by a.submitted_at desc nulls last) filter (where a.status = 'completed'))[1] as latest_percentage,
  max(a.submitted_at)                                                                                 as last_submitted_at,
  max(a.started_at)                                                                                   as last_started_at
from public.quiz_attempts a
group by a.user_id, a.quiz_id;
revoke all on public.quiz_attempt_summary from anon, authenticated;
grant select on public.quiz_attempt_summary to authenticated;

-- ------------------------------------------------------------------ student_locations
create table if not exists public.student_locations (
  user_id               uuid primary key references auth.users (id) on delete cascade,
  consent               text not null check (consent in ('granted', 'declined')),
  consent_at            timestamptz not null default now(),
  -- Which wording of the disclosure the student answered (bump when the text changes).
  consent_version       smallint not null default 1 check (consent_version > 0),
  country               text check (char_length(country) <= 80),
  country_code          text check (country_code ~ '^[A-Z]{2}$'),
  region                text check (char_length(region) <= 120),
  city                  text check (char_length(city) <= 120),
  timezone              text check (char_length(timezone) <= 64),
  location_source       text check (location_source in ('ip_geolocation', 'user_corrected')),
  location_collected_at timestamptz,
  lookup_status         text check (lookup_status in ('ok', 'not_found', 'failed')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  -- Declining means nothing is kept.
  constraint student_locations_declined_empty check (
    consent = 'granted' or (country is null and country_code is null and region is null and city is null and timezone is null
                            and location_source is null and location_collected_at is null)
  )
);
comment on table public.student_locations is 'Approximate registration location (IP based or corrected by the student), only with consent. No coordinates, no IP address.';
create trigger student_locations_touch before update on public.student_locations for each row execute function public.touch_updated_at();
alter table public.student_locations enable row level security;
revoke all on public.student_locations from anon, authenticated;
grant select on public.student_locations to authenticated;
create policy "locations: owner reads" on public.student_locations for select to authenticated
  using (user_id = (select auth.uid()));

-- The student's own choice: 'granted' or 'declined'. Declining (or withdrawing) deletes any stored location.
create or replace function public.set_location_consent(p_choice text, p_version integer default 1) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  rec public.student_locations%rowtype;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = 'insufficient_privilege';
  end if;
  if p_choice not in ('granted', 'declined') then
    raise exception 'Choose granted or declined.' using errcode = 'check_violation';
  end if;
  insert into public.student_locations as l (user_id, consent, consent_at, consent_version)
  values (uid, p_choice, now(), greatest(coalesce(p_version, 1), 1))
  on conflict (user_id) do update set
    consent = excluded.consent, consent_at = excluded.consent_at, consent_version = excluded.consent_version,
    country               = case when excluded.consent = 'declined' then null else l.country end,
    country_code          = case when excluded.consent = 'declined' then null else l.country_code end,
    region                = case when excluded.consent = 'declined' then null else l.region end,
    city                  = case when excluded.consent = 'declined' then null else l.city end,
    timezone              = case when excluded.consent = 'declined' then null else l.timezone end,
    location_source       = case when excluded.consent = 'declined' then null else l.location_source end,
    location_collected_at = case when excluded.consent = 'declined' then null else l.location_collected_at end,
    lookup_status         = case when excluded.consent = 'declined' then null else l.lookup_status end
  returning * into rec;
  return to_jsonb(rec) - 'user_id';
end
$$;
revoke all on function public.set_location_consent(text, integer) from public, anon;
grant execute on function public.set_location_consent(text, integer) to authenticated;

-- The student corrects their approximate location (only while sharing is on). Country code is required.
create or replace function public.correct_my_location(p_country_code text, p_country text, p_region text, p_city text) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  rec public.student_locations%rowtype;
begin
  if uid is null then
    raise exception 'Sign in first.' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.student_locations where user_id = uid and consent = 'granted') then
    raise exception 'Turn on location sharing first.' using errcode = 'check_violation';
  end if;
  if p_country_code is null or upper(p_country_code) !~ '^[A-Z]{2}$' then
    raise exception 'Choose a country.' using errcode = 'check_violation';
  end if;
  update public.student_locations set
    country_code = upper(p_country_code),
    country      = nullif(left(btrim(coalesce(p_country, '')), 80), ''),
    region       = nullif(left(btrim(coalesce(p_region, '')), 120), ''),
    city         = nullif(left(btrim(coalesce(p_city, '')), 120), ''),
    location_source = 'user_corrected',
    location_collected_at = now(),
    lookup_status = 'ok'
  where user_id = uid
  returning * into rec;
  return to_jsonb(rec) - 'user_id';
end
$$;
revoke all on function public.correct_my_location(text, text, text, text) from public, anon;
grant execute on function public.correct_my_location(text, text, text, text) to authenticated;

-- Called only by the capture-location Edge Function (service role) after it has checked the user's session.
-- Writes nothing unless the user agreed. Keeps the first location (a registration snapshot) unless p_refresh,
-- which the student asks for explicitly from their settings. Never receives the IP address.
create or replace function public.record_ip_location(
  p_user uuid, p_status text, p_country_code text, p_country text, p_region text, p_city text, p_timezone text, p_refresh boolean default false
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec public.student_locations%rowtype;
begin
  if p_status not in ('ok', 'not_found', 'failed') then
    raise exception 'Bad lookup status.' using errcode = 'check_violation';
  end if;
  select * into rec from public.student_locations where user_id = p_user for update;
  if not found or rec.consent <> 'granted' then
    return jsonb_build_object('stored', false, 'reason', 'no_consent');
  end if;
  if rec.location_collected_at is not null and not coalesce(p_refresh, false) then
    return jsonb_build_object('stored', false, 'reason', 'already_collected');
  end if;
  if p_status <> 'ok' then
    -- Lookup failed: keep whatever was there (nothing, for a new student) and note the failure.
    update public.student_locations set lookup_status = p_status where user_id = p_user;
    return jsonb_build_object('stored', false, 'reason', p_status);
  end if;
  update public.student_locations set
    country_code = case when upper(p_country_code) ~ '^[A-Z]{2}$' then upper(p_country_code) end,
    country      = nullif(left(btrim(coalesce(p_country, '')), 80), ''),
    region       = nullif(left(btrim(coalesce(p_region, '')), 120), ''),
    city         = nullif(left(btrim(coalesce(p_city, '')), 120), ''),
    timezone     = nullif(left(btrim(coalesce(p_timezone, '')), 64), ''),
    location_source = 'ip_geolocation',
    location_collected_at = now(),
    lookup_status = 'ok'
  where user_id = p_user;
  return jsonb_build_object('stored', true);
end
$$;
revoke all on function public.record_ip_location(uuid, text, text, text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.record_ip_location(uuid, text, text, text, text, text, text, boolean) to service_role;

-- ------------------------------------------------------------------ rate limits (security hardening helper)
do $$
begin
  perform private.add_rate_limit('public.start_quiz_attempt(text, boolean)'::regprocedure, 'user', 120, 3600,
    'You have started a lot of quizzes in the last hour. Please wait a while and try again.');
  perform private.add_rate_limit('public.submit_quiz_attempt(uuid, jsonb, boolean)'::regprocedure, 'user', 240, 3600,
    'Too many submissions in a short time. Your answers are kept in this tab: wait a minute and submit again.');
  perform private.add_rate_limit('public.set_location_consent(text, integer)'::regprocedure, 'user', 30, 3600,
    'Too many changes in a short time. Please wait a few minutes and try again.');
  perform private.add_rate_limit('public.correct_my_location(text, text, text, text)'::regprocedure, 'user', 30, 3600,
    'Too many changes in a short time. Please wait a few minutes and try again.');
end
$$;

-- ------------------------------------------------------------------ personal data export (adds the new tables)
create or replace function public.export_my_data() returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  t text;
  rows jsonb;
  out jsonb;
begin
  if me is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  out := jsonb_build_object(
    'format', 'semitree.account-export',
    'version', 1,
    'exported_at', now(),
    'user_id', me,
    'profile', (select to_jsonb(p) from public.profiles p where p.id = me)
  );
  foreach t in array array[
    'user_preferences', 'saved_explorations', 'exploration_shares', 'exploration_notes', 'bookmarks',
    'learning_progress', 'learning_activity', 'project_progress', 'student_projects', 'project_notes',
    'quiz_attempts', 'quiz_attempt_answers', 'student_locations', 'chip_lab_profiles', 'chip_lab_designs',
    'chip_lab_design_versions', 'chip_lab_shares', 'chip_lab_jobs', 'anonymous_imports'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x where x.user_id = $1', t)
        into rows using me;
      out := out || jsonb_build_object(t, rows);
    end if;
  end loop;
  return out;
end
$$;
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

-- ------------------------------------------------------------------ reporting (aggregates only, not exposed to the API)
create schema if not exists reporting;
revoke all on schema reporting from public, anon, authenticated;

-- Groups smaller than this are hidden from the geographic views, so no one can be picked out.
create or replace function reporting.min_group() returns integer language sql immutable as $$ select 5 $$;

create or replace view reporting.quiz_overview as
select
  a.quiz_id,
  max(a.quiz_title)                                                                     as quiz_title,
  count(*)                                                                              as attempts,
  count(distinct a.user_id)                                                             as students,
  count(*) filter (where a.status = 'completed')                                        as completed,
  round(100.0 * count(*) filter (where a.status = 'completed') / nullif(count(*), 0), 1) as completion_rate_pct,
  round(avg(a.percentage) filter (where a.status = 'completed'), 1)                     as avg_percentage,
  round(avg(a.duration_seconds) filter (where a.status = 'completed'))                  as avg_duration_seconds,
  round(100.0 * count(distinct a.user_id) filter (where r.n > 1) / nullif(count(distinct a.user_id), 0), 1) as retry_rate_pct
from public.quiz_attempts a
join (select user_id, quiz_id, count(*) as n from public.quiz_attempts group by 1, 2) r using (user_id, quiz_id)
group by a.quiz_id;

create or replace view reporting.quiz_totals as
select
  count(*)                                                        as attempts,
  count(distinct user_id)                                         as students,
  count(*) filter (where status = 'completed')                    as completed,
  round(avg(percentage) filter (where status = 'completed'), 1)   as avg_percentage,
  round(avg(duration_seconds) filter (where status = 'completed')) as avg_duration_seconds
from public.quiz_attempts;

create or replace view reporting.quiz_performance_by_month as
select date_trunc('month', submitted_at)::date as month, count(*) as completed, count(distinct user_id) as students,
       round(avg(percentage), 1) as avg_percentage
from public.quiz_attempts where status = 'completed'
group by 1 order by 1;

create or replace view reporting.students_by_country as
select coalesce(country, 'Unknown') as country, country_code, count(*) as students
from public.student_locations where consent = 'granted' and location_collected_at is not null
group by 1, 2 having count(*) >= reporting.min_group();

create or replace view reporting.students_by_region as
select country_code, coalesce(region, 'Unknown') as region, count(*) as students
from public.student_locations where consent = 'granted' and location_collected_at is not null
group by 1, 2 having count(*) >= reporting.min_group();

create or replace view reporting.students_by_city as
select country_code, region, coalesce(city, 'Unknown') as city, count(*) as students
from public.student_locations where consent = 'granted' and location_collected_at is not null
group by 1, 2, 3 having count(*) >= reporting.min_group();

create or replace view reporting.quiz_students_by_region as
select l.country_code, coalesce(l.region, 'Unknown') as region, count(distinct a.user_id) as students, count(*) as attempts
from public.quiz_attempts a join public.student_locations l on l.user_id = a.user_id
where l.consent = 'granted' and l.location_collected_at is not null
group by 1, 2 having count(distinct a.user_id) >= reporting.min_group();

create or replace view reporting.registrations_by_month_and_country as
select date_trunc('month', u.created_at)::date as month, coalesce(l.country_code, '??') as country_code, count(*) as students
from auth.users u left join public.student_locations l on l.user_id = u.id and l.consent = 'granted' and l.location_collected_at is not null
group by 1, 2 having count(*) >= reporting.min_group();

create or replace view reporting.location_consent as
select consent, count(*) as students from public.student_locations group by 1;

revoke all on all tables in schema reporting from public, anon, authenticated;
revoke all on all functions in schema reporting from public, anon, authenticated;
