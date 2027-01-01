-- Question banks and quizzes of a course (migration 33). Needs migrations 26 to 32. See docs/COURSE_QUIZZES.md.
--
-- It extends what migration 28 prepared (question_banks, bank_questions, bank_question_keys, assessments, assessment_items,
-- assessment_attempts, assessment_answers, assessment_marks) and keeps marking with public.grade_response(), which the public quizzes use
-- too. The public quizzes (quizzes, quiz_answer_keys, quiz_attempts) are not touched: every signed-in person may read each of those in
-- full, which is right for the open site and wrong for a graded quiz of one course.
--
-- New: five more kinds of question, subjects, tags, images, negative marks, versions of a question, random draws from a bank, the order of
-- answers mixed for each student, the status "scheduled", when and how much of the result is released, and what the pages read.
--
-- Where the answers are: bank_question_keys and bank_question_versions (staff with the bank only) and private.attempt_keys (nobody, through
-- the API). A student gets the questions from academic_start_attempt(), which has no answers in it, and right answers and explanations only
-- from academic_attempt_result(), by the quiz's release settings.
--
-- To undo: supabase/rollback/20270101003300_course_quizzes_rollback.sql. Check: supabase/verify/verify_course_quizzes.sql.
do $$
begin
  if to_regclass('public.evaluation_jobs') is null then
    raise exception 'Run 20261231003200_automatic_evaluation.sql (migration 32) before this file.';
  end if;
  if to_regclass('public.assessment_pools') is not null then
    raise exception 'Course quizzes are already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ questions
alter table public.bank_questions
  drop constraint bank_questions_kind_check,
  -- multi: several right options. blanks: words to fill in. output: what the code prints. error-line: the line with the mistake.
  -- text, code and testbench are marked by a teacher.
  add constraint bank_questions_kind_check check (kind in ('mcq', 'true-false', 'logic', 'identify', 'model', 'order', 'match', 'calculation', 'text', 'code',
                                                           'multi', 'blanks', 'output', 'error-line', 'testbench')),
  drop constraint bank_questions_status_check,
  add constraint bank_questions_status_check check (status in ('draft', 'active', 'retired')),
  add column subject text not null default 'other' check (subject in ('digital_logic', 'boolean_algebra', 'number_systems', 'combinational', 'sequential', 'flip_flops_counters', 'verilog_basics',
                                                                      'rtl_design', 'testbenches', 'simulation', 'synthesis', 'timing', 'debugging', 'other')),
  add column tags text[] not null default '{}' check (cardinality(tags) <= 20 and array_position(tags, null) is null and char_length(array_to_string(tags, '')) <= 800),
  -- Taken off for a wrong answer, in quizzes with negative marking.
  add column negative_marks numeric(6, 2) not null default 0,
  -- A picture in the bucket question-images, always in the folder of a bank.
  add column image_path text check (image_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$'),
  add column image_alt text check (char_length(image_alt) <= 500),
  add constraint bank_questions_negative check (negative_marks between 0 and default_marks),
  add constraint bank_questions_image check (image_path is null or nullif(btrim(image_alt), '') is not null);
create index bank_questions_tags on public.bank_questions using gin (tags);
grant insert (subject, tags, negative_marks, image_path, image_alt), update (subject, tags, negative_marks, image_path, image_alt) on public.bank_questions to authenticated;

-- What a question said and which answer was right, each time it was changed. Attempts point here.
create table public.bank_question_versions (
  question_id    uuid not null references public.bank_questions (id) on delete cascade,
  version        integer not null check (version > 0),
  institution_id uuid not null,
  kind           text not null,
  prompt         text not null,
  body           jsonb not null,
  key            jsonb,
  image_path     text,
  image_alt      text,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default clock_timestamp(),
  primary key (question_id, version)
);
create index bank_question_versions_created_by on public.bank_question_versions (created_by);
alter table public.bank_question_versions enable row level security;
revoke all on public.bank_question_versions from anon, authenticated;
grant select on public.bank_question_versions to authenticated;
create policy "question versions: permitted staff read" on public.bank_question_versions for select to authenticated
  using (exists (select 1 from public.bank_questions q where q.id = question_id and q.bank_id in (select public.academic_question_banks(false))));

create or replace function private.academic_question_snapshot(p_question uuid) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  q public.bank_questions%rowtype;
  k jsonb := (select key from public.bank_question_keys where question_id = p_question);
  last public.bank_question_versions%rowtype;
begin
  select * into q from public.bank_questions where id = p_question for update;
  if not found then return null; end if;
  select * into last from public.bank_question_versions where question_id = p_question order by version desc limit 1;
  if last.version is not null and (last.kind, last.prompt, last.body, last.key, last.image_path, last.image_alt) is not distinct from (q.kind, q.prompt, q.body, k, q.image_path, q.image_alt) then
    return last.version;
  end if;
  insert into public.bank_question_versions (question_id, version, institution_id, kind, prompt, body, key, image_path, image_alt, created_by)
  values (q.id, coalesce(last.version, 0) + 1, q.institution_id, q.kind, q.prompt, q.body, k, q.image_path, q.image_alt, auth.uid());
  return coalesce(last.version, 0) + 1;
end
$$;
-- academic_save_question() writes the question and its key together and makes one version of both; any other way gets one per change.
create or replace function private.academic_question_changed() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('semitree.saving_question', true), '') <> 'yes' then
    perform private.academic_question_snapshot(case tg_table_name when 'bank_questions' then (to_jsonb(new) ->> 'id')::uuid else coalesce(to_jsonb(new) ->> 'question_id', to_jsonb(old) ->> 'question_id')::uuid end);
  end if;
  return null;
end
$$;
create trigger d_version after insert or update on public.bank_questions for each row execute function private.academic_question_changed();
create trigger d_version after insert or update or delete on public.bank_question_keys for each row execute function private.academic_question_changed();
do $$ begin perform private.academic_question_snapshot(id) from public.bank_questions; end $$;

-- Was: a question students had been given couldn't be changed. Now every attempt keeps the version it got, so only the kind stays.
create or replace function private.academic_question_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.kind <> old.kind and exists (select 1 from public.assessment_items i where i.question_id = old.id) then
    raise exception 'This question is in a quiz, so its type can''t change. Write a new one.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

-- ------------------------------------------------------------------ pictures of questions
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('question-images', 'question-images', false, 5242880, array['image/png', 'image/jpeg', 'image/webp']) on conflict (id) do nothing;
-- <bank id>/<random>.<ending>. At most 2,000 in one bank. One that any version of a question has stays.
create or replace function public.academic_may_write_question_image(p_path text, p_new boolean) returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  b uuid;
begin
  if p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(png|jpg|webp)$' then return false; end if;
  b := split_part(p_path, '/', 1)::uuid;
  if b not in (select public.academic_question_banks(true)) then return false; end if;
  if p_new then return (select count(*) < 2000 from storage.objects o where o.bucket_id = 'question-images' and split_part(o.name, '/', 1) = b::text); end if;
  return not exists (select 1 from public.bank_question_versions v where v.image_path = p_path);
exception when invalid_text_representation then
  return false;
end
$$;
-- Whoever has the bank sees its pictures; a student those of the questions they were given.
create or replace function public.academic_may_see_question_image(p_path text) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.academic_question_banks(false) b where b::text = split_part(p_path, '/', 1))
      or exists (select 1 from public.assessment_attempts t where t.enrolment_id in (select public.academic_my_enrolments()) and t.paper @> jsonb_build_array(jsonb_build_object('image', p_path)))
      or exists (select 1 from public.assessment_attempts t where t.enrolment_id in (select public.academic_enrolments_with('grade')) and t.paper @> jsonb_build_array(jsonb_build_object('image', p_path)))
$$;
create policy "question images: staff and who was asked read" on storage.objects for select to authenticated using (bucket_id = 'question-images' and public.academic_may_see_question_image(name));
create policy "question images: permitted staff upload" on storage.objects for insert to authenticated with check (bucket_id = 'question-images' and public.academic_may_write_question_image(name, true));
create policy "question images: permitted staff delete" on storage.objects for delete to authenticated using (bucket_id = 'question-images' and public.academic_may_write_question_image(name, false));

-- ------------------------------------------------------------------ writing a question
-- null, or what is missing before the question can be used.
create or replace function private.academic_question_problem(p_kind text, p_prompt text, p_body jsonb, p_key jsonb) returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  o jsonb := p_body -> 'options';
  a jsonb := p_key -> 'answer';
  n integer;
begin
  if nullif(btrim(p_prompt), '') is null then return 'Write the question.'; end if;
  if p_kind in ('mcq', 'multi') then
    if jsonb_typeof(o) is distinct from 'array' or jsonb_array_length(o) not between 2 and 12
       or exists (select 1 from jsonb_array_elements(o) x where jsonb_typeof(x) <> 'string' or char_length(btrim(x #>> '{}')) not between 1 and 2000) then return 'Give 2 to 12 answer choices, none of them empty.'; end if;
    n := jsonb_array_length(o);
    if (select count(distinct btrim(x #>> '{}')) from jsonb_array_elements(o) x) < n then return 'Two answer choices are the same.'; end if;
    if p_kind = 'mcq' then
      if jsonb_typeof(a) is distinct from 'number' or not exists (select 1 from generate_series(0, n - 1) i where to_jsonb(i) = a) then return 'Choose the right answer.'; end if;
    elsif jsonb_typeof(a) is distinct from 'array' or jsonb_array_length(a) = 0 or (select count(distinct x) from jsonb_array_elements(a) x) < jsonb_array_length(a)
       or exists (select 1 from jsonb_array_elements(a) x where not exists (select 1 from generate_series(0, n - 1) i where to_jsonb(i) = x)) then return 'Choose at least one right answer.'; end if;
  elsif p_kind = 'true-false' then
    if jsonb_typeof(a) is distinct from 'boolean' then return 'Choose true or false.'; end if;
  elsif p_kind = 'calculation' then
    if jsonb_typeof(a) is distinct from 'number' then return 'Enter the right number.'; end if;
    if p_key ? 'tolerance' and (jsonb_typeof(p_key -> 'tolerance') <> 'number' or (p_key ->> 'tolerance')::numeric < 0) then return 'The tolerance is a number, 0 or more.'; end if;
  elsif p_kind = 'blanks' then
    if jsonb_typeof(a) is distinct from 'array' or jsonb_array_length(a) not between 1 and 20
       or exists (select 1 from jsonb_array_elements(a) x where case when jsonb_typeof(x) <> 'array' then true when jsonb_array_length(x) = 0 then true
                                                                    else exists (select 1 from jsonb_array_elements(x) y where jsonb_typeof(y) <> 'string' or btrim(y #>> '{}') = '') end) then
      return 'Give at least one accepted answer for each blank, and 20 blanks at most.'; end if;
    if (p_body ->> 'blanks')::integer is distinct from jsonb_array_length(a) then return 'The number of blanks doesn''t match the answers.'; end if;
  elsif p_kind = 'output' then
    if jsonb_typeof(a) is distinct from 'string' or btrim(a #>> '{}', E' \n\r\t') = '' then return 'Enter what the code prints.'; end if;
    if nullif(btrim(p_body ->> 'code'), '') is null then return 'Add the code to read.'; end if;
  elsif p_kind = 'error-line' then
    if nullif(btrim(p_body ->> 'code'), '') is null then return 'Add the code to read.'; end if;
    n := cardinality(string_to_array(p_body ->> 'code', chr(10)));
    if jsonb_typeof(a) is distinct from 'array' or jsonb_array_length(a) not between 1 and 50 or exists (select 1 from jsonb_array_elements(a) x where not exists (select 1 from generate_series(1, n) i where to_jsonb(i) = x)) then
      return 'Enter the number of the line with the mistake.'; end if;
  elsif p_kind = 'text' then
    if p_key ? 'accepted' and (jsonb_typeof(p_key -> 'accepted') <> 'array' or exists (select 1 from jsonb_array_elements(p_key -> 'accepted') x where jsonb_typeof(x) <> 'string' or btrim(x #>> '{}') = '')) then
      return 'An accepted answer is empty.'; end if;
  elsif p_kind not in ('code', 'testbench') then
    return case when p_key ? 'answer' then null else 'This question has no answer key.' end;
  end if;
  return null;
exception when others then
  return 'This question isn''t complete.';
end
$$;

-- Adds a question (p_question null) or changes one, with its answer key, in one step. Returns its id and version.
create or replace function public.academic_save_question(p_bank uuid, p_question uuid, p_data jsonb) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  q public.bank_questions%rowtype;
  v_kind text := p_data ->> 'kind';
  v_body jsonb;
  v_key jsonb;
  v_status text := coalesce(p_data ->> 'status', 'active');
  v_image text := nullif(p_data ->> 'image_path', '');
  problem text;
  n integer;
begin
  if p_bank is null or p_bank not in (select public.academic_question_banks(true)) then perform private.academic_denied(); end if;
  if p_question is not null then
    select * into q from public.bank_questions where id = p_question for update;
    if not found or q.bank_id not in (select public.academic_question_banks(true)) then perform private.academic_denied(); end if;
    if q.institution_id <> (select b.institution_id from public.question_banks b where b.id = p_bank) then perform private.academic_denied(); end if;
  end if;
  if v_kind is null or v_kind not in ('mcq', 'multi', 'true-false', 'blanks', 'calculation', 'text', 'output', 'error-line', 'code', 'testbench') then
    raise exception 'Choose the type of the question.' using errcode = 'check_violation';
  end if;
  if pg_column_size(p_data) > 200000 then raise exception 'This question is too long.' using errcode = 'check_violation'; end if;
  -- Only what belongs to the kind is kept, so that an answer can't end up in the part students get.
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into v_body from jsonb_each(coalesce(p_data -> 'body', '{}')) e
   where jsonb_typeof(e.value) <> 'null' and (e.key in ('code', 'language') or (v_kind in ('mcq', 'multi') and e.key in ('options', 'keep_order')) or (v_kind in ('multi', 'blanks') and e.key = 'partial')
         or (v_kind = 'calculation' and e.key = 'unit'));
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into v_key from jsonb_each(coalesce(p_data -> 'key', '{}')) e
   where jsonb_typeof(e.value) <> 'null' and (e.key in ('answer', 'explanation') or (v_kind = 'calculation' and e.key = 'tolerance') or (v_kind = 'text' and e.key = 'accepted') or (v_kind in ('blanks', 'text') and e.key = 'case_sensitive'));
  if v_kind = 'blanks' and jsonb_typeof(v_key -> 'answer') = 'array' then v_body := v_body || jsonb_build_object('blanks', jsonb_array_length(v_key -> 'answer')); end if;
  if v_kind in ('text', 'code', 'testbench') and not v_key ? 'answer' then v_key := v_key || '{"answer": ""}'; end if;
  problem := private.academic_question_problem(v_kind, p_data ->> 'prompt', v_body, v_key);
  if problem is not null and (v_status <> 'draft' or nullif(btrim(p_data ->> 'prompt'), '') is null) then raise exception '%', problem using errcode = 'check_violation'; end if;
  if v_image is not null and v_image is distinct from q.image_path then
    if split_part(v_image, '/', 1) <> p_bank::text or not exists (select 1 from storage.objects o where o.bucket_id = 'question-images' and o.name = v_image) then
      raise exception 'The picture isn''t there. Upload it again.' using errcode = 'check_violation';
    end if;
  end if;
  perform set_config('semitree.saving_question', 'yes', true);
  if q.id is null then
    insert into public.bank_questions (bank_id, kind, prompt, body, status) values (p_bank, v_kind, p_data ->> 'prompt', v_body, 'draft') returning * into q;
  end if;
  update public.bank_questions set
      bank_id = p_bank, kind = v_kind, prompt = btrim(p_data ->> 'prompt'), body = v_body, status = v_status,
      subject = coalesce(p_data ->> 'subject', 'other'), topic = nullif(btrim(p_data ->> 'topic'), ''), difficulty = nullif(p_data ->> 'difficulty', ''),
      tags = (select coalesce(array_agg(distinct lower(btrim(t))), '{}') from jsonb_array_elements_text(coalesce(p_data -> 'tags', '[]')) t where btrim(t) <> ''),
      default_marks = coalesce((p_data ->> 'default_marks')::numeric, 1), negative_marks = coalesce((p_data ->> 'negative_marks')::numeric, 0),
      image_path = v_image, image_alt = case when v_image is not null then btrim(p_data ->> 'image_alt') end
   where id = q.id;
  if v_key ? 'answer' then
    insert into public.bank_question_keys (question_id, key) values (q.id, v_key) on conflict (question_id) do update set key = excluded.key where public.bank_question_keys.key <> excluded.key;
  else
    delete from public.bank_question_keys where question_id = q.id;
  end if;
  perform set_config('semitree.saving_question', '', true);
  n := private.academic_question_snapshot(q.id);
  return jsonb_build_object('id', q.id, 'version', n);
end
$$;

-- ------------------------------------------------------------------ quizzes
alter table public.assessments
  add column description text not null default '' check (char_length(description) <= 2000),
  add column passing_marks numeric(8, 2) check (passing_marks >= 0),
  add column shuffle_options boolean not null default false,
  add column negative_marking boolean not null default false,
  -- When: manual (a teacher presses the button), immediately (for each attempt when it is handed in), after_close, or on_date (release_at).
  add column release_mode text not null default 'manual' check (release_mode in ('manual', 'immediately', 'after_close', 'on_date')),
  add column release_at timestamptz,
  -- How much, each with everything before it: the score; right or wrong for each question; the right answers; the explanations; and a
  -- full report with the class average. Right answers also wait until the student has no attempt left or the quiz is closed.
  add column release_level text not null default 'correctness' check (release_level in ('score', 'correctness', 'answers', 'explanations', 'full')),
  add column version integer not null default 1 check (version > 0),
  add column published_at timestamptz,
  drop constraint assessments_status_check,
  add constraint assessments_status_check check (status in ('draft', 'scheduled', 'published', 'closed', 'archived')),
  add constraint assessments_scheduled check (status <> 'scheduled' or opens_at is not null),
  add constraint assessments_release check ((release_mode = 'on_date') <= (release_at is not null or status = 'draft'));
update public.assessments set published_at = updated_at where status <> 'draft';
grant insert (description, passing_marks, shuffle_options, negative_marking, release_mode, release_at, release_level),
      update (description, passing_marks, shuffle_options, negative_marking, release_mode, release_at, release_level) on public.assessments to authenticated;
alter table public.assessment_items add column negative_marks numeric(6, 2) not null default 0, add constraint assessment_items_negative check (negative_marks between 0 and marks);
grant insert (negative_marks), update (negative_marks) on public.assessment_items to authenticated;

-- "5 questions about counters from this bank": drawn for each attempt, without repeating one.
create table public.assessment_pools (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  assessment_id  uuid not null,
  bank_id        uuid not null,
  pick           integer not null check (pick between 1 and 200),
  marks          numeric(6, 2) not null default 1 check (marks > 0 and marks <= 1000),
  negative_marks numeric(6, 2) not null default 0,
  position       integer not null default 0 check (position between 0 and 10000),
  -- Empty: any.
  subject        text check (char_length(subject) <= 60),
  topic          text check (char_length(topic) <= 100),
  difficulty     text check (difficulty in ('beginner', 'intermediate', 'advanced')),
  kind           text check (char_length(kind) <= 40),
  tag            text check (char_length(tag) <= 100),
  created_at     timestamptz not null default now(),
  foreign key (institution_id, assessment_id) references public.assessments (institution_id, id) on delete cascade,
  foreign key (institution_id, bank_id) references public.question_banks (institution_id, id),
  constraint assessment_pools_negative check (negative_marks between 0 and marks)
);
create index assessment_pools_assessment on public.assessment_pools (assessment_id);
create index assessment_pools_bank on public.assessment_pools (bank_id);
alter table public.assessment_pools enable row level security;
revoke all on public.assessment_pools from anon, authenticated;
grant select, delete on public.assessment_pools to authenticated;
grant insert (id, institution_id, assessment_id, bank_id, pick, marks, negative_marks, position, subject, topic, difficulty, kind, tag), update (position) on public.assessment_pools to authenticated;
create policy "pools: permitted staff read" on public.assessment_pools for select to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
create policy "pools: permitted staff add" on public.assessment_pools for insert to authenticated
  with check (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')) and bank_id in (select public.academic_question_banks(false)));
create policy "pools: permitted staff update" on public.assessment_pools for update to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')))
  with check (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
create policy "pools: permitted staff delete" on public.assessment_pools for delete to authenticated
  using (exists (select 1 from public.assessments a where a.id = assessment_id and public.academic_can(a.course_id, a.section_id, 'manage_activities')));
create trigger zz_rate_limit before insert on public.assessment_pools for each row execute function private.rate_limit_insert('3000', '3600');

-- The questions a draw can choose from: in use, and complete.
create or replace function private.academic_pool_questions(p public.assessment_pools) returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select q.id from public.bank_questions q left join public.bank_question_keys k on k.question_id = q.id
   where q.bank_id = p.bank_id and q.status = 'active' and (p.subject is null or q.subject = p.subject) and (p.topic is null or lower(q.topic) = lower(p.topic))
     and (p.difficulty is null or q.difficulty = p.difficulty) and (p.kind is null or q.kind = p.kind) and (p.tag is null or lower(p.tag) = any (q.tags))
     and (k.question_id is not null or q.kind in ('text', 'code', 'testbench'))
$$;
create or replace function private.academic_quiz_total(p_assessment uuid) returns numeric
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select sum(marks) from public.assessment_items where assessment_id = p_assessment), 0) + coalesce((select sum(pick * marks) from public.assessment_pools where assessment_id = p_assessment), 0)
$$;
create or replace function private.academic_quiz_size(p_assessment uuid) returns integer
language sql stable security definer
set search_path = ''
as $$
  select ((select count(*) from public.assessment_items where assessment_id = p_assessment) + coalesce((select sum(pick) from public.assessment_pools where assessment_id = p_assessment), 0))::integer
$$;

-- null, or why this quiz can't be published. For draws it counts with the worst case, so that no student is ever short of a question.
create or replace function private.academic_quiz_problem(a public.assessments) returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  p record;
  earlier uuid[] := '{}';
  ids uuid[];
  fixed uuid[] := (select coalesce(array_agg(question_id), '{}') from public.assessment_items where assessment_id = a.id);
  taken integer;
  bad text;
  seen jsonb := '[]';
  e jsonb;
begin
  if private.academic_quiz_size(a.id) = 0 then return 'Add at least one question before you publish.'; end if;
  if private.academic_quiz_size(a.id) > 300 then return 'A quiz can have 300 questions at most.'; end if;
  select left(q.prompt, 80) into bad from public.assessment_items i join public.bank_questions q on q.id = i.question_id left join public.bank_question_keys k on k.question_id = q.id
   where i.assessment_id = a.id and (q.status = 'draft' or private.academic_question_problem(q.kind, q.prompt, q.body, coalesce(k.key, '{}')) is not null) limit 1;
  if bad is not null then return format('This question isn''t finished: %s.', rtrim(bad, '.')); end if;
  for p in select x as pool, (select count(*) from private.academic_pool_questions(x)) as n from public.assessment_pools x where x.assessment_id = a.id order by n, x.id loop
    ids := array(select q from private.academic_pool_questions(p.pool) q where q <> all (fixed));
    taken := 0;
    for e in select * from jsonb_array_elements(seen) loop
      taken := taken + least((e ->> 'pick')::integer, (select count(*) from jsonb_array_elements_text(e -> 'ids') x where x::uuid = any (ids))::integer);
    end loop;
    if cardinality(ids) - taken < (p.pool).pick then
      return format('There aren''t enough questions to draw %s from: %s left.', (p.pool).pick, greatest(cardinality(ids) - taken, 0));
    end if;
    seen := seen || jsonb_build_object('pick', (p.pool).pick, 'ids', to_jsonb(ids));
  end loop;
  if a.passing_marks > private.academic_quiz_total(a.id) then return 'The passing marks are more than the total.'; end if;
  if a.closes_at <= now() then return 'The end is already over, so nobody could take this quiz.'; end if;
  if a.release_mode = 'after_close' and a.closes_at is null then return 'Results come out after the end, so the quiz needs an end.'; end if;
  if a.release_mode = 'on_date' and (a.release_at is null or a.release_at < a.closes_at) then return 'Results can''t come out before the quiz ends. Choose a later date.'; end if;
  return null;
end
$$;

create or replace function private.academic_assessment_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  problem text;
  live constant text[] := array['scheduled', 'published'];
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then new.published_at := now(); end if;
    return new;
  end if;
  if (new.status = 'draft' and old.status <> 'draft') or (new.section_id is distinct from old.section_id and new.section_id is not null) then
    if exists (select 1 from public.assessment_attempts t where t.assessment_id = old.id) then
      raise exception 'Students have already started this quiz, so it can''t go back to a draft or move to one section.' using errcode = 'check_violation';
    end if;
  end if;
  if new.status = any (live) and (old.status <> all (live) or (new.closes_at, new.release_mode, new.release_at, new.passing_marks) is distinct from (old.closes_at, old.release_mode, old.release_at, old.passing_marks)) then
    problem := private.academic_quiz_problem(new);
    if problem is not null then raise exception '%', problem using errcode = 'check_violation'; end if;
  end if;
  if new.status <> 'draft' and new.published_at is null then new.published_at := now(); end if;
  if old.published_at is not null and (new.title, new.description, new.instructions, new.duration_minutes, new.opens_at, new.closes_at, new.max_attempts, new.passing_marks, new.shuffle_questions, new.shuffle_options, new.negative_marking)
       is distinct from (old.title, old.description, old.instructions, old.duration_minutes, old.opens_at, old.closes_at, old.max_attempts, old.passing_marks, old.shuffle_questions, old.shuffle_options, old.negative_marking) then
    new.version := old.version + 1;
  end if;
  return new;
end
$$;
create trigger b_guard before insert or update on public.assessments for each row execute function private.academic_assessment_guard();

create trigger b_guard before insert or update or delete on public.assessment_pools for each row execute function private.academic_items_guard();
create trigger a_scope before insert on public.assessment_pools for each row execute function private.academic_scope_from_parent();
-- As in migration 28, with negative marks.
create or replace function private.academic_items_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  a uuid := case when tg_op = 'DELETE' then old.assessment_id else new.assessment_id end;
begin
  if (tg_op <> 'UPDATE' or (new.marks, new.negative_marks) is distinct from (old.marks, old.negative_marks)) and exists (select 1 from public.assessment_attempts t where t.assessment_id = a) then
    raise exception 'Students have already started this paper, so its questions and marks can''t change.' using errcode = 'check_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

-- ------------------------------------------------------------------ attempts
alter table public.assessment_attempts
  add column assessment_version integer not null default 1,
  -- "Mark for review", by the student.
  add column flagged uuid[] not null default '{}' check (cardinality(flagged) <= 300);
-- Negative marks. The total of an attempt is never below 0.
alter table public.assessment_marks drop constraint assessment_marks_marks_check, add constraint assessment_marks_marks_check check (marks >= - max_marks);

-- The answer keys as they were when the attempt started, in the order of answers this student got:
-- { "<question>": { "version", "key", "order"? } }. No right through the API for anybody.
create table private.attempt_keys (
  attempt_id uuid primary key references public.assessment_attempts (id) on delete cascade,
  keys       jsonb not null check (jsonb_typeof(keys) = 'object')
);
alter table private.attempt_keys enable row level security;
revoke all on private.attempt_keys from public, anon, authenticated;

-- What an attempt came to. Apart from the attempt, because a student may read that one before the marks are released.
create table public.assessment_results (
  attempt_id    uuid primary key,
  enrolment_id  uuid not null,
  assessment_id uuid not null references public.assessments (id),
  score         numeric(8, 2) not null check (score >= 0),
  total_marks   numeric(8, 2) not null check (total_marks >= 0),
  correct       integer not null,
  partly        integer not null,
  incorrect     integer not null,
  unanswered    integer not null,
  -- Answers that wait for a teacher.
  waiting       integer not null,
  seconds       integer not null,
  updated_at    timestamptz not null default now(),
  foreign key (attempt_id, enrolment_id) references public.assessment_attempts (id, enrolment_id)
);
create index assessment_results_assessment on public.assessment_results (assessment_id);
create index assessment_results_enrolment on public.assessment_results (enrolment_id);
alter table public.assessment_results enable row level security;
revoke all on public.assessment_results from anon, authenticated;
grant select on public.assessment_results to authenticated;
create policy "results: markers read" on public.assessment_results for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));

-- Marks for single questions say which were right, so they need more than the release of the score.
drop policy "marks: own, once released" on public.assessment_marks;
create policy "marks: own, once released" on public.assessment_marks for select to authenticated
  using (enrolment_id in (select public.academic_my_enrolments())
         and assessment_id in (select g.assessment_id from public.grade_items g join public.assessments a on a.id = g.assessment_id where a.release_level <> 'score' and g.id in (select public.academic_released_items())));
drop policy "assessments: students read published ones" on public.assessments;
create policy "assessments: students read published ones" on public.assessments for select to authenticated
  using (status in ('scheduled', 'published', 'closed') and course_id in (select public.academic_my_courses()) and (section_id is null or section_id in (select public.academic_my_sections())));

-- Is there an answer at all? Empty text, no option and only empty blanks are none.
create or replace function private.academic_answered(r jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select case jsonb_typeof(r) when 'string' then btrim(r #>> '{}', E' \n\r\t') <> ''
                              when 'array' then exists (select 1 from jsonb_array_elements(r) x where private.academic_answered(x))
                              when 'object' then r <> '{}'::jsonb
                              when 'number' then true when 'boolean' then true else false end
$$;
create or replace function private.academic_same_text(a text, b text, p_case boolean) returns boolean
language sql immutable
set search_path = ''
as $$
  select case when p_case then x = y else lower(x) = lower(y) end
    from (select regexp_replace(btrim(a, E' \n\r\t'), '\s+', ' ', 'g') as x, regexp_replace(btrim(b, E' \n\r\t'), '\s+', ' ', 'g') as y) t
$$;
-- Printed text without what nobody sees: spaces at the end of lines, and empty lines at the end.
create or replace function private.academic_printed(t text) returns text
language sql immutable
set search_path = ''
as $$ select rtrim(regexp_replace(replace(t, chr(13), ''), '[ \t]+(\n|$)', '\1', 'g'), E'\n') $$;

-- How much of an answer is right, 0 to 1. null: a teacher has to look at it.
create or replace function private.academic_grade(p_kind text, p_body jsonb, p_key jsonb, r jsonb) returns numeric
language plpgsql immutable
set search_path = ''
as $$
declare
  a jsonb := p_key -> 'answer';
  exact boolean := coalesce((p_key ->> 'case_sensitive')::boolean, false);
  partial boolean := coalesce((p_body ->> 'partial')::boolean, false);
  n integer;
  hits integer;
  wrong integer;
begin
  if not private.academic_answered(r) then return 0; end if;
  if p_kind in ('code', 'testbench') or a is null then return null; end if;
  case p_kind
    when 'text' then
      if jsonb_typeof(r) = 'string' and exists (select 1 from jsonb_array_elements_text(coalesce(p_key -> 'accepted', '[]')) x where private.academic_same_text(x, r #>> '{}', exact)) then return 1; end if;
      return null;
    when 'multi' then
      if jsonb_typeof(r) <> 'array' then return 0; end if;
      n := jsonb_array_length(a);
      select count(*) filter (where a @> jsonb_build_array(x)), count(*) filter (where not a @> jsonb_build_array(x)) into hits, wrong from (select distinct x from jsonb_array_elements(r) x) t;
      if hits = n and wrong = 0 then return 1; end if;
      return case when partial then greatest(hits - wrong, 0)::numeric / n else 0 end;
    when 'blanks' then
      if jsonb_typeof(r) <> 'array' then return 0; end if;
      n := jsonb_array_length(a);
      select count(*) into hits from generate_series(0, n - 1) i where jsonb_typeof(r -> i) = 'string' and exists (select 1 from jsonb_array_elements_text(a -> i) x where private.academic_same_text(x, r ->> i, exact));
      if hits = n then return 1; end if;
      return case when partial then hits::numeric / n else 0 end;
    when 'output' then
      return case when jsonb_typeof(r) = 'string' and private.academic_printed(r #>> '{}') = private.academic_printed(a #>> '{}') then 1 else 0 end;
    when 'error-line' then
      return case when jsonb_typeof(r) = 'number' and a @> jsonb_build_array(r) then 1 else 0 end;
    else
      return case when public.grade_response(p_key || jsonb_build_object('kind', p_kind), r) then 1 else 0 end;
  end case;
end
$$;

-- The gradebook column is worth the questions and the draws together.
create or replace function private.academic_sync_grade_item() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'assignments' then
    insert into public.grade_items (institution_id, course_id, section_id, assignment_id, title, max_marks)
    values (new.institution_id, new.course_id, new.section_id, new.id, new.title, new.max_marks)
    on conflict (assignment_id) do update set title = excluded.title, section_id = excluded.section_id, max_marks = excluded.max_marks;
  elsif tg_table_name = 'assessments' then
    insert into public.grade_items (institution_id, course_id, section_id, assessment_id, title, max_marks)
    values (new.institution_id, new.course_id, new.section_id, new.id, new.title, 0)
    on conflict (assessment_id) do update set title = excluded.title, section_id = excluded.section_id;
  else
    update public.grade_items g set max_marks = private.academic_quiz_total(g.assessment_id)
     where g.assessment_id = case when tg_op = 'DELETE' then old.assessment_id else new.assessment_id end;
  end if;
  return null;
end
$$;
create trigger c_grade_item after insert or update or delete on public.assessment_pools for each row execute function private.academic_sync_grade_item();

-- The gradebook entry of one student for one paper: the best attempt. An entry a teacher typed in is left alone.
create or replace function private.academic_refresh_grade(p_assessment uuid, p_enrolment uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.grade_items%rowtype;
  best numeric;
  open_items boolean;
begin
  select * into g from public.grade_items where assessment_id = p_assessment;
  select max(r.score), bool_or(r.waiting > 0) into best, open_items from public.assessment_results r where r.assessment_id = p_assessment and r.enrolment_id = p_enrolment;
  if best is null then return; end if;
  insert into public.grade_entries as x (institution_id, course_id, grade_item_id, enrolment_id, marks, status, source)
  values (g.institution_id, g.course_id, g.id, p_enrolment, best, case when open_items then 'provisional' else 'final' end, 'automatic')
  on conflict (grade_item_id, enrolment_id) do update set marks = excluded.marks, status = excluded.status, graded_at = now() where x.source = 'automatic';
end
$$;

-- Adds up a handed-in attempt and passes it on to the gradebook.
create or replace function private.academic_total_attempt(p_attempt uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
begin
  select * into t from public.assessment_attempts where id = p_attempt and status = 'submitted';
  if not found then return; end if;
  insert into public.assessment_results as r (attempt_id, enrolment_id, assessment_id, score, total_marks, correct, partly, incorrect, unanswered, waiting, seconds)
  select t.id, t.enrolment_id, t.assessment_id, greatest(coalesce(sum(m.marks), 0), 0), sum((i ->> 'marks')::numeric),
         count(*) filter (where s.answered and m.marks >= m.max_marks), count(*) filter (where s.answered and m.marks > 0 and m.marks < m.max_marks), count(*) filter (where s.answered and m.marks <= 0),
         count(*) filter (where not s.answered), count(*) filter (where s.answered and m.marks is null),
         greatest(0, extract(epoch from t.submitted_at - t.started_at))::integer
    from jsonb_array_elements(t.paper) i
    left join public.assessment_answers a on a.attempt_id = t.id and a.question_id = (i ->> 'question_id')::uuid
    left join public.assessment_marks m on m.attempt_id = t.id and m.question_id = (i ->> 'question_id')::uuid
    cross join lateral (select coalesce(private.academic_answered(a.response), false) as answered) s
  on conflict (attempt_id) do update set score = excluded.score, total_marks = excluded.total_marks, correct = excluded.correct, partly = excluded.partly, incorrect = excluded.incorrect,
     unanswered = excluded.unanswered, waiting = excluded.waiting, updated_at = now();
  perform private.academic_refresh_grade(t.assessment_id, t.enrolment_id);
end
$$;

-- Marks by itself what can be. p_question: only this one, again, leaving what a teacher marked.
create or replace function private.academic_mark_attempt(p_attempt uuid, p_question uuid default null) returns void
language sql security definer
set search_path = ''
as $$
  insert into public.assessment_marks as m (attempt_id, enrolment_id, assessment_id, question_id, marks, max_marks, source)
  select t.id, t.enrolment_id, t.assessment_id, (i ->> 'question_id')::uuid,
         case when g.part = 0 and private.academic_answered(r.response) then - coalesce((i ->> 'negative')::numeric, 0) else round(g.part * (i ->> 'marks')::numeric, 2) end, (i ->> 'marks')::numeric, 'automatic'
    from public.assessment_attempts t
    cross join lateral jsonb_array_elements(t.paper) i
    left join private.attempt_keys s on s.attempt_id = t.id
    left join public.bank_question_keys k on k.question_id = (i ->> 'question_id')::uuid
    left join public.assessment_answers r on r.attempt_id = t.id and r.question_id = (i ->> 'question_id')::uuid
    -- Attempts from before migration 33 have no copy of the keys.
    cross join lateral (select private.academic_grade(i ->> 'kind', i -> 'body', case when s.attempt_id is not null then s.keys -> (i ->> 'question_id') -> 'key' else k.key end, r.response) as part) g
   where t.id = p_attempt and g.part is not null and (p_question is null or i ->> 'question_id' = p_question::text)
  on conflict (attempt_id, question_id) do update set marks = excluded.marks, marked_at = now() where m.source = 'automatic'
$$;

create or replace function private.academic_finish_attempt(p_attempt uuid) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessment_attempts%rowtype;
begin
  select * into a from public.assessment_attempts where id = p_attempt for update;
  if a.status <> 'in_progress' then return; end if;
  update public.assessment_attempts set status = 'submitted', submitted_at = least(clock_timestamp(), coalesce(deadline_at, 'infinity'::timestamptz)) where id = a.id;
  perform private.academic_mark_attempt(a.id);
  perform private.academic_total_attempt(a.id);
end
$$;
do $$ begin perform private.academic_total_attempt(id) from public.assessment_attempts where status = 'submitted'; end $$;

-- Nobody has to come back for an attempt to end: whoever looks at the quiz next closes the ones whose time is up, as of their deadline.
create or replace function private.academic_close_expired(p_assessment uuid, p_enrolments uuid[] default null) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.academic_finish_attempt(t.id) from public.assessment_attempts t
    where t.status = 'in_progress' and t.deadline_at + interval '15 seconds' < clock_timestamp() and (p_assessment is null or t.assessment_id = p_assessment) and (p_enrolments is null or t.enrolment_id = any (p_enrolments));
end
$$;

create or replace function private.academic_attempt_json(p_attempt uuid) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_build_object('attempt_id', t.id, 'assessment_id', t.assessment_id, 'attempt_number', t.attempt_number, 'status', t.status, 'started_at', t.started_at,
                            'deadline_at', t.deadline_at, 'submitted_at', t.submitted_at, 'server_time', clock_timestamp(), 'paper', t.paper, 'flagged', to_jsonb(t.flagged),
                            'answers', (select coalesce(jsonb_object_agg(r.question_id, r.response), '{}'::jsonb) from public.assessment_answers r where r.attempt_id = t.id))
    from public.assessment_attempts t where t.id = p_attempt
$$;

-- An answer key in another order of the options: p_order has, for each place, the number of the option that is there now.
create or replace function private.academic_reorder_key(p_key jsonb, p_order jsonb) returns jsonb
language sql immutable
set search_path = ''
as $$
  select case when p_order is null or p_key -> 'answer' is null then p_key
    when jsonb_typeof(p_key -> 'answer') = 'array' then p_key || jsonb_build_object('answer', (select coalesce(jsonb_agg(o.i - 1 order by o.i), '[]') from jsonb_array_elements(p_order) with ordinality o (x, i) where p_key -> 'answer' @> jsonb_build_array(o.x)))
    else p_key || jsonb_build_object('answer', (select o.i - 1 from jsonb_array_elements(p_order) with ordinality o (x, i) where o.x = p_key -> 'answer')) end
$$;

-- Starts a quiz or exam, or carries on with the open attempt. This is the only way a student gets the questions.
-- (_impl: the public function of the same name counts how often it is called.)
create or replace function private.academic_start_attempt_impl(p_assessment uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype;
  e public.course_enrolments%rowtype;
  t public.assessment_attempts%rowtype;
  v public.bank_question_versions%rowtype;
  p public.assessment_pools%rowtype;
  n integer;
  used uuid[];
  got uuid[];
  -- [{ "q", "marks", "negative", "at" }]
  chosen jsonb;
  c jsonb;
  b jsonb;
  ord jsonb;
  questions jsonb := '[]';
  keys jsonb := '{}';
  started timestamptz := clock_timestamp();
begin
  select * into a from public.assessments where id = p_assessment and status in ('scheduled', 'published', 'closed');
  select * into e from private.academic_my_enrolment_rows() x where x.course_id = a.course_id and x.status = 'active' and (a.section_id is null or x.section_id = a.section_id);
  if a.id is null or e.id is null then perform private.academic_denied(); end if;
  -- One start at a time per student (two tabs).
  perform 1 from public.course_enrolments where id = e.id for update;
  select * into t from public.assessment_attempts where assessment_id = a.id and enrolment_id = e.id and status = 'in_progress';
  if found then
    if t.deadline_at is null or started <= t.deadline_at then return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', true); end if;
    perform private.academic_finish_attempt(t.id);
    -- Returned, not raised, so that closing it isn't undone.
    return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', false);
  end if;
  if a.status = 'closed' or started < coalesce(a.opens_at, '-infinity'::timestamptz) or started >= coalesce(a.closes_at, 'infinity'::timestamptz)
     or not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then
    raise exception 'This isn''t open now.' using errcode = 'check_violation';
  end if;
  select count(*) into n from public.assessment_attempts where assessment_id = a.id and enrolment_id = e.id;
  if n >= a.max_attempts then raise exception 'You have no attempts left.' using errcode = 'check_violation'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('q', i.question_id, 'marks', i.marks, 'negative', i.negative_marks, 'at', i.position) order by i.position, i.id), '[]'), coalesce(array_agg(i.question_id), '{}')
    into chosen, used from public.assessment_items i where i.assessment_id = a.id;
  -- The draws with the smallest choice first, as academic_quiz_problem() counted.
  for p in select x.* from public.assessment_pools x where x.assessment_id = a.id order by (select count(*) from private.academic_pool_questions(x)), x.id loop
    got := array(select q from private.academic_pool_questions(p) q where q <> all (used) order by random() limit p.pick);
    if cardinality(got) < p.pick then raise exception 'This quiz has too few questions at the moment. Tell your teacher.' using errcode = 'check_violation'; end if;
    used := used || got;
    chosen := chosen || (select jsonb_agg(jsonb_build_object('q', q, 'marks', p.marks, 'negative', p.negative_marks, 'at', p.position)) from unnest(got) q);
  end loop;
  if chosen = '[]' then raise exception 'This paper has no questions yet.' using errcode = 'check_violation'; end if;
  for c in select x from jsonb_array_elements(chosen) with ordinality o (x, i) order by case when a.shuffle_questions then random() else 0 end, (x ->> 'at')::integer, i loop
    select * into v from public.bank_question_versions where question_id = (c ->> 'q')::uuid order by version desc limit 1;
    b := v.body - 'keep_order';
    ord := null;
    if a.shuffle_options and v.kind in ('mcq', 'multi') and not coalesce((v.body ->> 'keep_order')::boolean, false) then
      select jsonb_agg(i order by random()) into ord from generate_series(0, jsonb_array_length(b -> 'options') - 1) i;
      b := b || jsonb_build_object('options', (select jsonb_agg(v.body -> 'options' -> (o.x #>> '{}')::integer order by o.i) from jsonb_array_elements(ord) with ordinality o (x, i)));
    end if;
    questions := questions || jsonb_build_object('question_id', v.question_id, 'version', v.version, 'kind', v.kind, 'prompt', v.prompt, 'body', b, 'marks', c -> 'marks',
                                                 'negative', case when a.negative_marking and v.kind not in ('text', 'code', 'testbench') then c -> 'negative' else '0' end, 'image', v.image_path, 'image_alt', v.image_alt);
    keys := keys || jsonb_build_object(v.question_id::text, jsonb_build_object('version', v.version, 'key', private.academic_reorder_key(v.key, ord), 'order', ord));
  end loop;
  insert into public.assessment_attempts (institution_id, course_id, assessment_id, enrolment_id, attempt_number, started_at, deadline_at, paper, assessment_version)
  values (a.institution_id, a.course_id, a.id, e.id, n + 1, started, least(started + make_interval(mins => a.duration_minutes), a.closes_at), questions, a.version)
  returning * into t;
  insert into private.attempt_keys (attempt_id, keys) values (t.id, keys);
  return private.academic_attempt_json(t.id) || jsonb_build_object('resumed', false);
end
$$;

-- "Mark for review": the questions the student wants to come back to.
create or replace function public.academic_flag_questions(p_attempt uuid, p_questions uuid[]) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype := private.academic_own_attempt(p_attempt);
begin
  if t.status <> 'in_progress' then return; end if;
  update public.assessment_attempts
     set flagged = array(select (i ->> 'question_id')::uuid from jsonb_array_elements(t.paper) i where (i ->> 'question_id')::uuid = any (p_questions)) where id = t.id;
end
$$;

-- ------------------------------------------------------------------ closing and releasing
-- After a change of the quiz: open attempts get the new time limit; closing it ends them, with the answers saved so far; and the
-- release of the results follows the settings. Right answers can't come out while somebody still works on a quiz that has ended.
create or replace function private.academic_assessment_changed() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  ended constant text[] := array['closed', 'archived'];
begin
  if tg_op = 'UPDATE' then
    if new.status = any (ended) and old.status <> all (ended) then
      perform private.academic_finish_attempt(t.id) from public.assessment_attempts t where t.assessment_id = new.id and t.status = 'in_progress';
    elsif (new.duration_minutes, new.closes_at) is distinct from (old.duration_minutes, old.closes_at) then
      update public.assessment_attempts t set deadline_at = least(t.started_at + make_interval(mins => new.duration_minutes), new.closes_at) where t.assessment_id = new.id and t.status = 'in_progress';
    end if;
    if (new.release_mode, new.release_at, new.closes_at, new.status) is not distinct from (old.release_mode, old.release_at, old.closes_at, old.status) then return null; end if;
  end if;
  if new.release_mode = 'manual' then
    -- A date that is still ahead came from the settings before; a release that happened stays.
    if tg_op = 'UPDATE' and old.release_mode <> 'manual' then update public.grade_items set released_at = null where assessment_id = new.id and released_at > now(); end if;
    return null;
  end if;
  update public.grade_items g set released_at = case
      when new.status = 'draft' then null
      when new.release_mode = 'immediately' then coalesce(least(g.released_at, now()), now())
      when new.release_mode = 'on_date' then new.release_at
      when new.status = any (ended) then least(new.closes_at, now())
      else new.closes_at end
   where g.assessment_id = new.id;
  return null;
end
$$;
create trigger d_changed after insert or update on public.assessments for each row execute function private.academic_assessment_changed();

-- Pressing "release" before the date that is set means now.
create or replace function public.academic_release_grades(p_grade_item uuid, p_released boolean default true) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  g public.grade_items%rowtype;
begin
  select * into g from public.grade_items where id = p_grade_item for update;
  if not found or not public.academic_can(g.course_id, g.section_id, 'release_grades') then perform private.academic_denied(); end if;
  update public.grade_items set released_at = case when p_released then least(coalesce(released_at, now()), now()) end where id = g.id;
end
$$;

-- ------------------------------------------------------------------ writing a quiz
-- Saves a quiz with its questions and draws in one step, as the caller: Row Level Security decides whether they may, and whether they may
-- use those questions. p_data has the columns, "items": [{ "question_id", "marks", "negative_marks", "position" }] and "pools".
create or replace function public.academic_save_quiz(p_course uuid, p_quiz uuid, p_data jsonb) returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  id_ uuid := p_quiz;
  want text := coalesce(p_data ->> 'status', 'draft');
  d public.assessments;
begin
  d := jsonb_populate_record(null::public.assessments, p_data - 'items' - 'pools');
  if id_ is null then
    insert into public.assessments (course_id, institution_id, section_id, kind, title) values (p_course, null, d.section_id, 'quiz', btrim(d.title)) returning id into id_;
  end if;
  update public.assessments a set
      section_id = d.section_id, title = btrim(d.title), description = coalesce(d.description, ''), instructions = coalesce(d.instructions, ''), opens_at = d.opens_at, closes_at = d.closes_at,
      duration_minutes = d.duration_minutes, max_attempts = coalesce(d.max_attempts, 1), passing_marks = d.passing_marks, shuffle_questions = coalesce(d.shuffle_questions, false), shuffle_options = coalesce(d.shuffle_options, false),
      negative_marking = coalesce(d.negative_marking, false), release_mode = coalesce(d.release_mode, 'manual'), release_at = d.release_at, release_level = coalesce(d.release_level, 'correctness')
   where a.id = id_ and a.kind = 'quiz';
  if not found then raise exception 'You don''t have permission to do that.' using errcode = 'insufficient_privilege'; end if;
  if p_data ? 'items' then
    delete from public.assessment_items i where i.assessment_id = id_ and not exists (select 1 from jsonb_array_elements(p_data -> 'items') x where (x ->> 'question_id')::uuid = i.question_id);
    update public.assessment_items i set position = (x ->> 'position')::integer, marks = (x ->> 'marks')::numeric, negative_marks = coalesce((x ->> 'negative_marks')::numeric, 0)
      from jsonb_array_elements(p_data -> 'items') x where i.assessment_id = id_ and i.question_id = (x ->> 'question_id')::uuid
       and (i.position, i.marks, i.negative_marks) is distinct from ((x ->> 'position')::integer, (x ->> 'marks')::numeric, coalesce((x ->> 'negative_marks')::numeric, 0));
    insert into public.assessment_items (assessment_id, institution_id, question_id, position, marks, negative_marks)
    select id_, null, (x ->> 'question_id')::uuid, (x ->> 'position')::integer, (x ->> 'marks')::numeric, coalesce((x ->> 'negative_marks')::numeric, 0)
      from jsonb_array_elements(p_data -> 'items') x where not exists (select 1 from public.assessment_items i where i.assessment_id = id_ and i.question_id = (x ->> 'question_id')::uuid);
  end if;
  if p_data ? 'pools' and (select coalesce(jsonb_agg(jsonb_build_array(bank_id, pick, marks, negative_marks, position, subject, topic, difficulty, kind, tag) order by position, id), '[]') from public.assessment_pools where assessment_id = id_)
       is distinct from (select coalesce(jsonb_agg(jsonb_build_array(r.bank_id, r.pick, r.marks, r.negative_marks, r.position, nullif(r.subject, ''), nullif(r.topic, ''), nullif(r.difficulty, ''), nullif(r.kind, ''), nullif(r.tag, '')) order by r.position, n), '[]')
                           from jsonb_array_elements(p_data -> 'pools') with ordinality o (x, n) cross join lateral jsonb_populate_record(null::public.assessment_pools, '{"negative_marks": 0}' || x) r) then
    delete from public.assessment_pools where assessment_id = id_;
    insert into public.assessment_pools (assessment_id, institution_id, bank_id, pick, marks, negative_marks, position, subject, topic, difficulty, kind, tag)
    select id_, null, r.bank_id, r.pick, r.marks, r.negative_marks, r.position, nullif(r.subject, ''), nullif(r.topic, ''), nullif(r.difficulty, ''), nullif(r.kind, ''), nullif(r.tag, '')
      from jsonb_array_elements(p_data -> 'pools') with ordinality o (x, n) cross join lateral jsonb_populate_record(null::public.assessment_pools, '{"negative_marks": 0}' || x) r order by n;
  end if;
  -- Last, so that what is checked before publishing is there.
  update public.assessments a set status = want where a.id = id_ and a.status <> want;
  return id_;
end
$$;

-- ------------------------------------------------------------------ what the pages read: teachers
-- Questions the caller may use, from all banks of a college that they can read. Without answers; the form reads those from their table.
create or replace function public.academic_list_questions(p_institution uuid, p_filter jsonb default '{}', p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  f jsonb := coalesce(p_filter, '{}');
  q text := lower(nullif(btrim(f ->> 'search'), ''));
begin
  return (
    with b as materialized (select b.id, b.name, b.course_id, c.code as course from public.question_banks b left join public.courses c on c.id = b.course_id where b.institution_id = p_institution and b.id in (select public.academic_question_banks(false))),
    mine as materialized (
      select x.*, b.name as bank, b.course_id, b.course, (select m.display_name from public.institution_memberships m where m.user_id = x.created_by and m.institution_id = p_institution order by m.created_at limit 1) as author
        from public.bank_questions x join b on b.id = x.bank_id
    ), hit as (
      select * from mine x
       where (f ->> 'bank' is null or x.bank_id::text = f ->> 'bank') and (f ->> 'course' is null or x.course_id::text = f ->> 'course') and (f ->> 'subject' is null or x.subject = f ->> 'subject')
         and (f ->> 'topic' is null or lower(x.topic) = lower(f ->> 'topic')) and (f ->> 'difficulty' is null or x.difficulty = f ->> 'difficulty') and (f ->> 'kind' is null or x.kind = f ->> 'kind')
         and (f ->> 'tag' is null or lower(f ->> 'tag') = any (x.tags)) and (case when f ->> 'status' is null then x.status <> 'retired' else x.status = f ->> 'status' end)
         and (q is null or position(q in lower(concat_ws(' ', x.prompt, x.topic, array_to_string(x.tags, ' ')))) > 0)
    )
    select jsonb_build_object('total', (select count(*) from hit),
      'rows', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'bank_id', h.bank_id, 'bank', h.bank, 'course', h.course, 'kind', h.kind, 'prompt', left(h.prompt, 400), 'subject', h.subject, 'topic', h.topic, 'difficulty', h.difficulty,
            'tags', to_jsonb(h.tags), 'marks', h.default_marks, 'negative', h.negative_marks, 'status', h.status, 'author', h.author, 'updated_at', h.updated_at, 'has_image', h.image_path is not null, 'has_code', h.body ? 'code',
            'version', (select max(v.version) from public.bank_question_versions v where v.question_id = h.id), 'quizzes', (select count(*) from public.assessment_items i where i.question_id = h.id)) order by h.updated_at desc, h.id)
          from (select * from hit order by updated_at desc, id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]'),
      'topics', (select coalesce(jsonb_agg(distinct topic order by topic), '[]') from mine where topic is not null), 'tags', (select coalesce(jsonb_agg(distinct t order by t), '[]') from mine, unnest(tags) t),
      'banks', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'course_id', b.course_id, 'course', b.course, 'can_edit', b.id in (select public.academic_question_banks(true)),
            'questions', (select count(*) from mine where bank_id = b.id and status <> 'retired')) order by b.course_id is null, b.name), '[]') from b)));
end
$$;

-- How many questions a draw could choose from, for the form.
create or replace function public.academic_count_questions(p_pool jsonb) returns integer
language plpgsql stable security definer
set search_path = ''
as $$
declare
  p public.assessment_pools := jsonb_populate_record(null::public.assessment_pools, (select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(p_pool) where value <> '""'));
begin
  if p.bank_id is null or p.bank_id not in (select public.academic_question_banks(false)) then perform private.academic_denied(); end if;
  return (select count(*) from private.academic_pool_questions(p));
end
$$;

-- The quizzes of a course for its staff. Averages count each student's best attempt.
create or replace function public.academic_list_quizzes(p_course uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_course is null or p_course not in (select public.academic_courses_with('view')) then perform private.academic_denied(); end if;
  perform private.academic_close_expired(a.id) from public.assessments a where a.course_id = p_course and a.status in ('scheduled', 'published');
  return (
    with mine as (select e.id, e.section_id from public.course_enrolments e where e.course_id = p_course and e.status = 'active' and e.id in (select public.academic_enrolments_with('grade')))
    select jsonb_build_object('now', now(), 'rows', coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'status', a.status, 'section_id', a.section_id, 'section', s.name, 'opens_at', a.opens_at, 'closes_at', a.closes_at, 'duration_minutes', a.duration_minutes, 'max_attempts', a.max_attempts,
        'questions', private.academic_quiz_size(a.id), 'total_marks', g.max_marks, 'released', coalesce(g.released_at <= now(), false),
        'can_edit', public.academic_can(a.course_id, a.section_id, 'manage_activities'), 'can_grade', exists (select 1 from mine) or public.academic_can(a.course_id, a.section_id, 'grade'),
        'students', (select count(*) from mine m where a.section_id is null or m.section_id = a.section_id),
        'took_part', (select count(distinct t.enrolment_id) from public.assessment_attempts t where t.assessment_id = a.id and t.enrolment_id in (select id from mine)),
        'attempts', (select count(*) from public.assessment_attempts t where t.assessment_id = a.id and t.enrolment_id in (select id from mine)),
        'waiting', (select count(*) from public.assessment_results r where r.assessment_id = a.id and r.waiting > 0 and r.enrolment_id in (select id from mine)),
        'average', (select round(avg(x.best), 2) from (select max(r.score) as best from public.assessment_results r where r.assessment_id = a.id and r.enrolment_id in (select id from mine) group by r.enrolment_id) x))
        order by a.opens_at desc nulls first, a.created_at desc), '[]'))
      from public.assessments a left join public.course_sections s on s.id = a.section_id left join public.grade_items g on g.assessment_id = a.id
     where a.course_id = p_course and a.kind = 'quiz' and (a.status <> 'draft' or public.academic_can(a.course_id, a.section_id, 'manage_activities')));
end
$$;

create or replace function private.academic_marked_quiz(p_quiz uuid) returns public.assessments
language plpgsql stable security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype;
begin
  select * into a from public.assessments where id = p_quiz;
  if a.id is null or a.course_id not in (select public.academic_courses_with('grade')) then perform private.academic_denied(); end if;
  return a;
end
$$;

-- Every student the caller may mark, with their attempts. p_state: not_started, in_progress, waiting (for a teacher's marks) or marked.
create or replace function public.academic_quiz_results(p_quiz uuid, p_state text default null, p_section uuid default null, p_search text default null, p_limit integer default 50, p_offset integer default 0) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype := private.academic_marked_quiz(p_quiz);
  q text := lower(nullif(btrim(p_search), ''));
begin
  perform private.academic_close_expired(a.id);
  return (
    with tries as materialized (
      select t.enrolment_id, jsonb_agg(jsonb_build_object('id', t.id, 'number', t.attempt_number, 'status', t.status, 'started_at', t.started_at, 'submitted_at', t.submitted_at, 'score', r.score, 'total', r.total_marks, 'waiting', r.waiting, 'seconds', r.seconds) order by t.attempt_number) as attempts,
             max(r.score) as best, bool_or(t.status = 'in_progress') as busy, coalesce(sum(r.waiting), 0) as waiting
        from public.assessment_attempts t left join public.assessment_results r on r.attempt_id = t.id where t.assessment_id = a.id and t.enrolment_id in (select public.academic_enrolments_with('grade')) group by t.enrolment_id
    ), everybody as materialized (
      select e.id, e.section_id, s.name as section, m.display_name as name, m.roll_number, coalesce(t.attempts, '[]') as attempts, t.best, x.marks, x.source as marks_source,
             case when t.enrolment_id is null then 'not_started' when t.busy then 'in_progress' when t.waiting > 0 then 'waiting' else 'marked' end as state, lower(coalesce(m.roll_number, m.display_name, '')) as sort
        from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id left join public.course_sections s on s.id = e.section_id left join tries t on t.enrolment_id = e.id
        left join public.grade_items g on g.assessment_id = a.id left join public.grade_entries x on x.grade_item_id = g.id and x.enrolment_id = e.id
       where e.course_id = a.course_id and e.id in (select public.academic_enrolments_with('grade')) and ((e.status = 'active' and (a.section_id is null or e.section_id = a.section_id)) or t.enrolment_id is not null)
    ), hit as (
      select * from everybody x where (p_state is null or x.state = p_state) and (p_section is null or x.section_id = p_section) and (q is null or position(q in lower(concat_ws(' ', x.name, x.roll_number))) > 0 or x.id::text = q)
    )
    select jsonb_build_object('total', (select count(*) from hit),
      'counts', (select jsonb_build_object('all', count(*), 'not_started', count(*) filter (where state = 'not_started'), 'in_progress', count(*) filter (where state = 'in_progress'), 'waiting', count(*) filter (where state = 'waiting'), 'marked', count(*) filter (where state = 'marked')) from everybody),
      'summary', (select jsonb_build_object('students', count(*), 'took_part', count(*) filter (where state <> 'not_started'), 'attempts', coalesce(sum(jsonb_array_length(attempts)), 0), 'average', round(avg(best), 2), 'highest', max(best), 'lowest', min(best),
                                            'passed', case when a.passing_marks is not null then count(*) filter (where best >= a.passing_marks) end) from everybody),
      'total_marks', (select max_marks from public.grade_items where assessment_id = a.id), 'grade_item_id', (select id from public.grade_items where assessment_id = a.id), 'released_at', (select released_at from public.grade_items where assessment_id = a.id),
      'can_release', public.academic_can(a.course_id, a.section_id, 'release_grades'),
      'rows', coalesce((select jsonb_agg(to_jsonb(h) - 'sort' order by h.sort, h.id) from (select * from hit order by sort, id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]')));
end
$$;

-- How each question went, over all handed-in attempts the caller may see.
create or replace function public.academic_quiz_questions(p_quiz uuid) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype := private.academic_marked_quiz(p_quiz);
begin
  return (
    select coalesce(jsonb_agg(to_jsonb(x) order by x.right_part, x.question_id), '[]') from (
      select i ->> 'question_id' as question_id, (array_agg(i ->> 'kind'))[1] as kind, (array_agg(left(i ->> 'prompt', 300) order by t.started_at desc))[1] as prompt, count(*) as given,
             count(*) filter (where private.academic_answered(r.response)) as answered, count(*) filter (where m.marks >= m.max_marks) as correct,
             count(*) filter (where private.academic_answered(r.response) and m.marks is null) as waiting, round(avg(m.marks), 2) as average, max((i ->> 'marks')::numeric) as max_marks, round(avg(greatest(m.marks, 0) / m.max_marks), 4) as right_part
        from public.assessment_attempts t cross join lateral jsonb_array_elements(t.paper) i
        left join public.assessment_answers r on r.attempt_id = t.id and r.question_id = (i ->> 'question_id')::uuid
        left join public.assessment_marks m on m.attempt_id = t.id and m.question_id = (i ->> 'question_id')::uuid
       where t.assessment_id = a.id and t.status = 'submitted' and t.enrolment_id in (select public.academic_enrolments_with('grade')) group by i ->> 'question_id') x);
end
$$;

-- The questions of an attempt with the answers given, for the review. p_answers / p_explanations: with the right ones too.
create or replace function private.academic_attempt_questions(p_attempt uuid, p_answers boolean, p_explanations boolean) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_agg(i || jsonb_build_object('response', r.response, 'answered', coalesce(private.academic_answered(r.response), false), 'awarded', m.marks, 'source', m.source)
           || case when p_answers then jsonb_build_object('answer', x.key -> 'answer', 'tolerance', x.key -> 'tolerance', 'accepted', x.key -> 'accepted') else '{}' end
           || case when p_explanations then jsonb_build_object('explanation', x.key -> 'explanation') else '{}' end order by n)
    from public.assessment_attempts t cross join lateral jsonb_array_elements(t.paper) with ordinality p (i, n)
    left join private.attempt_keys s on s.attempt_id = t.id left join public.bank_question_keys k on k.question_id = (i ->> 'question_id')::uuid
    left join public.assessment_answers r on r.attempt_id = t.id and r.question_id = (i ->> 'question_id')::uuid
    left join public.assessment_marks m on m.attempt_id = t.id and m.question_id = (i ->> 'question_id')::uuid
    cross join lateral (select case when s.attempt_id is not null then s.keys -> (i ->> 'question_id') -> 'key' else k.key end as key) x
   where t.id = p_attempt
$$;

-- One attempt for whoever marks it.
create or replace function public.academic_review_attempt(p_attempt uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
begin
  select * into t from public.assessment_attempts where id = p_attempt;
  if not found or t.enrolment_id not in (select public.academic_enrolments_with('grade')) or private.academic_is_own_enrolment(t.enrolment_id) then perform private.academic_denied(); end if;
  perform private.academic_close_expired(t.assessment_id, array[t.enrolment_id]);
  select * into t from public.assessment_attempts where id = p_attempt;
  return jsonb_build_object('attempt_id', t.id, 'quiz_id', t.assessment_id, 'quiz_version', t.assessment_version, 'enrolment_id', t.enrolment_id, 'number', t.attempt_number, 'status', t.status, 'started_at', t.started_at, 'submitted_at', t.submitted_at, 'deadline_at', t.deadline_at,
    'student', (select jsonb_build_object('name', m.display_name, 'roll_number', m.roll_number, 'section', s.name) from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id left join public.course_sections s on s.id = e.section_id where e.id = t.enrolment_id),
    'result', (select to_jsonb(r) - 'enrolment_id' - 'assessment_id' - 'attempt_id' from public.assessment_results r where r.attempt_id = t.id),
    'attempts', (select jsonb_agg(jsonb_build_object('id', o.id, 'number', o.attempt_number, 'status', o.status) order by o.attempt_number) from public.assessment_attempts o where o.assessment_id = t.assessment_id and o.enrolment_id = t.enrolment_id),
    -- While the student still works, only that they do.
    'questions', case when t.status = 'submitted' then private.academic_attempt_questions(t.id, true, true) else '[]' end);
end
$$;

-- After the answer key of a question was corrected: marks it again in every handed-in attempt, by the new key. What a teacher marked by
-- hand stays, and so do attempts with another wording or other choices, because the new key isn't about those.
create or replace function public.academic_remark_question(p_quiz uuid, p_question uuid) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype;
  now_ public.bank_question_versions%rowtype;
  t record;
  n integer := 0;
begin
  select * into a from public.assessments where id = p_quiz for update;
  if a.id is null or not public.academic_can(a.course_id, a.section_id, 'grade') or not public.academic_can(a.course_id, a.section_id, 'manage_activities') then perform private.academic_denied(); end if;
  select * into now_ from public.bank_question_versions where question_id = p_question order by version desc limit 1;
  if not found or now_.key is null then raise exception 'This question isn''t in the bank any more.' using errcode = 'check_violation'; end if;
  for t in select x.id, k.keys -> p_question::text as had from public.assessment_attempts x join private.attempt_keys k on k.attempt_id = x.id
            join public.bank_question_versions v on v.question_id = p_question and v.version = (k.keys -> p_question::text ->> 'version')::integer
           where x.assessment_id = a.id and x.status = 'submitted' and (v.kind, v.prompt, v.body) = (now_.kind, now_.prompt, now_.body) for update of x loop
    if (t.had ->> 'version')::integer < now_.version then
      update private.attempt_keys set keys = keys || jsonb_build_object(p_question::text, jsonb_build_object('version', now_.version, 'order', t.had -> 'order', 'key', private.academic_reorder_key(now_.key, nullif(t.had -> 'order', 'null'))))
       where attempt_id = t.id;
      -- An answer that can't be marked by the new key waits for a teacher.
      delete from public.assessment_marks where attempt_id = t.id and question_id = p_question and source = 'automatic';
      perform private.academic_mark_attempt(t.id, p_question);
      perform private.academic_total_attempt(t.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end
$$;

-- ------------------------------------------------------------------ what the pages read: students
-- A student's quizzes, of one course or of all, with their attempts. Marks only once they are released.
create or replace function public.academic_student_quizzes(p_course uuid default null) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.academic_close_expired(null, array(select public.academic_my_enrolments()));
  return (
    with mine as materialized (select * from private.academic_my_enrolment_rows() x where p_course is null or x.course_id = p_course)
    select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'course_id', a.course_id, 'course', c.code, 'title', a.title, 'description', a.description, 'opens_at', a.opens_at, 'closes_at', a.closes_at, 'duration_minutes', a.duration_minutes,
        'open', a.status in ('scheduled', 'published') and c.status = 'active' and now() >= coalesce(a.opens_at, '-infinity') and now() < coalesce(a.closes_at, 'infinity'),
        'upcoming', a.status in ('scheduled', 'published') and a.opens_at > now(),
        'max_attempts', a.max_attempts, 'questions', private.academic_quiz_size(a.id), 'total_marks', g.max_marks, 'passing_marks', a.passing_marks, 'released', x.released,
        'marks', case when x.released then (select r.marks from public.grade_entries r where r.grade_item_id = g.id and r.enrolment_id = e.id) end, 'provisional', x.released and exists (select 1 from public.assessment_results r where r.assessment_id = a.id and r.enrolment_id = e.id and r.waiting > 0),
        'attempts', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'number', t.attempt_number, 'status', t.status, 'started_at', t.started_at, 'submitted_at', t.submitted_at, 'score', case when x.released then r.score end) order by t.attempt_number), '[]')
                       from public.assessment_attempts t left join public.assessment_results r on r.attempt_id = t.id where t.assessment_id = a.id and t.enrolment_id = e.id))
        order by coalesce(a.closes_at, a.opens_at) desc nulls first, a.created_at desc), '[]')
      from mine e join public.assessments a on a.course_id = e.course_id and a.kind = 'quiz' join public.courses c on c.id = a.course_id left join public.grade_items g on g.assessment_id = a.id
      cross join lateral (select coalesce(g.released_at <= now(), false) as released) x
     where ((a.section_id is null or a.section_id = e.section_id) and a.status in ('scheduled', 'published', 'closed'))
        or (a.status <> 'draft' and exists (select 1 from public.assessment_attempts t where t.assessment_id = a.id and t.enrolment_id = e.id)));
end
$$;

-- The page before the start: the rules, and the attempts so far. null when the caller isn't a student it is for.
create or replace function public.academic_my_quiz(p_quiz uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype;
  row_ jsonb;
begin
  select * into a from public.assessments where id = p_quiz;
  if a.id is null then return null; end if;
  select x into row_ from jsonb_array_elements(public.academic_student_quizzes(a.course_id)) x where x ->> 'id' = a.id::text;
  if row_ is null then return null; end if;
  return row_ || jsonb_build_object('now', clock_timestamp(), 'instructions', a.instructions, 'negative_marking', a.negative_marking, 'release_mode', a.release_mode, 'release_level', a.release_level, 'version', a.version,
    'release_at', case a.release_mode when 'on_date' then a.release_at when 'after_close' then a.closes_at end, 'course_title', (select title from public.courses where id = a.course_id));
end
$$;

-- One of the caller's attempts, with as much of the result as is released.
create or replace function public.academic_attempt_result(p_attempt uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  t public.assessment_attempts%rowtype;
  a public.assessments%rowtype;
  g public.grade_items%rowtype;
  r public.assessment_results%rowtype;
  out_ jsonb;
  ended boolean;
  solved boolean;
begin
  select * into t from public.assessment_attempts where id = p_attempt and enrolment_id in (select public.academic_my_enrolments());
  if not found then perform private.academic_denied(); end if;
  perform private.academic_close_expired(t.assessment_id, array[t.enrolment_id]);
  select * into t from public.assessment_attempts where id = p_attempt;
  select * into a from public.assessments where id = t.assessment_id;
  select * into g from public.grade_items where assessment_id = a.id;
  select * into r from public.assessment_results where attempt_id = t.id;
  out_ := jsonb_build_object('attempt_id', t.id, 'quiz_id', a.id, 'title', a.title, 'course_id', a.course_id, 'number', t.attempt_number, 'status', t.status, 'started_at', t.started_at, 'submitted_at', t.submitted_at, 'seconds', r.seconds,
                             'released', false, 'release_mode', a.release_mode, 'release_at', case when g.released_at > now() then g.released_at end);
  if t.status <> 'submitted' or g.released_at is null or g.released_at > now() then return out_; end if;
  ended := a.status in ('closed', 'archived') or coalesce(a.closes_at <= now(), false);
  solved := a.release_level in ('answers', 'explanations', 'full') and (ended or (select count(*) from public.assessment_attempts x where x.assessment_id = a.id and x.enrolment_id = t.enrolment_id and x.status = 'submitted') >= a.max_attempts);
  out_ := out_ || jsonb_build_object('released', true, 'level', a.release_level, 'score', r.score, 'total_marks', r.total_marks, 'waiting', r.waiting, 'passing_marks', a.passing_marks,
    -- Right answers wait for the last attempt, or for the end of the quiz.
    'answers_later', a.release_level in ('answers', 'explanations', 'full') and not solved,
    'feedback', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'at', f.updated_at) order by f.created_at), '[]') from public.teacher_feedback f
                  where f.grade_item_id = g.id and f.enrolment_id = t.enrolment_id and f.status = 'published' and (f.attempt_id is null or f.attempt_id = t.id)));
  if a.release_level <> 'score' then
    out_ := out_ || jsonb_build_object('correct', r.correct, 'partly', r.partly, 'incorrect', r.incorrect, 'unanswered', r.unanswered,
                                       'questions', private.academic_attempt_questions(t.id, solved, solved and a.release_level in ('explanations', 'full')));
  end if;
  if a.release_level = 'full' then
    -- Of a few students an average would give away single results.
    out_ := out_ || (select case when count(*) >= 5 then jsonb_build_object('class', jsonb_build_object('average', round(avg(x.best), 2), 'students', count(*))) else '{}' end
                       from (select max(o.score) as best from public.assessment_results o where o.assessment_id = a.id group by o.enrolment_id) x);
  end if;
  return out_;
end
$$;

-- ------------------------------------------------------------------ functions of earlier migrations, extended in place
do $$
declare
  r record;
  body text;
begin
  for r in select * from (values
    ('private.academic_mark_answer_impl(uuid, uuid, numeric)', $x$perform private.academic_refresh_grade(t.assessment_id, t.enrolment_id);$x$, $x$perform private.academic_total_attempt(t.id);$x$),
    ('private.academic_scope_from_parent()', $x$when 'assessment_items' then$x$, $x$when 'assessment_items', 'assessment_pools' then$x$),
    ('public.academic_student_items(uuid)', $x$a.status = 'published' and (a.opens_at > now() or a.closes_at > now())$x$, $x$a.status in ('published', 'scheduled') and (a.opens_at > now() or a.closes_at > now())$x$),
    ('public.academic_course_overview(uuid)', $x$'materials', (select$x$, $x$'quizzes', (select count(*) from public.assessments where course_id = p_course and kind = 'quiz' and status not in ('draft', 'archived')),
    'materials', (select$x$),
    ('private.academic_label(text, uuid)', $x$when 'grade_items' then$x$, $x$when 'assessments' then (select title from public.assessments where id = p_id)
    when 'assessment_attempts' then (select a.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.assessment_attempts t join public.assessments a on a.id = t.assessment_id
                                       join public.course_enrolments e on e.id = t.enrolment_id join public.institution_memberships m on m.id = e.membership_id where t.id = p_id)
    when 'grade_items' then$x$)
  ) t (fn, spot, instead) loop
    body := pg_get_functiondef(r.fn::regprocedure);
    if position(r.spot in body) = 0 then raise exception '% is not the version this file expects. Nothing was changed.', r.fn; end if;
    execute replace(body, r.spot, r.instead);
  end loop;
end $$;

-- ------------------------------------------------------------------ notifications, on the site only
alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff', 'assignment_published', 'submission_returned', 'marks_released', 'quiz_published', 'quiz_released'));
create or replace function private.academic_notify_quiz() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assessments%rowtype;
begin
  if tg_table_name = 'assessments' then
    if new.kind <> 'quiz' or new.status not in ('scheduled', 'published') or (tg_op = 'UPDATE' and old.published_at is not null) then return null; end if;
    a := new;
  else
    -- A release that is set for a later date appears on the students' pages then, without a notification.
    if new.assessment_id is null or new.released_at is null or new.released_at > now() or old.released_at <= now() then return null; end if;
    select * into a from public.assessments where id = new.assessment_id;
  end if;
  if not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then return null; end if;
  perform private.academic_notify(m.user_id, case tg_table_name when 'assessments' then 'quiz_published' else 'quiz_released' end, a.institution_id,
                                  jsonb_build_object('quiz', a.title, 'quiz_id', a.id, 'course_id', a.course_id, 'opens_at', a.opens_at, 'closes_at', a.closes_at), false)
     from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id
    where e.course_id = a.course_id and e.status = 'active' and m.status = 'active' and (a.section_id is null or e.section_id = a.section_id)
      and (tg_table_name = 'assessments' or exists (select 1 from public.assessment_results r where r.assessment_id = a.id and r.enrolment_id = e.id));
  return null;
end
$$;
create trigger zz_notify after insert or update of status on public.assessments for each row execute function private.academic_notify_quiz();
create trigger zz_notify_quiz after update of released_at on public.grade_items for each row execute function private.academic_notify_quiz();

-- ------------------------------------------------------------------ rights
do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array[
    'public.academic_may_write_question_image(text, boolean)', 'public.academic_may_see_question_image(text)', 'public.academic_save_question(uuid, uuid, jsonb)', 'public.academic_save_quiz(uuid, uuid, jsonb)',
    'public.academic_flag_questions(uuid, uuid[])', 'public.academic_list_questions(uuid, jsonb, integer, integer)', 'public.academic_count_questions(jsonb)', 'public.academic_list_quizzes(uuid)',
    'public.academic_quiz_results(uuid, text, uuid, text, integer, integer)', 'public.academic_quiz_questions(uuid)', 'public.academic_review_attempt(uuid)', 'public.academic_remark_question(uuid, uuid)',
    'public.academic_student_quizzes(uuid)', 'public.academic_my_quiz(uuid)', 'public.academic_attempt_result(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  perform private.add_rate_limit('public.academic_save_question(uuid, uuid, jsonb)'::regprocedure, 'user', 2000, 3600, slow);
  perform private.add_rate_limit('public.academic_flag_questions(uuid, uuid[])'::regprocedure, 'user', 1200, 3600, slow);
  perform private.add_rate_limit('public.academic_remark_question(uuid, uuid)'::regprocedure, 'user', 200, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
