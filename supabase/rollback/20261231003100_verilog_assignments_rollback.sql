-- Undoes 20261231003100 (Verilog assignments). Run it only in the SQL Editor, and before the rollback of migration 30.
--
-- It DELETES the specification of assignments (ports, behaviour, examples), private test cases and answer keys, which student started what,
-- the state of submissions (returned, reviewed) and the practice results kept with them. Assignments, submissions, their versions, marks
-- and feedback stay. Students' working copies stay too: they become ordinary saved designs of the student. Scheduled assignments become drafts.
-- As soon as there is an assignment it stops, unless you say that you mean it by running this line first in the same query:
--     set local semitree.delete_assignment_data = 'yes';
do $$
begin
  if to_regclass('public.assignment_workspaces') is null then raise exception 'Verilog assignments aren''t here. Nothing was changed.'; end if;
  if to_regclass('public.evaluation_jobs') is not null then raise exception 'Undo automatic evaluation (migration 32) first. Nothing was changed.'; end if;
  if exists (select 1 from public.assignments) and coalesce(current_setting('semitree.delete_assignment_data', true), '') <> 'yes' then
    raise exception 'There are assignments. Nothing was changed. Read the top of this file first.';
  end if;
end $$;

drop trigger zz_notify on public.assignments;
drop trigger zz_notify on public.grade_items;
drop trigger b_guard on public.assignments;
drop trigger b_guard on public.assignment_materials;
drop trigger a_frozen on public.submission_versions;
drop trigger b_assignment on public.chip_lab_shares;
drop trigger chip_lab_designs_a_origin on public.chip_lab_designs;
drop trigger zz_audit on public.assignments;
drop trigger zz_audit on public.assignment_submissions;
delete from public.notifications where kind in ('assignment_published', 'submission_returned', 'marks_released');
alter table public.notifications drop constraint notifications_kind_check, add constraint notifications_kind_check check (kind in (
  'invitation', 'invitation_accepted', 'invitation_declined', 'membership_added', 'membership_changed', 'college_approved', 'college_rejected', 'college_suspended',
  'course_enrolled', 'course_removed', 'course_staff'));

-- The functions that were extended in place.
do $$
declare
  r record;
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
    execute replace(pg_get_functiondef(r.fn::regprocedure), r.instead, r.spot);
  end loop;
end $$;
create or replace function private.academic_submit_assignment_impl(p_assignment uuid, p_design uuid default null, p_files jsonb default null, p_top_module text default null, p_text text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  a public.assignments%rowtype;
  e public.course_enrolments%rowtype;
  s public.assignment_submissions%rowtype;
  d public.chip_lab_designs%rowtype;
  f jsonb := coalesce(p_files, '{}'::jsonb);
  top text := nullif(btrim(p_top_module), '');
  t timestamptz := clock_timestamp();
  late boolean;
begin
  select * into a from public.assignments where id = p_assignment and status in ('published', 'closed') and (available_from is null or available_from <= t);
  select * into e from private.academic_my_enrolment_rows() x where x.course_id = a.course_id and x.status = 'active' and (a.section_id is null or x.section_id = a.section_id);
  if a.id is null or e.id is null then perform private.academic_denied(); end if;
  if a.status <> 'published' or t > coalesce(a.late_until, a.due_at, 'infinity'::timestamptz)
     or not exists (select 1 from public.courses c where c.id = a.course_id and c.status = 'active') then
    raise exception 'This assignment is closed.' using errcode = 'check_violation';
  end if;
  late := a.due_at is not null and t > a.due_at;
  if p_design is not null then
    select * into d from public.chip_lab_designs where id = p_design and user_id = auth.uid();
    if not found then perform private.academic_denied(); end if;
    f := d.files;
    top := coalesce(top, d.top_module);
  end if;
  if f <> '{}'::jsonb and (pg_column_size(f) > 1048576 or not public.chip_lab_files_ok(f)) then
    raise exception 'Files must be 1 to 64 text files, under 1 MB together.' using errcode = 'check_violation';
  end if;
  if (a.kind = 'chip_lab' and f = '{}'::jsonb) or (f = '{}'::jsonb and nullif(btrim(p_text), '') is null) then
    raise exception 'There is nothing to hand in yet.' using errcode = 'check_violation';
  end if;
  insert into public.assignment_submissions (institution_id, course_id, assignment_id, enrolment_id)
  values (a.institution_id, a.course_id, a.id, e.id) on conflict (assignment_id, enrolment_id) do nothing;
  select * into s from public.assignment_submissions where assignment_id = a.id and enrolment_id = e.id for update;
  if s.current_version >= a.max_versions then
    raise exception 'You have handed this in % times, which is the limit.', a.max_versions using errcode = 'check_violation';
  end if;
  insert into public.submission_versions (submission_id, enrolment_id, version_number, files, top_module, answer_text, design_id, design_revision, content_sha256, is_late, submitted_at)
  values (s.id, e.id, s.current_version + 1, f, top, nullif(p_text, ''), d.id, d.revision,
          encode(extensions.digest(f::text || chr(10) || coalesce(p_text, ''), 'sha256'), 'hex'), late, t);
  update public.assignment_submissions set current_version = s.current_version + 1, submitted_at = t, is_late = late where id = s.id;
  return jsonb_build_object('submission_id', s.id, 'version_number', s.current_version + 1, 'submitted_at', t, 'is_late', late);
end
$$;
create or replace function public.limit_chip_lab_designs() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select count(*) from public.chip_lab_designs where user_id = new.user_id) >= 200 then
    raise exception 'You can keep up to 200 designs. Delete one first.' using errcode = 'check_violation';
  end if;
  return new;
end
$$;

drop policy "assignments: students read published ones" on public.assignments;
create policy "assignments: students read published ones" on public.assignments for select to authenticated
  using (status in ('published', 'closed') and (available_from is null or available_from <= now()) and course_id in (select public.academic_my_courses())
         and (section_id is null or section_id in (select public.academic_my_sections())));

drop function public.academic_start_assignment(uuid), private.academic_start_assignment_impl(uuid), public.academic_hand_in(uuid, integer, text), private.academic_hand_in_impl(uuid, integer, text),
  public.academic_review_submission(uuid, text, text, numeric), private.academic_review_submission_impl(uuid, text, text, numeric), public.academic_my_assignment(uuid), public.academic_student_assignments(uuid),
  public.academic_list_assignments(uuid), public.academic_assignment_submissions(uuid, text, uuid, text, integer, integer), public.academic_my_past_assignments(),
  private.academic_assignment_open(public.assignments, timestamptz), private.academic_assignment_enrolment(uuid), private.academic_empty_module(text, jsonb), private.academic_assignment_guard(),
  private.academic_materials_guard(), private.academic_test_cases_ok(jsonb), private.academic_ports_ok(jsonb), private.academic_design_origin(), private.academic_no_share(), private.academic_version_frozen(),
  private.academic_notify_assignment();

drop table public.assignment_workspaces;
-- Everybody keeps their code. (client_updated_at as it is, so that nothing else about the project changes but its revision.)
update public.chip_lab_designs set origin = 'chip-lab' where origin = 'assignment';
alter table public.chip_lab_designs drop constraint chip_lab_designs_origin_check, add constraint chip_lab_designs_origin_check check (origin in ('chip-lab', 'browser-import', 'shared-copy'));

alter table public.submission_versions drop column submitted_by, drop column practice_run;
alter table public.assignment_submissions drop column status, drop column return_note, drop column extra_versions;
alter table public.assignment_materials drop column test_cases, drop column answer_key;
update public.assignments set status = 'draft' where status = 'scheduled';
alter table public.assignments
  drop constraint assignments_scheduled, drop constraint assignments_status_check, drop constraint assignments_course_id_topic_id_fkey,
  drop column type_id, drop column description, drop column learning_objective, drop column difficulty, drop column topic_id, drop column submission_format, drop column submission_files, drop column ports,
  drop column expected_behaviour, drop column timing_requirements, drop column design_constraints, drop column sample_tests, drop column late_penalty, drop column published_at,
  add constraint assignments_status_check check (status in ('draft', 'published', 'closed', 'archived'));
drop table public.assignment_types;
create trigger zz_audit after insert or update or delete on public.assignments for each row execute function private.academic_audit('id', 'title', 'section_id', 'max_marks', 'max_versions', 'status', 'available_from', 'due_at', 'late_until');
create trigger zz_audit after insert or update or delete on public.assignment_submissions for each row execute function private.academic_audit('id', 'assignment_id', 'enrolment_id', 'current_version', 'is_late');
revoke all on all functions in schema private from public, anon, authenticated;
