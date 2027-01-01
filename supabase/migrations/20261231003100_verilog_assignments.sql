-- Verilog assignments in Chip Lab (migration 31). Needs migrations 26 to 30. See docs/ASSIGNMENTS.md.
--
-- What is new: kinds of assignment (a table, so that adding one is a row and not a code change), the specification (ports, behaviour,
-- timing, constraints, public examples, private test cases), the status "scheduled", an own working copy of the starter files for each
-- student, handing in from that copy, and the teacher's list of submissions.
--
-- A student's working copy is an ordinary Chip Lab project (a row of chip_lab_designs), so that the existing editor, compiler, simulator,
-- autosave and history work on it unchanged. It is marked origin = 'assignment' and linked in assignment_workspaces. It isn't listed with
-- the saved designs, doesn't count towards their limit and can't be shared by a link. Saved designs are never read or changed here.
--
-- Private test cases, private testbenches, the solution and the answer key are in assignment_materials, which no student can read
-- whatever the state of the assignment. No function here returns any of it, and it isn't written to the activity log.
--
-- To undo: supabase/rollback/20261231003100_verilog_assignments_rollback.sql. Check: supabase/verify/verify_verilog_assignments.sql.
do $$
begin
  if to_regclass('public.course_topics') is null then
    raise exception 'Run 20261231003000_course_classrooms.sql (migration 30) before this file.';
  end if;
  if to_regclass('public.assignment_workspaces') is not null then
    raise exception 'Verilog assignments are already here. Nothing was changed.';
  end if;
end $$;

-- ------------------------------------------------------------------ kinds of assignment
create table public.assignment_types (
  id            text primary key check (id ~ '^[a-z][a-z_]{1,39}$'),
  name          text not null check (char_length(name) between 2 and 80),
  -- One sentence for the teacher choosing it.
  help          text not null default '' check (char_length(help) <= 300),
  -- What the form starts with; the teacher can change it.
  answer_format text not null default 'files' check (answer_format in ('files', 'text', 'files_and_text')),
  position      integer not null default 0
);
insert into public.assignment_types (id, name, help, answer_format, position) values
  ('write_module', 'Write a Verilog module', 'Students write a module from its description and ports.', 'files', 1),
  ('complete_code', 'Complete missing RTL code', 'Give starter code with gaps. Students fill them in.', 'files', 2),
  ('fix_design', 'Fix an incorrect RTL design', 'Give starter code with mistakes. Students find and correct them.', 'files', 3),
  ('write_testbench', 'Write a testbench', 'Give a working design. Students write the testbench for it.', 'files', 4),
  ('predict_output', 'Predict simulation output', 'Students read the code and write down what a simulation prints. Put the right answer in the private answer key.', 'text', 5),
  ('digital_circuit', 'Implement a digital logic circuit', 'Describe a circuit by its behaviour, truth table or timing. Students build it.', 'files', 6),
  ('full_project', 'Submit a complete RTL project', 'Several files: design, testbench and anything else you ask for.', 'files_and_text', 7);
alter table public.assignment_types enable row level security;
revoke all on public.assignment_types from anon, authenticated;
grant select on public.assignment_types to authenticated;
create policy "assignment types: signed in read" on public.assignment_types for select to authenticated using (true);

-- ------------------------------------------------------------------ assignments: details and specification
alter table public.assignments
  add column type_id text not null default 'write_module' references public.assignment_types (id),
  -- instructions is the problem statement; description is the line or two shown in lists.
  add column description text not null default '' check (char_length(description) <= 2000),
  add column learning_objective text not null default '' check (char_length(learning_objective) <= 2000),
  add column difficulty text check (difficulty in ('beginner', 'intermediate', 'advanced')),
  add column topic_id uuid,
  add column submission_format text not null default 'files' check (submission_format in ('files', 'text', 'files_and_text')),
  -- The files to hand in. Empty: the whole project. Otherwise exactly these, and all of them have to be there.
  add column submission_files text[] not null default '{}' check (cardinality(submission_files) <= 64),
  -- [{ "name", "direction": "input" | "output" | "inout", "width": 1 to 9999, "description"? }]; the module's name is top_module.
  add column ports jsonb not null default '[]',
  add column expected_behaviour text not null default '' check (char_length(expected_behaviour) <= 20000),
  add column timing_requirements text not null default '' check (char_length(timing_requirements) <= 10000),
  add column design_constraints text not null default '' check (char_length(design_constraints) <= 10000),
  -- Public examples: [{ "name", "input"?, "expected"?, "note"? }]. The private ones are in assignment_materials.
  add column sample_tests jsonb not null default '[]',
  -- Percent of the marks taken off for each day (or part of one) after due_at. Shown to students and to whoever marks.
  add column late_penalty numeric(5, 2) not null default 0 check (late_penalty between 0 and 100),
  add column published_at timestamptz,
  add foreign key (course_id, topic_id) references public.course_topics (course_id, id) on delete set null (topic_id),
  drop constraint assignments_status_check,
  -- scheduled: students see it from available_from on, without anybody doing anything then.
  add constraint assignments_status_check check (status in ('draft', 'scheduled', 'published', 'closed', 'archived')),
  add constraint assignments_scheduled check (status <> 'scheduled' or available_from is not null);
create index assignments_topic on public.assignments (topic_id) where topic_id is not null;
create index assignments_type on public.assignments (type_id);
update public.assignments set submission_format = 'text' where kind = 'written';
update public.assignments set published_at = updated_at where status in ('published', 'closed', 'archived');
grant insert (type_id, description, learning_objective, difficulty, topic_id, submission_format, submission_files, ports, expected_behaviour, timing_requirements, design_constraints, sample_tests, late_penalty),
      update (type_id, description, learning_objective, difficulty, topic_id, submission_format, submission_files, ports, expected_behaviour, timing_requirements, design_constraints, sample_tests, late_penalty)
  on public.assignments to authenticated;

alter table public.assignment_materials
  -- As sample_tests, with optional "marks" for the automatic marking of a later phase.
  add column test_cases jsonb not null default '[]',
  add column answer_key text not null default '' check (char_length(answer_key) <= 50000);
grant insert (test_cases, answer_key), update (test_cases, answer_key) on public.assignment_materials to authenticated;

create or replace function private.academic_test_cases_ok(p jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p) is distinct from 'array' then false else jsonb_array_length(p) <= 100 and pg_column_size(p) <= 262144 and not exists (
    select 1 from jsonb_array_elements(p) x
     where case when jsonb_typeof(x) <> 'object' then true else
       coalesce(char_length(btrim(x ->> 'name')) not between 1 and 200, true)
       or exists (select 1 from jsonb_each(x) e where e.key not in ('name', 'input', 'expected', 'note', 'marks') or jsonb_typeof(e.value) <> case e.key when 'marks' then 'number' else 'string' end)
     end) end
$$;

create or replace function private.academic_ports_ok(p jsonb) returns boolean
language sql immutable
set search_path = ''
as $$
  select case when jsonb_typeof(p) is distinct from 'array' then false else jsonb_array_length(p) <= 200 and pg_column_size(p) <= 65536 and not exists (
    select 1 from jsonb_array_elements(p) x
     where case when jsonb_typeof(x) <> 'object' then true else
       coalesce(x ->> 'name' !~ '^[A-Za-z_][A-Za-z0-9_$]{0,127}$', true) or coalesce(x ->> 'direction' not in ('input', 'output', 'inout'), true)
       or coalesce(x ->> 'width' !~ '^[1-9][0-9]{0,3}$', true) or char_length(coalesce(x ->> 'description', '')) > 300
       or exists (select 1 from jsonb_object_keys(x) k where k not in ('name', 'direction', 'width', 'description'))
     end)
    and (select count(*) = count(distinct x ->> 'name') from jsonb_array_elements(p) x) end
$$;

create or replace function private.academic_assignment_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  started boolean;
begin
  if tg_op <> 'INSERT' then
    started := exists (select 1 from public.assignment_submissions s where s.assignment_id = old.id) or exists (select 1 from public.assignment_workspaces w where w.assignment_id = old.id);
  end if;
  if tg_op = 'DELETE' then
    if started then raise exception 'Students have already started this assignment, so it can''t be deleted. Archive it instead.' using errcode = 'check_violation'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and started then
    if new.status in ('draft', 'scheduled') and old.status not in ('draft', 'scheduled') then
      raise exception 'Students have already started this assignment, so it can''t go back to a draft. Close it instead.' using errcode = 'check_violation';
    end if;
    if new.section_id is distinct from old.section_id and new.section_id is not null then
      raise exception 'Students have already started this assignment, so it can''t be moved to one section.' using errcode = 'check_violation';
    end if;
    if new.submission_format <> old.submission_format then
      raise exception 'Students have already started this assignment, so what they hand in can''t change.' using errcode = 'check_violation';
    end if;
  end if;
  if not private.academic_ports_ok(new.ports) then
    raise exception 'Each port needs a different name (letters, digits and _), a direction and a width from 1 to 9999.' using errcode = 'check_violation';
  end if;
  if not private.academic_test_cases_ok(new.sample_tests) then
    raise exception 'Each example needs a name, and there can be at most 100.' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(new.submission_files) f where f is null or f !~ '^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,127}$' or f ~ '\.\.') then
    raise exception 'The files to hand in need simple names, such as rtl/counter.v.' using errcode = 'check_violation';
  end if;
  -- kind is what migration 28 decides by; it follows the format.
  if tg_op = 'INSERT' and new.kind = 'written' and new.submission_format = 'files' then new.submission_format := 'text'; end if;
  new.kind := case when new.submission_format = 'text' then 'written' else 'chip_lab' end;
  if new.published_at is null and (new.status = 'published' or (new.status = 'closed' and tg_op = 'UPDATE')) then new.published_at := now(); end if;
  return new;
end
$$;
create trigger b_guard before insert or update or delete on public.assignments for each row execute function private.academic_assignment_guard();

create or replace function private.academic_materials_guard() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if not private.academic_test_cases_ok(new.test_cases) then
    raise exception 'Each private test case needs a name, and there can be at most 100.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger b_guard before insert or update on public.assignment_materials for each row execute function private.academic_materials_guard();

drop trigger zz_audit on public.assignments;
create trigger zz_audit after insert or update or delete on public.assignments for each row
  execute function private.academic_audit('id', 'title', 'section_id', 'max_marks', 'max_versions', 'status', 'available_from', 'due_at', 'late_until', 'late_penalty');

-- ------------------------------------------------------------------ working copies in Chip Lab
alter table public.chip_lab_designs drop constraint chip_lab_designs_origin_check,
  add constraint chip_lab_designs_origin_check check (origin in ('chip-lab', 'browser-import', 'shared-copy', 'assignment'));

-- Only starting an assignment makes such a project, and it stays one.
create or replace function private.academic_design_origin() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') and (new.origin = 'assignment') is distinct from (tg_op = 'UPDATE' and old.origin = 'assignment') then
    raise exception 'A project becomes assignment work only by starting the assignment.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
-- "tg_op = 'UPDATE' and old…" is safe on insert: old is null there, and false and null is false.
create trigger chip_lab_designs_a_origin before insert or update of origin on public.chip_lab_designs for each row execute function private.academic_design_origin();

-- The limit of 200 designs is for saved designs: assignment work neither counts nor is stopped by it.
create or replace function public.limit_chip_lab_designs() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.origin <> 'assignment' and (select count(*) from public.chip_lab_designs where user_id = new.user_id and origin <> 'assignment') >= 200 then
    raise exception 'You can keep up to 200 designs. Delete one first.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

create or replace function private.academic_no_share() returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.chip_lab_designs d where d.id = new.design_id and d.origin = 'assignment') then
    raise exception 'Assignment work can''t be shared by a link.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger b_assignment before insert on public.chip_lab_shares for each row execute function private.academic_no_share();

create table public.assignment_workspaces (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null,
  course_id      uuid not null,
  assignment_id  uuid not null,
  enrolment_id   uuid not null,
  -- Empty after the project was deleted (for good, or with the account). Starting again makes a new one.
  design_id      uuid unique references public.chip_lab_designs (id) on delete set null,
  started_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (assignment_id, enrolment_id),
  foreign key (course_id, assignment_id) references public.assignments (course_id, id),
  foreign key (course_id, enrolment_id) references public.course_enrolments (course_id, id)
);
create index assignment_workspaces_enrolment on public.assignment_workspaces (enrolment_id);
create index assignment_workspaces_course on public.assignment_workspaces (course_id);
create trigger z_touch before update on public.assignment_workspaces for each row execute function public.touch_updated_at();
alter table public.assignment_workspaces enable row level security;
revoke all on public.assignment_workspaces from anon, authenticated;
grant select on public.assignment_workspaces to authenticated;
create policy "workspaces: own" on public.assignment_workspaces for select to authenticated using (enrolment_id in (select public.academic_my_enrolments()));
-- That it was started, not what is in it: the project itself stays readable by its owner only.
create policy "workspaces: markers read" on public.assignment_workspaces for select to authenticated using (enrolment_id in (select public.academic_enrolments_with('grade')));

-- ------------------------------------------------------------------ submissions
alter table public.assignment_submissions
  add column status text not null default 'submitted' check (status in ('submitted', 'returned', 'reviewed')),
  -- What the student has to change, when it was returned. Visible at once, unlike feedback.
  add column return_note text check (char_length(return_note) <= 5000),
  -- One more is allowed each time it is returned with no attempts left.
  add column extra_versions integer not null default 0 check (extra_versions between 0 and 100);
alter table public.submission_versions
  add column submitted_by uuid default auth.uid() references auth.users (id) on delete set null,
  -- The last simulation the student's browser reported for this project. Useful to look at; not proof, because a browser can report anything.
  add column practice_run jsonb check (pg_column_size(practice_run) <= 65536);
create index submission_versions_submitted_by on public.submission_versions (submitted_by);
update public.submission_versions v set submitted_by = m.user_id from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where e.id = v.enrolment_id;

-- Handed in is handed in: not even a function of ours changes or deletes a version. (An account that is deleted takes its id off.)
create or replace function private.academic_version_frozen() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.submitted_by is null and (to_jsonb(new) - 'submitted_by') = (to_jsonb(old) - 'submitted_by') then return new; end if;
  raise exception 'What was handed in can''t be changed.' using errcode = 'check_violation';
end
$$;
create trigger a_frozen before update or delete on public.submission_versions for each row execute function private.academic_version_frozen();

drop trigger zz_audit on public.assignment_submissions;
create trigger zz_audit after insert or update or delete on public.assignment_submissions for each row
  execute function private.academic_audit('id', 'assignment_id', 'enrolment_id', 'current_version', 'is_late', 'status');

-- ------------------------------------------------------------------ who sees an assignment
-- Assignments the caller worked on as a student: they stay readable after they are archived.
create or replace function public.academic_my_past_assignments() returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select w.assignment_id from public.assignment_workspaces w where w.enrolment_id in (select public.academic_my_enrolments())
  union select s.assignment_id from public.assignment_submissions s where s.enrolment_id in (select public.academic_my_enrolments())
$$;
drop policy "assignments: students read published ones" on public.assignments;
create policy "assignments: students read published ones" on public.assignments for select to authenticated
  using ((status in ('published', 'closed', 'scheduled') or (status = 'archived' and id in (select public.academic_my_past_assignments())))
         and (available_from is null or available_from <= now()) and course_id in (select public.academic_my_courses())
         and (section_id is null or section_id in (select public.academic_my_sections())));

-- The student's enrolment for an assignment they may see now, or a refusal.
create or replace function private.academic_assignment_enrolment(p_assignment uuid) returns public.course_enrolments
language plpgsql stable security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
  e public.course_enrolments%rowtype;
begin
  select * into a from public.assignments x where x.id = p_assignment and x.status in ('published', 'closed', 'scheduled') and (x.available_from is null or x.available_from <= clock_timestamp());
  select * into e from private.academic_my_enrolment_rows() x where x.course_id = a.course_id and x.status = 'active' and (a.section_id is null or x.section_id = a.section_id);
  if a.id is null or e.id is null then perform private.academic_denied(); end if;
  return e;
end
$$;

-- Whether work is taken at this moment (the student's own limits aside). The time is the database's.
create or replace function private.academic_assignment_open(a public.assignments, p_at timestamptz) returns boolean
language sql stable security definer
set search_path = ''
as $$
  select a.status in ('published', 'scheduled') and p_at >= coalesce(a.available_from, '-infinity') and p_at <= coalesce(a.late_until, a.due_at, 'infinity')
     and exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active')
$$;

-- ------------------------------------------------------------------ starting
-- A module with the required ports and nothing in it, for an assignment without starter files.
create or replace function private.academic_empty_module(p_name text, p_ports jsonb) returns text
language sql immutable
set search_path = ''
as $$
  select 'module ' || p_name || ' (' || chr(10)
      || coalesce((select string_agg('  ' || (x ->> 'direction') || case when (x ->> 'width')::int > 1 then ' [' || ((x ->> 'width')::int - 1) || ':0]' else '' end || ' ' || (x ->> 'name'), ',' || chr(10) order by n)
                     from jsonb_array_elements(p_ports) with ordinality t (x, n)) || chr(10), '')
      || ');' || chr(10) || chr(10) || '  // Write your design here.' || chr(10) || chr(10) || 'endmodule' || chr(10)
$$;

-- Opens the caller's working copy, and makes it the first time. Returns { design_id, created }.
create or replace function public.academic_start_assignment(p_assignment uuid) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
  e public.course_enrolments%rowtype := private.academic_assignment_enrolment(p_assignment);
  w public.assignment_workspaces%rowtype;
  d uuid;
  f jsonb;
  top text;
begin
  select * into a from public.assignments where id = p_assignment;
  if a.submission_format = 'text' then
    raise exception 'This assignment is answered in writing on its own page.' using errcode = 'check_violation';
  end if;
  -- One start at a time per student (two tabs).
  perform 1 from public.course_enrolments where id = e.id for update;
  select * into w from public.assignment_workspaces where assignment_id = a.id and enrolment_id = e.id;
  if w.design_id is not null then
    -- Out of the trash, if it was put there.
    update public.chip_lab_designs set deleted_at = null, client_updated_at = greatest(client_updated_at, now()) where id = w.design_id and user_id = auth.uid() and deleted_at is not null;
    return jsonb_build_object('design_id', w.design_id, 'created', false);
  end if;
  if not private.academic_assignment_open(a, clock_timestamp()) then
    raise exception 'This assignment is closed.' using errcode = 'check_violation';
  end if;
  top := coalesce(a.top_module, 'solution');
  f := case when a.starter_files <> '{}'::jsonb then a.starter_files else jsonb_build_object(left(top, 100) || '.v', private.academic_empty_module(top, a.ports)) end;
  insert into public.chip_lab_designs (user_id, client_id, name, description, kind, language, files, top_module, origin, client_updated_at)
  values (auth.uid(), 'a-' || replace(gen_random_uuid()::text, '-', ''), left(btrim(a.title), 120), '', 'hdl',
          case when exists (select 1 from jsonb_object_keys(f) k where k ~* '\.svh?$') then 'systemverilog' else 'verilog' end, f,
          case when char_length(a.top_module) <= 64 then a.top_module end, 'assignment', now())
  returning id into d;
  insert into public.assignment_workspaces (institution_id, course_id, assignment_id, enrolment_id, design_id) values (a.institution_id, a.course_id, a.id, e.id, d)
  on conflict (assignment_id, enrolment_id) do update set design_id = excluded.design_id;
  return jsonb_build_object('design_id', d, 'created', true);
end
$$;

-- ------------------------------------------------------------------ handing in
-- As in migration 28 (the same arguments, behind the same limit of 60 an hour), and: files come from the working copy when none are
-- named, only the files asked for are kept, the format is enforced, and the last reported simulation is kept with the version.
create or replace function private.academic_submit_assignment_impl(p_assignment uuid, p_design uuid default null, p_files jsonb default null, p_top_module text default null, p_text text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
  e public.course_enrolments%rowtype := private.academic_assignment_enrolment(p_assignment);
  s public.assignment_submissions%rowtype;
  d public.chip_lab_designs%rowtype;
  f jsonb := coalesce(p_files, '{}'::jsonb);
  top text := nullif(btrim(p_top_module), '');
  t timestamptz := clock_timestamp();
  late boolean;
  missing text;
  design uuid := p_design;
  run jsonb;
begin
  -- Locked, so that a deadline changed at this moment counts either way, not half.
  select * into a from public.assignments where id = p_assignment for share;
  if not private.academic_assignment_open(a, t) then
    raise exception 'This assignment is closed.' using errcode = 'check_violation';
  end if;
  late := a.due_at is not null and t > a.due_at;
  if a.submission_format = 'text' then
    f := '{}'; design := null; top := null;
  elsif design is null and f = '{}'::jsonb then
    select w.design_id into design from public.assignment_workspaces w where w.assignment_id = a.id and w.enrolment_id = e.id;
  end if;
  if design is not null then
    select * into d from public.chip_lab_designs where id = design and user_id = auth.uid();
    if not found then perform private.academic_denied(); end if;
    f := d.files;
    top := coalesce(top, d.top_module);
    select jsonb_build_object('verdict', r.verdict, 'status', r.status, 'testbench', r.testbench, 'at', r.created_at, 'errors', r.errors, 'warnings', r.warnings, 'same_version', r.design_revision = d.revision,
                              'passed', r.summary -> 'passed', 'failed', r.summary -> 'failed')
      into run from public.chip_lab_runs r where r.design_id = d.id and r.user_id = auth.uid() and r.kind = 'simulate' order by r.created_at desc limit 1;
  end if;
  if f <> '{}'::jsonb and (pg_column_size(f) > 1048576 or not public.chip_lab_files_ok(f)) then
    raise exception 'Files must be 1 to 64 text files, under 1 MB together.' using errcode = 'check_violation';
  end if;
  if f <> '{}'::jsonb and cardinality(a.submission_files) > 0 then
    select string_agg(x, ', ' order by x) into missing from unnest(a.submission_files) x where btrim(coalesce(f ->> x, '')) = '';
    if missing is not null then raise exception 'These files are missing or empty: %.', missing using errcode = 'check_violation'; end if;
    -- The settings file says how the project is put together, so it goes along.
    select jsonb_object_agg(x.key, x.value) into f from jsonb_each(f) x where x.key = any (a.submission_files) or x.key = 'chiplab.project.json';
  end if;
  if a.submission_format <> 'text' and not exists (select 1 from jsonb_each_text(f) x where btrim(x.value) <> '') then
    raise exception 'There is nothing to hand in yet.' using errcode = 'check_violation';
  end if;
  if a.submission_format <> 'files' and nullif(btrim(p_text), '') is null then
    raise exception 'Write your answer before you hand it in.' using errcode = 'check_violation';
  end if;
  insert into public.assignment_submissions (institution_id, course_id, assignment_id, enrolment_id)
  values (a.institution_id, a.course_id, a.id, e.id) on conflict (assignment_id, enrolment_id) do nothing;
  select * into s from public.assignment_submissions where assignment_id = a.id and enrolment_id = e.id for update;
  if s.current_version >= a.max_versions + s.extra_versions then
    raise exception 'You have handed this in % times, which is the limit.', a.max_versions + s.extra_versions using errcode = 'check_violation';
  end if;
  insert into public.submission_versions (submission_id, enrolment_id, version_number, files, top_module, answer_text, design_id, design_revision, content_sha256, is_late, submitted_at, submitted_by, practice_run)
  values (s.id, e.id, s.current_version + 1, f, top, nullif(p_text, ''), d.id, d.revision,
          encode(extensions.digest(f::text || chr(10) || coalesce(p_text, ''), 'sha256'), 'hex'), late, t, auth.uid(), run);
  update public.assignment_submissions set current_version = s.current_version + 1, submitted_at = t, is_late = late, status = 'submitted', return_note = null where id = s.id;
  return jsonb_build_object('submission_id', s.id, 'version_number', s.current_version + 1, 'submitted_at', t, 'is_late', late);
end
$$;

-- What the page calls. p_revision is the saved state of the working copy that the student looked at when confirming: if the project was
-- saved again since (another tab), nothing is handed in.
create or replace function public.academic_hand_in(p_assignment uuid, p_revision integer default null, p_text text default null) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  e public.course_enrolments%rowtype := private.academic_assignment_enrolment(p_assignment);
  now_at integer;
begin
  if (select submission_format from public.assignments where id = p_assignment) <> 'text' then
    select d.revision into now_at from public.assignment_workspaces w join public.chip_lab_designs d on d.id = w.design_id
     where w.assignment_id = p_assignment and w.enrolment_id = e.id and d.user_id = auth.uid() for share of d;
    if now_at is null then raise exception 'Start the assignment first.' using errcode = 'check_violation'; end if;
    if p_revision is distinct from now_at then
      raise exception 'Your code was saved again after you opened this page. Look at it once more, then hand it in.' using errcode = 'check_violation';
    end if;
  end if;
  return private.academic_submit_assignment_impl(p_assignment, null, null, null, p_text);
end
$$;

-- ------------------------------------------------------------------ reviewing
-- reviewed: looked at, with marks if given (they stay hidden until released). returned: the student is asked for another version, with a
-- note they see at once. submitted: back to the list of what is waiting.
create or replace function public.academic_review_submission(p_submission uuid, p_status text, p_note text default null, p_marks numeric default null) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  s public.assignment_submissions%rowtype;
  a public.assignments%rowtype;
  who uuid;
begin
  select * into s from public.assignment_submissions where id = p_submission for update;
  if not found or s.enrolment_id not in (select public.academic_enrolments_with('grade')) or private.academic_is_own_enrolment(s.enrolment_id) then perform private.academic_denied(); end if;
  if p_status is null or p_status not in ('submitted', 'reviewed', 'returned') then raise exception 'Choose reviewed or returned.' using errcode = 'check_violation'; end if;
  if p_status = 'returned' and nullif(btrim(p_note), '') is null then raise exception 'Say what the student should change.' using errcode = 'check_violation'; end if;
  select * into a from public.assignments where id = s.assignment_id;
  if p_marks is not null then
    perform private.academic_record_grade_impl((select g.id from public.grade_items g where g.assignment_id = a.id), s.enrolment_id, p_marks, 'final');
  end if;
  update public.assignment_submissions
     set status = p_status, return_note = case when p_status = 'returned' then btrim(p_note) end,
         extra_versions = case when p_status = 'returned' and s.status <> 'returned' and s.current_version >= a.max_versions + s.extra_versions then least(s.extra_versions + 1, 100) else s.extra_versions end
   where id = s.id;
  if p_status = 'returned' and s.status <> 'returned' then
    select m.user_id into who from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id where e.id = s.enrolment_id;
    perform private.academic_notify(who, 'submission_returned', s.institution_id, jsonb_build_object('assignment', a.title, 'assignment_id', a.id, 'course_id', a.course_id), false);
  end if;
end
$$;

-- ------------------------------------------------------------------ what the pages read
-- One assignment as the caller sees it as a student. As the caller, so Row Level Security picks every part of it: marks and feedback
-- are there once they are released, and the working copy is the caller's own.
create or replace function public.academic_my_assignment(p_assignment uuid) returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select jsonb_build_object(
      'assignment', to_jsonb(a) - 'created_by' - 'kind',
      'type', (select t.name from public.assignment_types t where t.id = a.type_id),
      'topic', (select t.title from public.course_topics t where t.id = a.topic_id),
      'course', jsonb_build_object('id', c.id, 'code', c.code, 'title', c.title, 'status', c.status),
      'now', now(),
      'open', a.status in ('published', 'scheduled') and c.status = 'active' and now() <= coalesce(a.late_until, a.due_at, 'infinity'),
      'closes_at', coalesce(a.late_until, a.due_at),
      'workspace', (select jsonb_build_object('design_id', d.id, 'revision', d.revision, 'saved_at', d.updated_at, 'started_at', w.started_at, 'files', (select jsonb_agg(k order by k) from jsonb_object_keys(d.files) k))
                      from public.assignment_workspaces w join public.chip_lab_designs d on d.id = w.design_id where w.assignment_id = a.id and w.enrolment_id in (select public.academic_my_enrolments())),
      'submission', (select jsonb_build_object('id', s.id, 'status', s.status, 'return_note', s.return_note, 'versions', s.current_version, 'allowed', a.max_versions + s.extra_versions, 'submitted_at', s.submitted_at, 'is_late', s.is_late)
                       from public.assignment_submissions s where s.assignment_id = a.id and s.enrolment_id in (select public.academic_my_enrolments())),
      'versions', (select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'version_number', v.version_number, 'submitted_at', v.submitted_at, 'is_late', v.is_late,
                                                                 'files', (select count(*) from jsonb_object_keys(v.files)), 'practice_run', v.practice_run) order by v.version_number desc), '[]')
                     from public.submission_versions v join public.assignment_submissions s on s.id = v.submission_id where s.assignment_id = a.id and v.enrolment_id in (select public.academic_my_enrolments())),
      'released', exists (select 1 from public.grade_items g where g.assignment_id = a.id and g.id in (select public.academic_released_items())),
      'marks', (select r.marks from public.grade_entries r join public.grade_items g on g.id = r.grade_item_id
                 where g.assignment_id = a.id and g.id in (select public.academic_released_items()) and r.enrolment_id in (select public.academic_my_enrolments())),
      'feedback', (select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'at', f.updated_at, 'version_id', f.submission_version_id) order by f.created_at), '[]')
                     from public.teacher_feedback f join public.grade_items g on g.id = f.grade_item_id
                    where g.assignment_id = a.id and f.status = 'published' and g.id in (select public.academic_released_items()) and f.enrolment_id in (select public.academic_my_enrolments())))
    from public.assignments a join public.courses c on c.id = a.course_id
   where a.id = p_assignment and a.course_id in (select public.academic_my_courses())
$$;

-- A student's assignments, of one course or of all.
create or replace function public.academic_student_assignments(p_course uuid default null) returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', a.id, 'course_id', a.course_id, 'course', c.code, 'title', a.title, 'description', a.description, 'type', t.name, 'difficulty', a.difficulty, 'max_marks', a.max_marks, 'due_at', a.due_at,
      'closes_at', coalesce(a.late_until, a.due_at), 'open', a.status in ('published', 'scheduled') and c.status = 'active' and now() <= coalesce(a.late_until, a.due_at, 'infinity'),
      'started', exists (select 1 from public.assignment_workspaces w where w.assignment_id = a.id and w.enrolment_id in (select public.academic_my_enrolments())),
      'submission', s.status, 'versions', coalesce(s.current_version, 0), 'is_late', s.is_late, 'submitted_at', s.submitted_at,
      'marks', (select r.marks from public.grade_entries r join public.grade_items g on g.id = r.grade_item_id
                 where g.assignment_id = a.id and g.id in (select public.academic_released_items()) and r.enrolment_id in (select public.academic_my_enrolments())))
      order by a.due_at nulls last, a.created_at), '[]')
    from public.assignments a join public.courses c on c.id = a.course_id join public.assignment_types t on t.id = a.type_id
    left join public.assignment_submissions s on s.assignment_id = a.id and s.enrolment_id in (select public.academic_my_enrolments())
   where a.course_id in (select public.academic_my_courses()) and (p_course is null or a.course_id = p_course)
$$;

-- The assignments of a course for its staff, with how many students handed in and how many of those wait for a look.
create or replace function public.academic_list_assignments(p_course uuid) returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_course is null or p_course not in (select public.academic_courses_with('view')) then perform private.academic_denied(); end if;
  return (
    with mine as (select e.id, e.section_id from public.course_enrolments e where e.course_id = p_course and e.status = 'active' and e.id in (select public.academic_enrolments_with('grade')))
    select jsonb_build_object('now', now(), 'rows', coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'title', a.title, 'type', t.name, 'difficulty', a.difficulty, 'status', a.status, 'section_id', a.section_id, 'section', s.name, 'topic', p.title, 'max_marks', a.max_marks,
        'available_from', a.available_from, 'due_at', a.due_at, 'late_until', a.late_until, 'released', coalesce(g.released_at <= now(), false),
        'can_edit', public.academic_can(a.course_id, a.section_id, 'manage_activities'), 'can_grade', exists (select 1 from mine) or public.academic_can(a.course_id, a.section_id, 'grade'),
        'students', (select count(*) from mine m where a.section_id is null or m.section_id = a.section_id),
        'handed_in', (select count(*) from public.assignment_submissions x where x.assignment_id = a.id and x.current_version > 0 and x.enrolment_id in (select id from mine)),
        'waiting', (select count(*) from public.assignment_submissions x where x.assignment_id = a.id and x.current_version > 0 and x.status = 'submitted' and x.enrolment_id in (select id from mine)))
        order by a.due_at desc nulls first, a.created_at desc), '[]'))
      from public.assignments a join public.assignment_types t on t.id = a.type_id left join public.course_sections s on s.id = a.section_id left join public.course_topics p on p.id = a.topic_id
      left join public.grade_items g on g.assignment_id = a.id
     where a.course_id = p_course and (a.status <> 'draft' or public.academic_can(a.course_id, a.section_id, 'manage_activities')));
end
$$;

-- Every student the caller may mark, with where they are. p_state: not_started, started, submitted, returned, reviewed or late.
create or replace function public.academic_assignment_submissions(p_assignment uuid, p_state text default null, p_section uuid default null, p_search text default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
  q text := lower(nullif(btrim(p_search), ''));
begin
  select * into a from public.assignments where id = p_assignment;
  if a.id is null or a.course_id not in (select public.academic_courses_with('grade')) then perform private.academic_denied(); end if;
  return (
    with everybody as materialized (
      select e.id, e.section_id, sec.name as section, m.display_name as name, m.roll_number, s.id as submission_id, coalesce(s.current_version, 0) as versions, s.submitted_at, coalesce(s.is_late, false) as is_late, s.return_note,
             a.max_versions + coalesce(s.extra_versions, 0) as allowed, w.started_at, r.marks, r.status as marks_status,
             case when coalesce(s.current_version, 0) > 0 then s.status when w.id is not null then 'started' else 'not_started' end as state,
             lower(coalesce(m.roll_number, m.display_name, '')) as sort
        from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id
        left join public.course_sections sec on sec.id = e.section_id
        left join public.assignment_submissions s on s.assignment_id = a.id and s.enrolment_id = e.id
        left join public.assignment_workspaces w on w.assignment_id = a.id and w.enrolment_id = e.id
        left join public.grade_items g on g.assignment_id = a.id left join public.grade_entries r on r.grade_item_id = g.id and r.enrolment_id = e.id
       where e.course_id = a.course_id and e.id in (select public.academic_enrolments_with('grade'))
         -- Work of somebody who left the course, or moved to another section, stays in the list.
         and ((e.status = 'active' and (a.section_id is null or e.section_id = a.section_id)) or s.current_version > 0)
    ), hit as (
      select * from everybody x where (p_state is null or x.state = p_state or (p_state = 'late' and x.is_late)) and (p_section is null or x.section_id = p_section)
         -- One student by id, for the page about their work.
         and (q is null or position(q in lower(concat_ws(' ', x.name, x.roll_number))) > 0 or x.id::text = q)
    )
    select jsonb_build_object('total', (select count(*) from hit),
      'counts', (select jsonb_build_object('all', count(*), 'not_started', count(*) filter (where state = 'not_started'), 'started', count(*) filter (where state = 'started'), 'submitted', count(*) filter (where state = 'submitted'),
                                           'returned', count(*) filter (where state = 'returned'), 'reviewed', count(*) filter (where state = 'reviewed'), 'late', count(*) filter (where is_late), 'marked', count(marks)) from everybody),
      'grade_item_id', (select g.id from public.grade_items g where g.assignment_id = a.id), 'released_at', (select g.released_at from public.grade_items g where g.assignment_id = a.id),
      'can_release', public.academic_can(a.course_id, a.section_id, 'release_grades'),
      'rows', coalesce((select jsonb_agg(to_jsonb(h) - 'sort' order by h.sort, h.id) from (select * from hit order by sort, id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) h), '[]')));
end
$$;

-- ------------------------------------------------------------------ functions of earlier migrations, extended in place
do $$
declare
  r record;
  body text;
begin
  for r in select * from (values
    ('public.academic_student_items(uuid)', $x$a.status = 'published' and (a.available_from is null or a.available_from <= now()) and a.due_at > now()$x$,
                                            $x$a.status in ('published', 'scheduled') and (a.available_from is null or a.available_from <= now()) and a.due_at > now()$x$),
    ('public.academic_course_rights(uuid)', $x$'assign_assistants', 'manage_staff'$x$, $x$'assign_assistants', 'manage_staff', 'manage_activities', 'grade', 'release_grades'$x$),
    ('public.academic_course_overview(uuid)', $x$'materials', (select$x$, $x$'assignments', (select count(*) from public.assignments where course_id = p_course and status not in ('draft', 'archived')),
    'materials', (select$x$),
    ('private.academic_label(text, uuid)', $x$when 'course_topics' then$x$, $x$when 'assignments' then (select title from public.assignments where id = p_id)
    when 'assignment_submissions' then (select a.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.assignment_submissions s join public.assignments a on a.id = s.assignment_id
                                          join public.course_enrolments e on e.id = s.enrolment_id join public.institution_memberships m on m.id = e.membership_id where s.id = p_id)
    when 'grade_items' then (select title from public.grade_items where id = p_id)
    when 'grade_entries' then (select g.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.grade_entries r join public.grade_items g on g.id = r.grade_item_id
                                 join public.course_enrolments e on e.id = r.enrolment_id join public.institution_memberships m on m.id = e.membership_id where r.id = p_id)
    when 'teacher_feedback' then (select g.title || ', ' || coalesce(m.display_name, m.roll_number, '') from public.teacher_feedback f join public.grade_items g on g.id = f.grade_item_id
                                    join public.course_enrolments e on e.id = f.enrolment_id join public.institution_memberships m on m.id = e.membership_id where f.id = p_id)
    when 'course_topics' then$x$),
    ('public.academic_export_my_data()', $x$'submissions', (select$x$, $x$'assignment_workspaces', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.assignment_workspaces x where x.enrolment_id = any (mine)),
    'submissions', (select$x$)
  ) t (fn, spot, instead) loop
    body := pg_get_functiondef(r.fn::regprocedure);
    if position(r.spot in body) = 0 then raise exception '% is not the version this file expects. Nothing was changed.', r.fn; end if;
    execute replace(body, r.spot, r.instead);
  end loop;
end $$;

-- ------------------------------------------------------------------ notifications
alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff', 'assignment_published', 'submission_returned', 'marks_released'));
-- On the site only. An assignment that opens later by itself appears on the students' pages then, without a notification: nothing runs at that moment.
create or replace function private.academic_notify_assignment() returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
begin
  if tg_table_name = 'assignments' then
    if new.status <> 'published' or new.available_from > now() or (tg_op = 'UPDATE' and old.published_at is not null) then return null; end if;
    a := new;
  else
    if new.assignment_id is null or new.released_at is null or old.released_at is not null then return null; end if;
    select * into a from public.assignments where id = new.assignment_id;
  end if;
  if not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then return null; end if;
  perform private.academic_notify(m.user_id, case tg_table_name when 'assignments' then 'assignment_published' else 'marks_released' end, a.institution_id,
                                  jsonb_build_object('assignment', a.title, 'assignment_id', a.id, 'course_id', a.course_id, 'due_at', a.due_at), false)
     from public.course_enrolments e join public.institution_memberships m on m.id = e.membership_id
    where e.course_id = a.course_id and e.status = 'active' and m.status = 'active' and (a.section_id is null or e.section_id = a.section_id)
      and (tg_table_name = 'assignments' or exists (select 1 from public.grade_entries r join public.grade_items g on g.id = r.grade_item_id where g.assignment_id = a.id and r.enrolment_id = e.id));
  return null;
end
$$;
create trigger zz_notify after insert or update of status, available_from on public.assignments for each row execute function private.academic_notify_assignment();
create trigger zz_notify after update of released_at on public.grade_items for each row execute function private.academic_notify_assignment();

-- ------------------------------------------------------------------ rights
do $$
declare
  f text;
  slow constant text := 'Too many requests in a short time. Please wait a few minutes and try again.';
begin
  foreach f in array array[
    'public.academic_my_past_assignments()', 'public.academic_start_assignment(uuid)', 'public.academic_hand_in(uuid, integer, text)', 'public.academic_review_submission(uuid, text, text, numeric)',
    'public.academic_my_assignment(uuid)', 'public.academic_student_assignments(uuid)', 'public.academic_list_assignments(uuid)',
    'public.academic_assignment_submissions(uuid, text, uuid, text, integer, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  perform private.add_rate_limit('public.academic_start_assignment(uuid)'::regprocedure, 'user', 300, 3600, slow);
  perform private.add_rate_limit('public.academic_hand_in(uuid, integer, text)'::regprocedure, 'user', 60, 3600, 'You have handed in a lot in the last hour. Please wait a few minutes.');
  perform private.add_rate_limit('public.academic_review_submission(uuid, text, text, numeric)'::regprocedure, 'user', 5000, 3600, slow);
end $$;
revoke all on all functions in schema private from public, anon, authenticated;
