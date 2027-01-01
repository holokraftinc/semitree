-- Automatic evaluation of Verilog submissions (migration 32). Needs migrations 26 to 31. See docs/AUTOMATIC_EVALUATION.md.
--
-- The database never runs student code. It keeps a queue; a separate worker (grading-worker/) asks for the next job over HTTPS, compiles and
-- simulates it in a sandbox, and sends back what was printed. Comparing with the expected output and working out marks happens here, so the
-- expected outputs never leave the database: not to a browser, and not even to the worker.
--
-- * assignment_grading: a teacher's settings for one assignment.
-- * evaluation_configs: frozen copies of the tests, testbenches and scoring rules. A change makes a new version; old results keep theirs.
-- * evaluation_jobs: the queue. evaluation_log: what happened to each job.
-- * submission_evaluations: the official results. Never changed or deleted; a rerun adds another one.
-- * private.evaluation_workers: workers and the SHA-256 of their tokens. A worker has no Supabase key beyond the public one, and its token
--   opens four functions: claim, heartbeat, complete, fail.
--
-- None of these tables can be read through the API. Teachers and students read through functions that check who asks.
--
-- To undo: supabase/rollback/20261231003200_automatic_evaluation_rollback.sql. Check: supabase/verify/verify_automatic_evaluation.sql.
do $$
begin
  if to_regclass('public.assignment_workspaces') is null then
    raise exception 'Run 20261231003100_verilog_assignments.sql (migration 31) before this file.';
  end if;
  if to_regclass('public.evaluation_jobs') is not null then
    raise exception 'Automatic evaluation is already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ private test cases can name a testbench
-- On top of migration 31's name, input, expected, note and marks:
--   testbench: one of the private testbenches. With it the case is run automatically; without it, it is a note for whoever marks.
--   mode: "compare" (what the testbench prints against "expected", kept here) or "self_check" (the testbench prints PASS and FAIL lines).
--   args: one plusarg, such as +CASE=3.  seconds: time limit.  partial: marks for a part of the lines.  show: students see its name and result.
create or replace function private.academic_private_cases_ok(p jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p) is distinct from 'array' then false else jsonb_array_length(p) <= 100 and pg_column_size(p) <= 1048576 and not exists (
    select 1 from jsonb_array_elements(p) x
     where case when jsonb_typeof(x) <> 'object' then true else
       coalesce(char_length(btrim(x ->> 'name')) not between 1 and 200, true)
       or exists (select 1 from jsonb_each(x) e where e.key not in ('name', 'input', 'expected', 'note', 'marks', 'testbench', 'mode', 'args', 'seconds', 'partial', 'show')
                   or jsonb_typeof(e.value) <> case when e.key in ('marks', 'seconds') then 'number' when e.key in ('partial', 'show') then 'boolean' else 'string' end)
       or coalesce(x ->> 'mode', 'compare') not in ('compare', 'self_check')
       or coalesce(x ->> 'args', '') !~ '^(\+[A-Za-z_][A-Za-z0-9_]{0,63}(=[A-Za-z0-9_.,:+\-/]{0,100})?)?$'
       or coalesce((x ->> 'seconds')::numeric, 5) not between 1 and 30
       or coalesce((x ->> 'marks')::numeric, 0) not between 0 and 100000
       or char_length(coalesce(x ->> 'expected', '')) > 200000
     end) end
$$;
create or replace function private.academic_materials_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if not private.academic_private_cases_ok(new.test_cases) then
    raise exception 'Each private test case needs a name, a time limit from 1 to 30 seconds and marks of 0 or more, and there can be at most 100.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

-- ------------------------------------------------------------------ tables
create table public.assignment_grading (
  assignment_id  uuid primary key references public.assignments (id) on delete cascade,
  institution_id uuid not null,
  course_id      uuid not null,
  enabled        boolean not null default false,
  enabled_at     timestamptz,
  -- marks: each test gives its own marks, and what is left up to the maximum is for the teacher. weighted: marks are weights, scaled to the maximum.
  method         text not null default 'marks' check (method in ('marks', 'weighted')),
  compile_marks  numeric(8, 2) not null default 0 check (compile_marks between 0 and 100000),
  -- suggest: the teacher enters the marks and sees these. record: they go into the gradebook, unless a teacher has entered some.
  record         text not null default 'suggest' check (record in ('suggest', 'record')),
  -- Students see at once whether their code compiled, with the messages about their own files.
  show_compile   boolean not null default true,
  -- The automatic score and the tests marked "show": with the released marks, or at once.
  show_results   text not null default 'released' check (show_results in ('released', 'at_once')),
  updated_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  foreign key (course_id, assignment_id) references public.assignments (course_id, id) on delete cascade
);
create index assignment_grading_course on public.assignment_grading (course_id);
create index assignment_grading_updated_by on public.assignment_grading (updated_by);

create table public.evaluation_configs (
  id                  uuid primary key default gen_random_uuid(),
  institution_id      uuid not null,
  course_id           uuid not null,
  assignment_id       uuid not null,
  version_number      integer not null check (version_number > 0),
  -- Counted apart: changing marks makes a new scoring version and keeps the testbench version.
  testbench_version   integer not null check (testbench_version > 0),
  scoring_version     integer not null check (scoring_version > 0),
  top_module          text not null,
  files               jsonb not null,
  tests               jsonb not null,
  method              text not null,
  compile_marks       numeric(8, 2) not null,
  -- What can be reached automatically, and the assignment's maximum.
  auto_marks          numeric(8, 2) not null,
  max_marks           numeric(8, 2) not null,
  tests_sha256        text not null,
  scoring_sha256      text not null,
  -- When the teacher's own solution passed every test of this version. Until then no student is marked with it: a fault in the tests isn't theirs.
  solution_passed_at  timestamptz,
  created_by          uuid references auth.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  unique (assignment_id, version_number),
  foreign key (course_id, assignment_id) references public.assignments (course_id, id) on delete cascade
);
create index evaluation_configs_course on public.evaluation_configs (course_id, assignment_id);
create index evaluation_configs_created_by on public.evaluation_configs (created_by);

create table public.evaluation_jobs (
  id                    uuid primary key default gen_random_uuid(),
  institution_id        uuid not null,
  course_id             uuid not null,
  assignment_id         uuid not null,
  config_id             uuid not null references public.evaluation_configs (id) on delete cascade,
  -- submission: a student's version. solution: the teacher's own solution, to see that the tests work.
  kind                  text not null check (kind in ('submission', 'solution')),
  reason                text not null check (reason in ('hand_in', 'rerun', 'solution')),
  submission_version_id uuid references public.submission_versions (id),
  enrolment_id          uuid,
  -- Only for a solution: a submission's files are read from its frozen version.
  files                 jsonb,
  status                text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed')),
  attempts              integer not null default 0,
  max_attempts          integer not null default 3 check (max_attempts between 1 and 10),
  run_after             timestamptz not null default clock_timestamp(),
  -- Given to the worker with the job. An answer without it (from a worker that was given up on) is refused.
  lease                 uuid,
  lease_until           timestamptz,
  worker_id             uuid,
  error                 text check (char_length(error) <= 2000),
  requested_by          uuid references auth.users (id) on delete set null,
  created_at            timestamptz not null default clock_timestamp(),
  started_at            timestamptz,
  finished_at           timestamptz,
  check ((kind = 'submission') = (submission_version_id is not null and enrolment_id is not null and files is null)),
  check ((status = 'running') = (lease is not null)),
  foreign key (course_id, assignment_id) references public.assignments (course_id, id) on delete cascade,
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id)
);
-- One waiting or running job per version (and per assignment for its solution): asking twice changes nothing.
create unique index evaluation_jobs_one_active on public.evaluation_jobs (submission_version_id) where status in ('queued', 'running') and submission_version_id is not null;
create unique index evaluation_jobs_one_solution on public.evaluation_jobs (assignment_id) where status in ('queued', 'running') and kind = 'solution';
create index evaluation_jobs_queue on public.evaluation_jobs (run_after, created_at) where status = 'queued';
create index evaluation_jobs_running on public.evaluation_jobs (lease_until) where status = 'running';
create index evaluation_jobs_version on public.evaluation_jobs (submission_version_id, created_at desc);
create index evaluation_jobs_course on public.evaluation_jobs (course_id, assignment_id);
create index evaluation_jobs_enrolment on public.evaluation_jobs (enrolment_id);
create index evaluation_jobs_config on public.evaluation_jobs (config_id);
create index evaluation_jobs_requested_by on public.evaluation_jobs (requested_by);

create table public.evaluation_log (
  id        bigint generated always as identity primary key,
  job_id    uuid references public.evaluation_jobs (id) on delete cascade,
  at        timestamptz not null default clock_timestamp(),
  event     text not null check (event in ('queued', 'claimed', 'completed', 'retry', 'failed', 'lost', 'refused')),
  worker_id uuid,
  detail    text check (char_length(detail) <= 2000)
);
create index evaluation_log_job on public.evaluation_log (job_id, id);

create table public.submission_evaluations (
  id                    uuid primary key default gen_random_uuid(),
  job_id                uuid not null unique references public.evaluation_jobs (id) on delete cascade,
  institution_id        uuid not null,
  course_id             uuid not null,
  assignment_id         uuid not null,
  kind                  text not null,
  enrolment_id          uuid,
  submission_id         uuid,
  submission_version_id uuid references public.submission_versions (id),
  version_number        integer,
  config_id             uuid not null references public.evaluation_configs (id) on delete cascade,
  config_version        integer not null,
  testbench_version     integer not null,
  scoring_version       integer not null,
  -- graded: the tests ran. compile_error: the student's code can't be compiled or connected (0 marks).
  -- setup_error: the tests don't fit the teacher's own solution (only when trying that). platform_failure: the worker couldn't do it. Neither of the last two has marks.
  outcome               text not null check (outcome in ('graded', 'compile_error', 'setup_error', 'platform_failure')),
  compiled              boolean,
  compiler              text,
  worker                text,
  sandbox               text,
  results               jsonb not null default '[]',
  marks                 numeric(8, 2),
  auto_marks            numeric(8, 2) not null,
  max_marks             numeric(8, 2) not null,
  -- Everything the compiler said, for staff; and the part that is only about the student's own files.
  compiler_output       text,
  student_message       text,
  failure               text,
  attempts              integer not null,
  duration_ms           integer,
  started_at            timestamptz,
  completed_at          timestamptz not null default clock_timestamp(),
  check ((outcome in ('graded', 'compile_error')) = (marks is not null)),
  foreign key (course_id, assignment_id) references public.assignments (course_id, id) on delete cascade,
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id)
);
create index submission_evaluations_version on public.submission_evaluations (submission_version_id, completed_at desc);
create index submission_evaluations_submission on public.submission_evaluations (submission_id, completed_at desc);
create index submission_evaluations_course on public.submission_evaluations (course_id, assignment_id, completed_at desc);
create index submission_evaluations_enrolment on public.submission_evaluations (enrolment_id);
create index submission_evaluations_config on public.submission_evaluations (config_id);

create table private.evaluation_workers (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique check (name ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$'),
  token_sha256 text not null unique,
  enabled      boolean not null default true,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz,
  -- What it says about itself: version, engine, sandbox, how many jobs at a time.
  info         jsonb not null default '{}'
);

do $$
declare t text;
begin
  foreach t in array array['assignment_grading', 'evaluation_configs', 'evaluation_jobs', 'evaluation_log', 'submission_evaluations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
alter table private.evaluation_workers enable row level security;
revoke all on private.evaluation_workers from public, anon, authenticated;
create trigger z_touch before update on public.assignment_grading for each row execute function public.touch_updated_at();
create trigger zz_audit after insert or update or delete on public.assignment_grading for each row
  execute function private.academic_audit('assignment_id', 'enabled', 'method', 'compile_marks', 'record', 'show_compile', 'show_results');

-- Results and the tests they were made with stay as they were. An assignment without submissions can still be deleted, with its solution checks.
create or replace function private.evaluation_frozen() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if tg_table_name = 'submission_evaluations' and to_jsonb(old) ->> 'kind' = 'solution' then return old; end if;
    if tg_table_name = 'evaluation_configs' and not exists (select 1 from public.submission_evaluations e where e.config_id = old.id and e.kind = 'submission') then return old; end if;
  elsif tg_table_name = 'evaluation_configs' and (to_jsonb(new) - 'solution_passed_at' - 'created_by') = (to_jsonb(old) - 'solution_passed_at' - 'created_by') then
    return new;
  end if;
  raise exception 'An evaluation and its tests can''t be changed. Run it again instead.' using errcode = 'check_violation';
end
$$;
create trigger a_frozen before update or delete on public.submission_evaluations for each row execute function private.evaluation_frozen();
create trigger a_frozen before update or delete on public.evaluation_configs for each row execute function private.evaluation_frozen();

-- ------------------------------------------------------------------ from an assignment to a frozen set of tests
-- What keeps an assignment from being evaluated, in plain words. p_solution: for trying the solution, expected outputs may still be missing.
create or replace function private.evaluation_problems(p_assignment uuid, p_solution boolean default false) returns text[]
language plpgsql stable security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
  m public.assignment_materials%rowtype;
  g public.assignment_grading%rowtype;
  p text[] := '{}';
  x jsonb;
  total numeric;
  n integer := 0;
begin
  select * into a from public.assignments where id = p_assignment;
  select * into m from public.assignment_materials where assignment_id = p_assignment;
  select * into g from public.assignment_grading where assignment_id = p_assignment;
  if a.submission_format = 'text' then return array['Students hand in text here, not Verilog, so there is nothing to run.']; end if;
  if a.type_id = 'write_testbench' then return array['Students write the testbench here. Automatic grading runs your testbenches on their design, so mark this one by hand.']; end if;
  if nullif(btrim(a.top_module), '') is null then p := p || 'Enter the module name in the specification.'::text; end if;
  for x in select y from jsonb_array_elements(coalesce(m.test_cases, '[]')) y where nullif(y ->> 'testbench', '') is not null loop
    n := n + 1;
    if not coalesce(m.hidden_files, '{}') ? (x ->> 'testbench') then p := p || format('Test "%s": there is no private testbench called %s.', x ->> 'name', x ->> 'testbench'); end if;
    if not p_solution and coalesce(x ->> 'mode', 'compare') = 'compare' and btrim(coalesce(x ->> 'expected', ''), E' \n\r\t') = '' then p := p || format('Test "%s": enter the expected output.', x ->> 'name'); end if;
    if not p_solution and x ->> 'marks' is null then p := p || format('Test "%s": enter its marks.', x ->> 'name'); end if;
  end loop;
  if n = 0 then p := p || 'Add a private test case and choose a testbench for it.'::text; end if;
  if n > 30 then p := p || 'At most 30 tests can run automatically.'::text; end if;
  if (select count(*) <> count(distinct y ->> 'name') from jsonb_array_elements(coalesce(m.test_cases, '[]')) y where nullif(y ->> 'testbench', '') is not null) then p := p || 'Give each automatic test a different name.'::text; end if;
  select coalesce(g.compile_marks, 0) + coalesce(sum((y ->> 'marks')::numeric), 0) into total from jsonb_array_elements(coalesce(m.test_cases, '[]')) y where nullif(y ->> 'testbench', '') is not null;
  if not p_solution and total = 0 then p := p || 'The automatic tests give no marks.'::text; end if;
  if not p_solution and coalesce(g.method, 'marks') = 'marks' and total > a.max_marks then p := p || format('The automatic tests give %s marks, and the assignment has %s.', trim_scale(total), trim_scale(a.max_marks)); end if;
  return p;
end
$$;

-- The frozen copy for the assignment as it is now: the latest version, or a new one when anything in it changed.
create or replace function private.evaluation_config(p_assignment uuid) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
  m public.assignment_materials%rowtype;
  g public.assignment_grading%rowtype;
  c public.evaluation_configs%rowtype;
  t jsonb;
  s text;
  ts text;
  ss text;
  auto numeric;
  r uuid;
begin
  -- One at a time per assignment.
  select * into a from public.assignments where id = p_assignment for no key update;
  select * into m from public.assignment_materials where assignment_id = p_assignment;
  select * into g from public.assignment_grading where assignment_id = p_assignment;
  select coalesce(jsonb_agg(jsonb_build_object('n', x.n, 'name', btrim(x.v ->> 'name'), 'testbench', x.v ->> 'testbench', 'mode', coalesce(x.v ->> 'mode', 'compare'), 'args', coalesce(x.v ->> 'args', ''),
                                               'seconds', coalesce((x.v ->> 'seconds')::numeric, 5), 'expected', coalesce(x.v ->> 'expected', ''), 'marks', coalesce((x.v ->> 'marks')::numeric, 0),
                                               'partial', coalesce((x.v ->> 'partial')::boolean, false), 'show', coalesce((x.v ->> 'show')::boolean, false)) order by x.n), '[]')
    into t from (select v, row_number() over (order by o) as n from jsonb_array_elements(m.test_cases) with ordinality y (v, o) where nullif(v ->> 'testbench', '') is not null) x;
  s := coalesce(g.method, 'marks');
  auto := case s when 'weighted' then a.max_marks else least(a.max_marks, coalesce(g.compile_marks, 0) + (select coalesce(sum((x ->> 'marks')::numeric), 0) from jsonb_array_elements(t) x)) end;
  ts := encode(extensions.digest(jsonb_build_object('top', a.top_module, 'files', m.hidden_files, 'tests', (select jsonb_agg(x - 'marks' - 'partial' - 'show' order by (x ->> 'n')::int) from jsonb_array_elements(t) x))::text, 'sha256'), 'hex');
  ss := encode(extensions.digest(jsonb_build_object('method', s, 'compile', coalesce(g.compile_marks, 0), 'max', a.max_marks, 'tests', (select jsonb_agg(jsonb_build_object('name', x -> 'name', 'marks', x -> 'marks', 'partial', x -> 'partial', 'show', x -> 'show') order by (x ->> 'n')::int) from jsonb_array_elements(t) x))::text, 'sha256'), 'hex');
  select * into c from public.evaluation_configs where assignment_id = a.id order by version_number desc limit 1;
  if c.tests_sha256 = ts and c.scoring_sha256 = ss then return c.id; end if;
  insert into public.evaluation_configs (institution_id, course_id, assignment_id, version_number, testbench_version, scoring_version, top_module, files, tests, method, compile_marks, auto_marks, max_marks, tests_sha256, scoring_sha256,
                                         solution_passed_at, created_by)
  values (a.institution_id, a.course_id, a.id, coalesce(c.version_number, 0) + 1, coalesce(c.testbench_version, 0) + (c.tests_sha256 is distinct from ts)::int, coalesce(c.scoring_version, 0) + (c.scoring_sha256 is distinct from ss)::int,
          btrim(a.top_module), coalesce(m.hidden_files, '{}'), t, s, coalesce(g.compile_marks, 0), auto, a.max_marks, ts, ss,
          -- New marks for the same tests: the solution still passes them.
          case when c.tests_sha256 = ts then c.solution_passed_at end, auth.uid())
  returning id into r;
  return r;
end
$$;

-- Whether the tests as they are now have been passed by the teacher's own solution.
create or replace function private.evaluation_ready(p_assignment uuid) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  -- Apart from the query below, which wouldn't see a version made while it runs.
  config uuid := private.evaluation_config(p_assignment);
begin
  return exists (select 1 from public.evaluation_configs c where c.id = config and c.solution_passed_at is not null);
end
$$;

create or replace function private.evaluation_note(p_job uuid, p_event text, p_worker uuid default null, p_detail text default null) returns void
language sql security definer
set search_path = ''
as $$ insert into public.evaluation_log (job_id, event, worker_id, detail) values (p_job, p_event, p_worker, left(p_detail, 2000)) $$;

-- Queues one version, or the solution when p_version is null. Returns the job; null when one is already waiting or running.
create or replace function private.evaluation_enqueue(p_assignment uuid, p_version uuid, p_reason text) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  c uuid := private.evaluation_config(p_assignment);
  j uuid;
begin
  if p_version is null then
    insert into public.evaluation_jobs (institution_id, course_id, assignment_id, config_id, kind, reason, files, requested_by)
    select a.institution_id, a.course_id, a.id, c, 'solution', p_reason, m.solution_files, auth.uid() from public.assignments a join public.assignment_materials m on m.assignment_id = a.id where a.id = p_assignment
    on conflict do nothing returning id into j;
  else
    insert into public.evaluation_jobs (institution_id, course_id, assignment_id, config_id, kind, reason, submission_version_id, enrolment_id, requested_by)
    select a.institution_id, a.course_id, a.id, c, 'submission', p_reason, v.id, v.enrolment_id, auth.uid()
      from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id join public.assignments a on a.id = s.assignment_id where v.id = p_version and a.id = p_assignment
    on conflict do nothing returning id into j;
  end if;
  if j is not null then perform private.evaluation_note(j, 'queued', null, p_reason); end if;
  return j;
end
$$;

-- Work that was handed in while the tests weren't ready (changed, and not yet passed by the solution).
create or replace function private.evaluation_catch_up(p_assignment uuid) returns integer
language sql security definer
set search_path = ''
as $$
  select count(private.evaluation_enqueue(p_assignment, v.id, 'hand_in'))::integer
    from public.assignment_grading g join public.assignment_submissions s on s.assignment_id = g.assignment_id
    join public.submission_versions v on v.submission_id = s.id and v.version_number = s.current_version
   where g.assignment_id = p_assignment and g.enabled and v.submitted_at >= g.enabled_at and not exists (select 1 from public.evaluation_jobs j where j.submission_version_id = v.id)
$$;

-- Handing in queues the evaluation in the same transaction. Whatever is wrong with the tests, the student's work is taken.
create or replace function private.evaluation_on_hand_in() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  a uuid;
begin
  select s.assignment_id into a from public.assignment_submissions s join public.assignment_grading g on g.assignment_id = s.assignment_id and g.enabled where s.id = new.submission_id;
  if a is null then return null; end if;
  begin
    if cardinality(private.evaluation_problems(a)) = 0 and private.evaluation_ready(a) then
      perform private.evaluation_enqueue(a, new.id, 'hand_in');
    else
      -- Queued by evaluation_catch_up, when the solution has passed the changed tests.
      perform private.evaluation_note(null, 'refused', null, format('Assignment %s: waiting for tests that work.', a));
    end if;
  exception when others then
    perform private.evaluation_note(null, 'refused', null, format('Assignment %s: %s', a, sqlerrm));
  end;
  return null;
end
$$;
create trigger y_evaluate after insert on public.submission_versions for each row execute function private.evaluation_on_hand_in();

-- ------------------------------------------------------------------ marks
-- Lines as they are compared: without trailing spaces, and without empty lines at the end.
create or replace function private.evaluation_lines(p text) returns text[]
language sql immutable
set search_path = ''
as $$ select case when rtrim(coalesce(p, ''), E' \t\r\n') = '' then '{}'::text[] else regexp_split_to_array(regexp_replace(regexp_replace(rtrim(p, E' \t\r\n'), '\r', '', 'g'), '[ \t]+\n', E'\n', 'g'), E'\n') end $$;

-- One test: what the worker reports that it printed, against the frozen test. Returns what is stored about it. The marks are worked out here only.
create or replace function private.evaluation_judge(t jsonb, r jsonb) returns jsonb
language plpgsql immutable
set search_path = ''
as $$
declare
  got text[];
  want text[];
  good integer;
  bad integer;
  share numeric := 0;
  state text := r ->> 'status';
  note text := left(r ->> 'detail', 500);
begin
  got := private.evaluation_lines(r ->> 'output');
  if t ->> 'mode' = 'compare' then
    want := private.evaluation_lines(t ->> 'expected');
    select count(*) filter (where x.w = x.g) into good from unnest(want, got) as x (w, g);
    -- Extra lines count against it: printing everything possible isn't an answer.
    bad := greatest(cardinality(want), cardinality(got)) - good;
  else
    select count(*) filter (where l ~ '^\s*PASS\M'), count(*) filter (where l ~ '^\s*FAIL\M' or l ~ '^(ERROR|FATAL): ') into good, bad from unnest(got) l;
  end if;
  if state = 'ran' then
    if good > 0 and bad = 0 then state := 'passed'; share := 1;
    elsif good > 0 and (t ->> 'partial')::boolean then state := 'partial'; share := good::numeric / (good + bad);
    else state := 'failed'; end if;
  end if;
  return jsonb_build_object('n', t -> 'n', 'name', t -> 'name', 'status', state, 'good', good, 'bad', bad, 'share', round(share, 6), 'weight', t -> 'marks', 'show', t -> 'show', 'mode', t -> 'mode',
                            'expected', case when t ->> 'mode' = 'compare' then left(t ->> 'expected', 20000) end, 'output', left(r ->> 'output', 20000), 'detail', note, 'ms', r -> 'ms');
end
$$;

-- What a worker may send. Anything else is a fault of the platform, never the student's.
create or replace function private.evaluation_result_ok(r jsonb, c public.evaluation_configs) returns boolean
language sql immutable
set search_path = ''
as $$
  select coalesce(jsonb_typeof(r) = 'object' and pg_column_size(r) <= 8388608
    and jsonb_typeof(r -> 'compile') = 'object' and jsonb_typeof(r -> 'compile' -> 'ok') = 'boolean' and jsonb_typeof(r -> 'compile' -> 'output') = 'string'
    and case when (r -> 'compile' ->> 'ok')::boolean
             then jsonb_typeof(r -> 'tests') = 'array' and jsonb_array_length(r -> 'tests') = jsonb_array_length(c.tests)
              and not exists (select 1 from jsonb_array_elements(r -> 'tests') with ordinality x (v, i)
                               where (v ->> 'n') is distinct from i::text or coalesce(v ->> 'status' not in ('ran', 'timeout', 'runtime_error', 'limit', 'link_error'), true)
                                  or jsonb_typeof(v -> 'output') is distinct from 'string' or coalesce(v ->> 'ms', 'x') !~ '^[0-9]{1,7}$')
             else r -> 'compile' ->> 'stage' in ('rejected', 'compile', 'link') end, false)
$$;

-- ------------------------------------------------------------------ the end of a job
create or replace function private.evaluation_store(j public.evaluation_jobs, p_outcome text, r jsonb, p_failure text) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  c public.evaluation_configs%rowtype;
  v public.submission_versions%rowtype;
  s public.assignment_submissions%rowtype;
  g public.assignment_grading%rowtype;
  w private.evaluation_workers%rowtype;
  res jsonb := '[]';
  outcome text := p_outcome;
  ok boolean := (r -> 'compile' ->> 'ok')::boolean;
  stage text := r -> 'compile' ->> 'stage';
  m numeric;
  total numeric;
  said text;
  why text := p_failure;
begin
  select * into c from public.evaluation_configs where id = j.config_id;
  select * into w from private.evaluation_workers where id = j.worker_id;
  select * into v from public.submission_versions where id = j.submission_version_id;
  select * into s from public.assignment_submissions where id = v.submission_id;
  select * into g from public.assignment_grading where assignment_id = j.assignment_id;
  if outcome is null and ok then
    outcome := 'graded';
    select jsonb_agg(private.evaluation_judge(t.v, x.v) order by t.i) into res from jsonb_array_elements(c.tests) with ordinality t (v, i) join jsonb_array_elements(r -> 'tests') with ordinality x (v, i) on x.i = t.i;
    total := c.compile_marks + (select coalesce(sum((x ->> 'weight')::numeric), 0) from jsonb_array_elements(res) x);
    m := c.compile_marks + (select coalesce(sum((x ->> 'weight')::numeric * (x ->> 'share')::numeric), 0) from jsonb_array_elements(res) x);
    m := round(least(c.auto_marks, case when c.method = 'weighted' then case when total > 0 then m * c.max_marks / total else 0 end else m end), 2);
    -- Each test's marks as they count towards the assignment.
    select jsonb_agg(x - 'weight' - 'share' || jsonb_build_object('marks', round((x ->> 'weight')::numeric * (x ->> 'share')::numeric * k, 2), 'max', round((x ->> 'weight')::numeric * k, 2)) order by (x ->> 'n')::int) into res
      from jsonb_array_elements(res) x, (select case when c.method = 'weighted' and total > 0 then c.max_marks / total else 1 end) f (k);
  elsif outcome is null and stage = 'link' and j.kind = 'solution' then
    outcome := 'setup_error';
    why := 'The design compiles, but not together with the testbench.';
  elsif outcome is null then
    outcome := 'compile_error'; m := 0;
    -- The compiler's words about design and testbench together could name private things.
    said := case when stage = 'link' then 'Your code compiles, but the tests can''t use it. Compare the module''s name and the names, directions and widths of its ports with the specification.' else left(r -> 'compile' ->> 'output', 20000) end;
  end if;
  insert into public.submission_evaluations (job_id, institution_id, course_id, assignment_id, kind, enrolment_id, submission_id, submission_version_id, version_number, config_id, config_version, testbench_version, scoring_version,
      outcome, compiled, compiler, worker, sandbox, results, marks, auto_marks, max_marks, compiler_output, student_message, failure, attempts, duration_ms, started_at)
  values (j.id, j.institution_id, j.course_id, j.assignment_id, j.kind, j.enrolment_id, s.id, v.id, v.version_number, c.id, c.version_number, c.testbench_version, c.scoring_version,
      outcome, case when outcome = 'platform_failure' then null else ok or stage = 'link' end, left(r ->> 'compiler', 200), w.name, left(r ->> 'sandbox', 200), res, m, c.auto_marks, c.max_marks,
      left(r -> 'compile' ->> 'output', 100000), coalesce(said, case when ok then left(nullif(r -> 'compile' ->> 'student_output', ''), 20000) end), left(why, 2000), j.attempts,
      case when r ->> 'ms' ~ '^[0-9]{1,8}$' then (r ->> 'ms')::integer end, j.started_at);
  if j.kind = 'solution' and outcome = 'graded' and not exists (select 1 from jsonb_array_elements(res) x where x ->> 'status' <> 'passed') then
    update public.evaluation_configs set solution_passed_at = clock_timestamp() where id = c.id and solution_passed_at is null;
    if cardinality(private.evaluation_problems(j.assignment_id)) = 0 and private.evaluation_ready(j.assignment_id) then perform private.evaluation_catch_up(j.assignment_id); end if;
  end if;
  -- Into the gradebook: only for the latest version, and never over a teacher's marks.
  if j.kind = 'submission' and m is not null and g.record = 'record' and v.version_number = s.current_version then
    insert into public.grade_entries (institution_id, course_id, grade_item_id, enrolment_id, marks, status, source, graded_at)
    select j.institution_id, j.course_id, i.id, j.enrolment_id, m, case when c.auto_marks >= c.max_marks then 'final' else 'provisional' end, 'automatic', clock_timestamp() from public.grade_items i where i.assignment_id = j.assignment_id
    on conflict (grade_item_id, enrolment_id) do update set marks = excluded.marks, status = excluded.status, graded_at = excluded.graded_at where public.grade_entries.source = 'automatic';
  end if;
  update public.evaluation_jobs set status = case when outcome = 'platform_failure' then 'failed' else 'completed' end, lease = null, lease_until = null, finished_at = clock_timestamp(), error = left(why, 2000) where id = j.id;
  perform private.evaluation_note(j.id, case when outcome = 'platform_failure' then 'failed' else 'completed' end, j.worker_id, coalesce(why, outcome));
end
$$;

-- A job that didn't get done: again after a pause, or given up after the last attempt.
create or replace function private.evaluation_give_back(j public.evaluation_jobs, p_event text, p_why text) returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if j.attempts >= j.max_attempts then
    perform private.evaluation_note(j.id, p_event, j.worker_id, p_why);
    perform private.evaluation_store(j, 'platform_failure', null, p_why);
  else
    update public.evaluation_jobs set status = 'queued', lease = null, lease_until = null, error = left(p_why, 2000), run_after = clock_timestamp() + j.attempts * interval '20 seconds' where id = j.id;
    perform private.evaluation_note(j.id, p_event, j.worker_id, p_why);
  end if;
end
$$;

-- Jobs whose worker stopped answering.
create or replace function private.evaluation_sweep() returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  j public.evaluation_jobs%rowtype;
begin
  for j in select * from public.evaluation_jobs where status = 'running' and lease_until < clock_timestamp() order by lease_until limit 20 for update skip locked loop
    perform private.evaluation_give_back(j, 'lost', 'The worker stopped answering.');
  end loop;
end
$$;

-- ------------------------------------------------------------------ what a worker calls
-- With the public key and its own token. Each function looks the token up first; a wrong one gets the same words whatever it asks.
create or replace function private.evaluation_worker(p_token text, p_info jsonb default null) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  r uuid;
begin
  select id into r from private.evaluation_workers where enabled and token_sha256 = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if r is null then raise exception 'This worker isn''t known here.' using errcode = 'insufficient_privilege'; end if;
  update private.evaluation_workers set last_seen_at = clock_timestamp(), info = case when jsonb_typeof(p_info) = 'object' and pg_column_size(p_info) < 4096 then p_info else info end where id = r;
  return r;
end
$$;

-- The next job, or null. It holds the files, the testbenches and how to run them: no expected output, no marks, no names of tests, and nothing about who the student is.
create or replace function public.evaluation_worker_claim(p_token text, p_info jsonb default null) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  w uuid := private.evaluation_worker(p_token, p_info);
  j public.evaluation_jobs%rowtype;
  c public.evaluation_configs%rowtype;
begin
  perform private.evaluation_sweep();
  select * into j from public.evaluation_jobs where status = 'queued' and run_after <= clock_timestamp() order by run_after, created_at limit 1 for update skip locked;
  if not found then return null; end if;
  select * into c from public.evaluation_configs where id = j.config_id;
  update public.evaluation_jobs set status = 'running', attempts = attempts + 1, lease = gen_random_uuid(), lease_until = clock_timestamp() + interval '2 minutes', worker_id = w, started_at = clock_timestamp(), error = null
   where id = j.id returning * into j;
  perform private.evaluation_note(j.id, 'claimed', w, 'Attempt ' || j.attempts);
  return jsonb_build_object('job', j.id, 'lease', j.lease, 'top_module', c.top_module, 'testbenches', c.files,
    'files', case when j.kind = 'solution' then j.files else (select v.files from public.submission_versions v where v.id = j.submission_version_id) end,
    'tests', (select jsonb_agg(jsonb_build_object('n', x -> 'n', 'testbench', x -> 'testbench', 'args', x -> 'args', 'seconds', x -> 'seconds') order by (x ->> 'n')::int) from jsonb_array_elements(c.tests) x));
end
$$;

-- "Still working on it", or only "still here" without a job. False: the job was taken away, stop.
create or replace function public.evaluation_worker_heartbeat(p_token text, p_job uuid default null, p_lease uuid default null, p_info jsonb default null) returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  perform private.evaluation_worker(p_token, p_info);
  if p_job is null then return true; end if;
  -- Not for ever: a job that takes longer than 30 minutes is taken away whatever its worker says.
  update public.evaluation_jobs set lease_until = clock_timestamp() + interval '2 minutes' where id = p_job and status = 'running' and lease = p_lease and started_at > clock_timestamp() - interval '30 minutes';
  return found;
end
$$;

create or replace function public.evaluation_worker_complete(p_token text, p_job uuid, p_lease uuid, p_result jsonb) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  w uuid := private.evaluation_worker(p_token);
  j public.evaluation_jobs%rowtype;
  c public.evaluation_configs%rowtype;
begin
  select * into j from public.evaluation_jobs where id = p_job and status = 'running' and lease = p_lease and worker_id = w for update;
  -- Sent twice, or too late: the job has gone on without this worker.
  if not found then return false; end if;
  select * into c from public.evaluation_configs where id = j.config_id;
  if private.evaluation_result_ok(p_result, c) then
    perform private.evaluation_store(j, null, p_result, null);
  else
    perform private.evaluation_give_back(j, 'retry', 'The worker''s answer wasn''t complete.');
  end if;
  return true;
end
$$;

create or replace function public.evaluation_worker_fail(p_token text, p_job uuid, p_lease uuid, p_why text) returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  w uuid := private.evaluation_worker(p_token);
  j public.evaluation_jobs%rowtype;
begin
  select * into j from public.evaluation_jobs where id = p_job and status = 'running' and lease = p_lease and worker_id = w for update;
  if not found then return false; end if;
  perform private.evaluation_give_back(j, 'retry', coalesce(nullif(btrim(p_why), ''), 'The worker couldn''t run it.'));
  return true;
end
$$;

-- For the SQL Editor only: select private.evaluation_add_worker('lab-1'); shows the token once. Adding the same name again replaces its token.
create or replace function private.evaluation_add_worker(p_name text) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  t text := 'sgw_' || encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into private.evaluation_workers (name, token_sha256) values (p_name, encode(extensions.digest(t, 'sha256'), 'hex'))
  on conflict (name) do update set token_sha256 = excluded.token_sha256, enabled = true;
  return t;
end
$$;

-- ------------------------------------------------------------------ what teachers call
-- The assignment, if the caller has one of these permissions for it.
create or replace function private.evaluation_staff(p_assignment uuid, p_rights text[]) returns public.assignments
language plpgsql stable security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
begin
  select * into a from public.assignments where id = p_assignment;
  if a.id is null or not exists (select 1 from unnest(p_rights) r where public.academic_can(a.course_id, a.section_id, r) or (r = 'grade' and a.section_id is null and a.course_id in (select public.academic_courses_with('grade')))) then
    perform private.academic_denied();
  end if;
  return a;
end
$$;

create or replace function private.evaluation_overview(p_assignment uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype := private.evaluation_staff(p_assignment, array['manage_activities', 'grade']);
  c public.evaluation_configs%rowtype;
  config uuid;
  ready boolean := cardinality(private.evaluation_problems(a.id, true)) = 0;
begin
  perform private.evaluation_sweep();
  -- Looking also freezes a changed set of tests, so that what the page says is about the tests as they are.
  if ready then
    config := private.evaluation_config(a.id);
    select * into c from public.evaluation_configs where id = config;
  end if;
  return jsonb_build_object(
    'settings', (select to_jsonb(g) - 'updated_by' - 'institution_id' - 'created_at' from public.assignment_grading g where g.assignment_id = a.id),
    'problems', to_jsonb(private.evaluation_problems(a.id)), 'can_check', ready,
    'has_solution', exists (select 1 from public.assignment_materials m where m.assignment_id = a.id and m.solution_files <> '{}'::jsonb),
    'config', case when c.id is not null then jsonb_build_object('version', c.version_number, 'testbench_version', c.testbench_version, 'scoring_version', c.scoring_version, 'auto_marks', c.auto_marks, 'max_marks', c.max_marks,
                'passed_at', c.solution_passed_at, 'tests', jsonb_array_length(c.tests), 'created_at', c.created_at) end,
    -- The last try of the solution: only its own outcome is private to those who write the tests, and both permissions read those anyway.
    'check', (select jsonb_build_object('status', j.status, 'at', j.created_at, 'same_tests', (select x.tests_sha256 from public.evaluation_configs x where x.id = j.config_id) = c.tests_sha256, 'error', j.error,
                       'evaluation', (select to_jsonb(e) - 'institution_id' from public.submission_evaluations e where e.job_id = j.id))
                from public.evaluation_jobs j where j.assignment_id = a.id and j.kind = 'solution' order by j.created_at desc limit 1),
    'queue', (select jsonb_build_object('queued', count(*) filter (where status = 'queued'), 'running', count(*) filter (where status = 'running')) from public.evaluation_jobs where assignment_id = a.id and status in ('queued', 'running')),
    'worker', (select jsonb_build_object('known', count(*) > 0, 'last_seen', max(last_seen_at), 'online', coalesce(max(last_seen_at) > clock_timestamp() - interval '2 minutes', false)) from private.evaluation_workers where enabled));
end
$$;
create or replace function public.academic_grading(p_assignment uuid) returns jsonb
language sql security definer
set search_path = ''
as $$ select private.evaluation_overview(p_assignment) $$;

-- { enabled, method, compile_marks, record, show_compile, show_results }; what is left out stays.
create or replace function public.academic_save_grading(p_assignment uuid, p_settings jsonb) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype := private.evaluation_staff(p_assignment, array['manage_activities']);
  g public.assignment_grading%rowtype;
begin
  if coalesce((p_settings ->> 'compile_marks')::numeric, 0) > a.max_marks then raise exception 'The marks for compiling can''t be more than the assignment has.' using errcode = 'check_violation'; end if;
  insert into public.assignment_grading (assignment_id, institution_id, course_id) values (a.id, a.institution_id, a.course_id) on conflict (assignment_id) do nothing;
  select * into g from public.assignment_grading where assignment_id = a.id for update;
  update public.assignment_grading
     set method = coalesce(p_settings ->> 'method', g.method), compile_marks = coalesce((p_settings ->> 'compile_marks')::numeric, g.compile_marks), record = coalesce(p_settings ->> 'record', g.record),
         show_compile = coalesce((p_settings ->> 'show_compile')::boolean, g.show_compile), show_results = coalesce(p_settings ->> 'show_results', g.show_results), enabled = coalesce((p_settings ->> 'enabled')::boolean, g.enabled),
         enabled_at = case when not coalesce((p_settings ->> 'enabled')::boolean, g.enabled) then null else coalesce(g.enabled_at, clock_timestamp()) end, updated_by = auth.uid()
   where assignment_id = a.id;
  if (p_settings ->> 'enabled')::boolean then
    if cardinality(private.evaluation_problems(a.id)) > 0 then raise exception '%', array_to_string(private.evaluation_problems(a.id), ' ') using errcode = 'check_violation'; end if;
    if not private.evaluation_ready(a.id) then
      raise exception 'Try the tests with your own solution first. It has to pass all of them.' using errcode = 'check_violation';
    end if;
  end if;
  return private.evaluation_overview(a.id);
end
$$;

-- Runs the tests on the teacher's own solution.
create or replace function private.evaluation_check_solution(p_assignment uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype := private.evaluation_staff(p_assignment, array['manage_activities']);
  p text[] := private.evaluation_problems(a.id, true);
begin
  if cardinality(p) > 0 then raise exception '%', array_to_string(p, ' ') using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.assignment_materials m where m.assignment_id = a.id and m.solution_files <> '{}'::jsonb) then
    raise exception 'Add your own solution to the private part first.' using errcode = 'check_violation';
  end if;
  insert into public.assignment_grading (assignment_id, institution_id, course_id) values (a.id, a.institution_id, a.course_id) on conflict (assignment_id) do nothing;
  perform private.evaluation_enqueue(a.id, null, 'solution');
  return private.evaluation_overview(a.id);
end
$$;
create or replace function public.academic_check_solution(p_assignment uuid) returns jsonb
language sql security definer
set search_path = ''
as $$ select private.evaluation_check_solution(p_assignment) $$;

-- Queues evaluations with the tests as they are now: of one version, or of the latest version of every student the caller may mark.
-- Returns how many were added; versions already waiting or running aren't added again.
create or replace function public.academic_evaluate(p_assignment uuid, p_version uuid default null) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype := private.evaluation_staff(p_assignment, array['grade']);
  p text[] := private.evaluation_problems(a.id);
  r record;
  n integer := 0;
begin
  if cardinality(p) > 0 then raise exception '%', array_to_string(p, ' ') using errcode = 'check_violation'; end if;
  if not private.evaluation_ready(a.id) then raise exception 'The tests have changed. Try them with your own solution first.' using errcode = 'check_violation'; end if;
  for r in select v.id from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id
            where s.assignment_id = a.id and (v.id = p_version or (p_version is null and v.version_number = s.current_version))
              and v.enrolment_id in (select public.academic_enrolments_with('grade')) and not private.academic_is_own_enrolment(v.enrolment_id) loop
    n := n + 1;
    if private.evaluation_enqueue(a.id, r.id, 'rerun') is null then n := n - 1; end if;
  end loop;
  if p_version is not null and n = 0 and not exists (select 1 from public.evaluation_jobs j where j.submission_version_id = p_version and j.status in ('queued', 'running') and j.enrolment_id in (select public.academic_enrolments_with('grade'))) then
    perform private.academic_denied();
  end if;
  return n;
end
$$;

-- Every evaluation of one student's work, the newest first, and the jobs still open.
create or replace function public.academic_evaluations(p_submission uuid) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.assignment_submissions s where s.id = p_submission and s.enrolment_id in (select public.academic_enrolments_with('grade'))) then perform private.academic_denied(); end if;
  return jsonb_build_object(
    'evaluations', (select coalesce(jsonb_agg(to_jsonb(e) - 'institution_id' - 'course_id' || jsonb_build_object('reason', j.reason, 'log', (select jsonb_agg(jsonb_build_object('at', l.at, 'event', l.event, 'detail', l.detail) order by l.id) from public.evaluation_log l where l.job_id = e.job_id)) order by e.completed_at desc), '[]')
                      from public.submission_evaluations e join public.evaluation_jobs j on j.id = e.job_id where e.submission_id = p_submission),
    'open', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'status', j.status, 'version_id', j.submission_version_id, 'version_number', v.version_number, 'attempts', j.attempts, 'error', j.error, 'created_at', j.created_at) order by j.created_at desc), '[]')
               from public.evaluation_jobs j join public.submission_versions v on v.id = j.submission_version_id where v.submission_id = p_submission and j.status in ('queued', 'running')));
end
$$;

-- For the list of submissions: where the evaluation of each student's latest version is.
create or replace function public.academic_evaluation_list(p_assignment uuid) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype := private.evaluation_staff(p_assignment, array['grade']);
begin
  return (select coalesce(jsonb_object_agg(s.enrolment_id, jsonb_build_object('state', coalesce(j.status, 'none'), 'outcome', case when j.status in ('completed', 'failed') then e.outcome end, 'marks', e.marks, 'auto_marks', e.auto_marks)), '{}')
            from public.assignment_submissions s join public.submission_versions v on v.submission_id = s.id and v.version_number = s.current_version
            left join lateral (select * from public.evaluation_jobs x where x.submission_version_id = v.id order by x.created_at desc limit 1) j on true
            left join public.submission_evaluations e on e.job_id = j.id
           where s.assignment_id = a.id and s.enrolment_id in (select public.academic_enrolments_with('grade')));
end
$$;

-- ------------------------------------------------------------------ what a student may know
-- Of each of their own versions: where the evaluation is; whether the code compiled, with messages about their own files only (if the teacher
-- shows that); the automatic score, and the name and result of the tests the teacher chose to show (released with the marks, or at once).
-- Never: that there are other tests, expected or printed output, the testbench, worker details or what went wrong on our side.
create or replace function public.academic_my_evaluations(p_assignment uuid default null) returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('version_id', v.id, 'version_number', v.version_number, 'assignment_id', s.assignment_id,
      'state', case when j.status in ('queued', 'running') then j.status when e.outcome in ('graded', 'compile_error') then 'done' else 'delayed' end,
      'at', e.completed_at,
      'compiled', case when g.show_compile and e.outcome in ('graded', 'compile_error') then e.outcome = 'graded' end,
      'message', case when g.show_compile and e.outcome in ('graded', 'compile_error') then e.student_message end,
      'score', case when o.open then e.marks end, 'out_of', case when o.open and e.marks is not null then e.auto_marks end,
      'tests', case when o.open and e.outcome = 'graded' then (select coalesce(jsonb_agg(jsonb_build_object('name', x -> 'name', 'status', x -> 'status', 'marks', x -> 'marks', 'max', x -> 'max') order by (x ->> 'n')::int), '[]')
                                                                 from jsonb_array_elements(e.results) x where (x ->> 'show')::boolean) end)
      order by s.assignment_id, v.version_number desc), '[]')
    from public.assignment_submissions s join public.submission_versions v on v.submission_id = s.id
    join public.assignment_grading g on g.assignment_id = s.assignment_id
    join lateral (select * from public.evaluation_jobs x where x.submission_version_id = v.id order by x.created_at desc limit 1) j on true
    left join public.submission_evaluations e on e.job_id = j.id
    cross join lateral (select g.show_results = 'at_once' or exists (select 1 from public.grade_items i where i.assignment_id = s.assignment_id and i.id in (select public.academic_released_items())) as open) o
   where s.enrolment_id in (select public.academic_my_enrolments()) and (p_assignment is null or s.assignment_id = p_assignment)
$$;

do $$
declare
  body text := pg_get_functiondef('public.academic_export_my_data()'::regprocedure);
  spot constant text := $x$'submissions', (select$x$;
begin
  if position(spot in body) = 0 then raise exception 'academic_export_my_data() is not the version this file expects. Nothing was changed.'; end if;
  execute replace(body, spot, $x$'evaluations', public.academic_my_evaluations(),
    'submissions', (select$x$);
end $$;

-- ------------------------------------------------------------------ rights
do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array['public.academic_grading(uuid)', 'public.academic_save_grading(uuid, jsonb)', 'public.academic_check_solution(uuid)', 'public.academic_evaluate(uuid, uuid)', 'public.academic_evaluations(uuid)',
                           'public.academic_evaluation_list(uuid)', 'public.academic_my_evaluations(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  -- The worker signs in with its token, not as a user.
  foreach f in array array['public.evaluation_worker_claim(text, jsonb)', 'public.evaluation_worker_heartbeat(text, uuid, uuid, jsonb)', 'public.evaluation_worker_complete(text, uuid, uuid, jsonb)', 'public.evaluation_worker_fail(text, uuid, uuid, text)'] loop
    execute format('revoke all on function %s from public, authenticated', f);
    execute format('grant execute on function %s to anon', f);
  end loop;
  perform private.add_rate_limit('public.academic_check_solution(uuid)'::regprocedure, 'user', 120, 3600, slow);
  perform private.add_rate_limit('public.academic_evaluate(uuid, uuid)'::regprocedure, 'user', 600, 3600, slow);
  perform private.add_rate_limit('public.academic_save_grading(uuid, jsonb)'::regprocedure, 'user', 600, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
