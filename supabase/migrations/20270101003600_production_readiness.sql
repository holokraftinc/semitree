-- Production readiness (migration 36). Needs migrations 26 to 35. See docs/PRODUCTION_READINESS.md.
--
-- What the audit of the whole platform found in the database. No table or column goes away. The only rows changed are invitations of accounts that were already deleted.

-- ------------------------------------------------------------------ indexes
-- Deleting a saved design or a run looked through these tables from start to end.
create index if not exists chip_lab_jobs_design on public.chip_lab_jobs (design_id);
create index if not exists chip_lab_git_audit_design on public.chip_lab_git_audit (design_id) where design_id is not null;
create index if not exists chip_lab_artifacts_source_run on public.chip_lab_artifacts (source_run_id) where source_run_id is not null;

-- -------------------------------------------------- totals of a large course
-- The same rules and results as in migration 35, in a form that stays fast: with 600 students and 20 columns the database compared every
-- cell with every attempt (52 million comparisons, 3 to 20 seconds). Now each cell looks up its own attempt, and each student is added up once.
-- p_detail: also the marks given by hand and for code, which need every answer of an attempt. The pages that only count leave them out.
create or replace function private.academic_cells(p_course uuid, p_enrolments uuid[], p_released boolean, p_detail boolean)
returns table (enrolment_id uuid, item_id uuid, category text, weight numeric, max_marks numeric, marks numeric, state text, source text, released boolean, reviewed boolean, newer boolean, late boolean,
               handed_in boolean, opened boolean, work_id uuid, by_hand numeric, code_marks numeric, code_max numeric)
language sql stable security definer
set search_path = ''
as $$
  with items as materialized (
    select g.id, g.section_id, g.assignment_id, g.assessment_id, g.weight, g.max_marks, private.academic_category(g) as category, coalesce(g.released_at <= now(), false) as released, a.kind = 'chip_lab' as coding, q.section_ids, q.release_level,
           coalesce(a.status in ('closed', 'archived') or coalesce(a.late_until, a.due_at) < now(), q.status in ('closed', 'archived') or q.closes_at <= now(), false) as over,
           coalesce(a.status, q.status, 'published') <> 'scheduled' and coalesce(a.available_from, q.opens_at, '-infinity') <= now() or coalesce(a.available_from, q.opens_at) <= now() as opened
      from public.grade_items g left join public.assignments a on a.id = g.assignment_id left join public.assessments q on q.id = g.assessment_id
     where g.course_id = p_course and coalesce(a.status, q.status, 'published') <> 'draft'
  ), people as materialized (select e.id, e.section_id from public.course_enrolments e where e.course_id = p_course and e.id = any (p_enrolments)
  ), cells as (
    select p.id as enrolment_id, i.*, r.marks as given, r.status, r.source, r.reviewed_at, t.id as attempt_id, s.id as submission_id, s.is_late, h.by_hand, h.code_marks, h.code_max,
           coalesce(s.status = 'submitted' and s.submitted_at > r.graded_at, false) as newer, s.id is not null or coalesce(t.status = 'submitted' or t.time_up, false) as handed_in,
           case when s.status = 'returned' then 'returned' when s.id is not null or t.status = 'submitted' or t.time_up then 'pending'
                when i.assignment_id is null and i.assessment_id is null then case when i.category = 'bonus' then 'open' else 'pending' end
                when i.over and t.id is null then 'missing' else 'open' end as natural
      from people p cross join items i
      left join public.grade_entries r on r.grade_item_id = i.id and r.enrolment_id = p.id
      left join public.assignment_submissions s on s.assignment_id = i.assignment_id and s.enrolment_id = p.id and s.current_version > 0
      -- The attempt that counts is the best one.
      left join lateral (select t.id, t.status, t.status = 'in_progress' and t.deadline_at < now() as time_up, t.paper
                           from public.assessment_attempts t left join public.assessment_results x on x.attempt_id = t.id
                          where t.assessment_id = i.assessment_id and t.enrolment_id = p.id order by x.score desc nulls last, t.attempt_number limit 1) t on true
      left join lateral (select sum(m.marks) filter (where m.source = 'teacher') as by_hand, sum(m.marks) filter (where k.code) as code_marks, sum(m.max_marks) filter (where k.code) as code_max
                           from public.assessment_marks m join lateral (select (x ->> 'question_id')::uuid as question_id, x ->> 'kind' in ('rtl', 'code', 'testbench') as code from jsonb_array_elements(t.paper) x) k on k.question_id = m.question_id
                          where m.attempt_id = t.id and p_detail) h on true
     -- Somebody who moved to another section keeps what they have already done.
     where r.marks is not null or s.id is not null or t.id is not null
        or ((i.section_id is null or i.section_id is not distinct from p.section_id) and (i.section_ids is null or coalesce(p.section_id = any (i.section_ids), false)))
  )
  select c.enrolment_id, c.id, c.category, c.weight, c.max_marks, case when x.shown then c.given end,
         case when x.shown and c.status = 'excused' then 'excused' when x.shown and c.status = 'final' and c.given is not null then 'final' when x.shown and c.status = 'provisional' then 'pending' else c.natural end,
         case when x.shown then c.source end, c.released, c.reviewed_at is not null, c.newer, coalesce(c.is_late, false), c.handed_in, c.opened, coalesce(c.submission_id, c.attempt_id),
         case when not x.shown or c.status is distinct from 'final' then null when c.source = 'teacher' then c.given else c.by_hand end,
         case when not x.shown or c.given is null then null when c.assignment_id is not null then case when c.coding then c.given end when not p_released or c.release_level <> 'score' then c.code_marks end,
         case when not x.shown or c.given is null then null when c.assignment_id is not null then case when c.coding then c.max_marks end when not p_released or c.release_level <> 'score' then c.code_max end
    from cells c cross join lateral (select not p_released or c.released as shown) x
   where not p_released or c.released or c.assignment_id is not null or c.assessment_id is not null
$$;

create or replace function private.academic_cells(p_course uuid, p_enrolments uuid[], p_released boolean default false)
returns table (enrolment_id uuid, item_id uuid, category text, weight numeric, max_marks numeric, marks numeric, state text, source text, released boolean, reviewed boolean, newer boolean, late boolean,
               handed_in boolean, opened boolean, work_id uuid, by_hand numeric, code_marks numeric, code_max numeric)
language sql stable security definer
set search_path = ''
as $$ select * from private.academic_cells(p_course, p_enrolments, p_released, true) $$;

create or replace function private.academic_standing(p_course uuid, p_enrolments uuid[], p_released boolean default false) returns table (enrolment_id uuid, standing jsonb, cells jsonb)
language sql stable security definer
set search_path = ''
as $$
  with rule as materialized (select r, r ->> 'method' = 'weighted' as weighted, (r ->> 'total_marks')::numeric as top, (r ->> 'missing_zero')::boolean as zero from (select private.academic_rules(p_course) as r) x
  ), cell as materialized (
    select c.*, c.weight > 0 and c.category <> 'bonus' and c.max_marks > 0 and (not u.weighted or (u.r -> 'weights' ->> c.category)::numeric > 0) as matters,
           -- To a student only released work counts, missing work too.
           (not p_released or c.released) and (c.state = 'final' or (c.state = 'missing' and u.zero)) as counts
      from private.academic_cells(p_course, p_enrolments, p_released) c cross join rule u
  ), kind as (
    select c.enrolment_id, c.category, count(*) as items, count(*) filter (where c.counts) as counted, count(*) filter (where c.state = 'excused') as excused, coalesce(sum(c.marks) filter (where c.counts), 0) as marks, coalesce(sum(c.max_marks) filter (where c.counts), 0) as top,
           sum(coalesce(c.marks, 0) * c.weight) filter (where c.counts and c.matters) / nullif(sum(c.max_marks * c.weight) filter (where c.counts and c.matters), 0) as part, sum(c.max_marks * c.weight) filter (where c.counts and c.matters) as weight
      from cell c group by 1, 2
  ), kinds as materialized (
    select k.enrolment_id, jsonb_object_agg(k.category, jsonb_build_object('marks', k.marks, 'max', k.top, 'percent', round(k.part * 100, 2), 'items', k.items, 'counted', k.counted, 'weight', case when u.weighted then u.r -> 'weights' -> k.category end, 'weighted', case when u.weighted then round(k.part * (u.r -> 'weights' ->> k.category)::numeric, 2) end)) as by_kind,
           -- Shares of kinds without marks yet, or with excused work only, go to the others.
           sum(k.part * (u.r -> 'weights' ->> k.category)::numeric) / nullif(sum((u.r -> 'weights' ->> k.category)::numeric) filter (where k.part is not null), 0) as by_weight,
           sum(k.part * k.weight) / nullif(sum(k.weight), 0) as by_marks, sum(k.marks) filter (where k.category = 'bonus') as bonus
      from kind k cross join rule u group by k.enrolment_id
  ), totals as materialized (
    select e.id as enrolment_id, coalesce(sum(c.marks) filter (where c.counts and c.category <> 'bonus'), 0) as raw, coalesce(sum(c.max_marks) filter (where c.counts and c.category <> 'bonus'), 0) as raw_max, sum(c.by_hand) as by_hand, sum(c.code_marks) as code_marks, sum(c.code_max) as code_max,
           count(*) filter (where c.state = 'pending' or c.newer) as pending, count(*) filter (where c.state = 'missing') as missing, count(*) filter (where c.state = 'open' and c.category <> 'bonus') as open, count(*) filter (where c.state = 'returned') as returned,
           count(*) filter (where c.matters and (c.state in ('pending', 'open', 'returned') or c.newer)) as blocking, count(*) filter (where c.state in ('final', 'excused') and not c.released) as unreleased,
           coalesce(array_agg(distinct c.category) filter (where c.matters), '{}') as present,
           jsonb_object_agg(c.item_id, jsonb_strip_nulls(jsonb_build_object('m', c.marks, 's', c.state, 'src', c.source, 'rel', nullif(c.released, false), 'rev', nullif(c.reviewed, false), 'new', nullif(c.newer, false), 'late', nullif(c.late, false), 'w', c.work_id))) filter (where c.item_id is not null) as cells
      from unnest(p_enrolments) e (id) left join cell c on c.enrolment_id = e.id group by e.id
  ), sums as (
    select t.*, u.*, k.by_kind, case when u.weighted then k.by_weight else k.by_marks end as part, least(coalesce(k.bonus, 0), (u.r ->> 'bonus_max')::numeric) as bonus,
           case when u.weighted then (select coalesce(jsonb_agg(w.key order by w.key), '[]') from jsonb_each_text(u.r -> 'weights') w where w.value::numeric > 0 and w.key <> all (t.present)) else '[]' end as empty
      from totals t cross join rule u left join kinds k on k.enrolment_id = t.enrolment_id
  ), final as (select s.*, case when s.part is not null then least(s.top, round(s.part * s.top + s.bonus, 2)) end as total from sums s)
  select f.enrolment_id,
         jsonb_build_object('marks', f.raw, 'max', f.raw_max, 'base', round(f.part * 100, 2), 'bonus', f.bonus, 'total', f.total, 'total_marks', f.top, 'percent', round(f.total / f.top * 100, 2),
           'grade', (select b ->> 'grade' from jsonb_array_elements(f.r -> 'boundaries') b where (b ->> 'from')::numeric <= round(f.total / f.top * 100, 2) order by (b ->> 'from')::numeric desc limit 1),
           'passed', f.total >= (f.r ->> 'passing_marks')::numeric, 'categories', coalesce(f.by_kind, '{}'), 'coding', case when f.code_max > 0 then jsonb_build_object('marks', f.code_marks, 'max', f.code_max) end, 'by_hand', f.by_hand,
           'pending', f.pending, 'missing', f.missing, 'open', f.open, 'returned', f.returned, 'unreleased', f.unreleased, 'empty', f.empty, 'complete', f.total is not null and f.blocking = 0 and f.empty = '[]'),
         coalesce(f.cells, '{}')
    from final f
$$;

-- The same page as before: each student and each column is counted in one pass.
create or replace function private.academic_course_analytics_impl(p_course uuid, p_section uuid default null) returns jsonb
language plpgsql security definer
set search_path = ''
set jit = off
as $$
declare
  ids uuid[];
  rules jsonb := private.academic_rules(p_course);
  pass numeric;
begin
  if p_course is null or p_course not in (select public.academic_courses_with('grade')) then perform private.academic_denied(); end if;
  select coalesce(array_agg(e.id), '{}') into ids from public.course_enrolments e where e.course_id = p_course and e.status in ('active', 'completed') and e.id in (select public.academic_enrolments_with('grade')) and (p_section is null or e.section_id = p_section);
  pass := coalesce((rules ->> 'passing_marks')::numeric / (rules ->> 'total_marks')::numeric * 100, 40);
  return (
    with cell as materialized (select * from private.academic_cells(p_course, ids, false, false)
    ), tally as materialized (
      select c.enrolment_id, count(*) filter (where c.handed_in) as done, count(*) filter (where c.state = 'missing') as gone, count(*) filter (where c.state = 'final' and c.max_marks > 0 and c.category <> 'bonus' and c.marks < c.max_marks * pass / 100) as low
        from cell c group by c.enrolment_id
    ), person as materialized (
      select s.enrolment_id, (s.standing ->> 'percent')::numeric as percent, (s.standing ->> 'missing')::integer as missing, m.display_name as name, m.roll_number, sec.name as section, lower(coalesce(m.roll_number, m.display_name, '')) as sort,
             coalesce(y.done, 0) as done, coalesce(y.gone, 0) as gone, coalesce(y.low, 0) as low
        from private.academic_standing(p_course, ids, false) s join public.course_enrolments e on e.id = s.enrolment_id join public.institution_memberships m on m.id = e.membership_id left join public.course_sections sec on sec.id = e.section_id left join tally y on y.enrolment_id = s.enrolment_id
    ), item as (
      select c.item_id, count(*) as students, count(*) filter (where c.handed_in) as handed_in, count(*) filter (where c.state = 'final') as marked, count(*) filter (where c.state = 'pending' or c.newer) as pending, count(*) filter (where c.state = 'missing') as missing, count(*) filter (where c.state = 'open') as open,
             count(*) filter (where c.state = 'returned') as returned, count(*) filter (where c.state = 'excused') as excused, count(*) filter (where c.late) as late, bool_or(c.opened) as opened,
             round(avg(c.marks / nullif(c.max_marks, 0) * 100) filter (where c.state = 'final'), 2) as average, round(max(c.marks / nullif(c.max_marks, 0) * 100) filter (where c.state = 'final'), 2) as best, round(min(c.marks / nullif(c.max_marks, 0) * 100) filter (where c.state = 'final'), 2) as lowest,
             jsonb_build_array(count(*) filter (where c.band = 0), count(*) filter (where c.band = 1), count(*) filter (where c.band = 2), count(*) filter (where c.band = 3), count(*) filter (where c.band = 4), count(*) filter (where c.band = 5), count(*) filter (where c.band = 6), count(*) filter (where c.band = 7), count(*) filter (where c.band = 8), count(*) filter (where c.band = 9)) as bands
        from (select x.*, case when x.state = 'final' and x.max_marks > 0 then least(floor(x.marks / x.max_marks * 10), 9) end as band from cell x) c group by c.item_id
    ), answered as materialized (
      -- Every question of the attempt that counts. One without an answer is a 0; one that waits for a teacher is left out.
      select t.assessment_id, i ->> 'question_id' as question_id, i ->> 'kind' as kind, i ->> 'prompt' as prompt, t.started_at, (i ->> 'marks')::numeric as top, greatest(coalesce(m.marks, 0), 0) as marks, a.given
        from cell c join public.assessment_attempts t on t.id = c.work_id and t.status = 'submitted' cross join lateral jsonb_array_elements(t.paper) i
        left join public.assessment_marks m on m.attempt_id = t.id and m.question_id = (i ->> 'question_id')::uuid
        left join public.assessment_answers r on r.attempt_id = t.id and r.question_id = (i ->> 'question_id')::uuid cross join lateral (select coalesce(private.academic_answered(r.response), false) as given) a
       where not (a.given and (m.marks is null or m.provisional))
    ), topic as (
      select coalesce(w.title, q.topic) as name, case when w.title is null and q.topic is null then coalesce(q.subject, 'other') end as subject, x.top, x.marks
        from answered x left join public.bank_questions q on q.id = x.question_id::uuid left join public.assignments a on a.id = x.question_id::uuid left join public.course_topics w on w.id = a.topic_id
      union all
      select w.title, null, c.max_marks, c.marks from cell c join public.grade_items g on g.id = c.item_id join public.assignments a on a.id = g.assignment_id join public.course_topics w on w.id = a.topic_id where c.state = 'final' and c.max_marks > 0
    )
    select jsonb_build_object('now', now(), 'rules', rules, 'students', cardinality(ids), 'pass_percent', round(pass, 2), 'pass_set', rules ->> 'passing_marks' is not null,
      'taking_part', (select count(*) from person where done > 0), 'average', (select round(avg(percent), 2) from person), 'with_marks', (select count(percent) from person),
      'bands', (select jsonb_agg((select count(*) from person p where least(floor(p.percent / 10), 9) = b) order by b) from generate_series(0, 9) b),
      -- Of work that has started and that the student isn't excused from.
      'kinds', (select coalesce(jsonb_object_agg(k.kind, jsonb_build_object('expected', k.expected, 'done', k.done, 'students', k.students, 'average', k.average)), '{}') from (
                  select case when g.assignment_id is not null then 'assignment' else q.kind end as kind, count(*) filter (where c.opened and c.state <> 'excused') as expected, count(*) filter (where c.handed_in and c.opened and c.state <> 'excused') as done,
                         count(distinct c.enrolment_id) filter (where c.handed_in) as students, round(avg(c.marks / nullif(c.max_marks, 0) * 100) filter (where c.state = 'final'), 2) as average
                    from cell c join public.grade_items g on g.id = c.item_id left join public.assessments q on q.id = g.assessment_id where g.assignment_id is not null or g.assessment_id is not null group by 1) k),
      'submissions', (select jsonb_build_object('handed_in', count(*) filter (where c.handed_in), 'late', count(*) filter (where c.late), 'pending', count(*) filter (where c.state = 'pending' or c.newer), 'returned', count(*) filter (where c.state = 'returned'), 'marked', count(*) filter (where c.state = 'final' and c.handed_in), 'missing', count(*) filter (where c.state = 'missing'), 'open', count(*) filter (where c.state = 'open' and c.opened))
                        from cell c join public.grade_items g on g.id = c.item_id where g.assignment_id is not null or g.assessment_id is not null),
      'items', (select coalesce(jsonb_agg(x || (to_jsonb(i) - 'item_id') order by n), '[]') from jsonb_array_elements(private.academic_columns(p_course)) with ordinality o (x, n) join item i on i.item_id = (x ->> 'id')::uuid),
      'topics', (select coalesce(jsonb_agg(to_jsonb(t) order by t.percent, t.name), '[]') from (select min(name) as name, min(subject) as subject, count(*) as answers, round(sum(marks) / sum(top) * 100, 2) as percent from topic group by lower(coalesce(name, subject)) order by 4 limit 50) t),
      'questions', (select coalesce(jsonb_agg(to_jsonb(q) order by q.percent, q.question_id), '[]') from (
                      select x.question_id, x.assessment_id as activity_id, g.title as item, min(x.kind) as kind, (array_agg(left(x.prompt, 300) order by x.started_at desc))[1] as prompt, count(*) as answers, count(*) filter (where x.marks >= x.top) as full_marks, count(*) filter (where not x.given) as blank, round(sum(x.marks) / sum(x.top) * 100, 2) as percent
                        from answered x join public.grade_items g on g.assessment_id = x.assessment_id group by x.question_id, x.assessment_id, g.title order by 9 limit 100) q),
      'support', (select coalesce(jsonb_agg(jsonb_build_object('id', p.enrolment_id, 'name', p.name, 'roll_number', p.roll_number, 'section', p.section, 'percent', p.percent, 'missing', p.gone, 'low', p.low, 'nothing', p.done = 0 and p.gone > 0) order by p.done = 0 desc, p.percent nulls first, p.sort), '[]')
                    from person p where p.percent < pass or p.gone >= 2 or (p.done = 0 and p.gone > 0))));
end
$$;

create or replace function private.academic_college_rows(p_institution uuid, p_term uuid) returns table (course_id uuid, department_id uuid, code text, title text, status text, term text, teachers bigint, students bigint, expected_a bigint, done_a bigint, expected_q bigint, done_q bigint, expected_e bigint, done_e bigint, pending bigint, approved bigint, released bigint)
language sql stable security definer
set search_path = ''
as $$
  select c.id, c.department_id, c.code, c.title, c.status, t.name || ', ' || t.academic_year,
         (select count(distinct s.membership_id) from public.course_staff s join public.institution_memberships m on m.id = s.membership_id where s.course_id = c.id and s.status = 'active' and m.status = 'active' and s.role = 'instructor'), coalesce(cardinality(e.ids), 0), x.*,
         (select count(distinct r.enrolment_id) from public.course_results r where r.course_id = c.id), (select count(distinct r.enrolment_id) from public.course_results r where r.course_id = c.id and r.released_at is not null)
    from private.academic_college_scope(p_institution, p_term) c left join public.academic_terms t on t.id = c.term_id
    cross join lateral (select array_agg(y.id) as ids from public.course_enrolments y where y.course_id = c.id and y.status in ('active', 'completed')) e
    cross join lateral (select count(*) filter (where k.kind = 'a' and k.due), count(*) filter (where k.kind = 'a' and k.due and k.handed_in), count(*) filter (where k.kind = 'quiz' and k.due), count(*) filter (where k.kind = 'quiz' and k.due and k.handed_in),
                               count(*) filter (where k.kind = 'exam' and k.due), count(*) filter (where k.kind = 'exam' and k.due and k.handed_in), count(*) filter (where k.state = 'pending' or k.newer)
                          from (select case when g.assignment_id is not null then 'a' else q.kind end as kind, v.opened and v.state <> 'excused' as due, v.handed_in, v.state, v.newer
                                  from private.academic_cells(c.id, e.ids, false, false) v join public.grade_items g on g.id = v.item_id left join public.assessments q on q.id = g.assessment_id where g.assignment_id is not null or g.assessment_id is not null) k) x
$$;

-- The same page as before: the weeks are counted in one pass.
create or replace function public.academic_college_analytics(p_institution uuid, p_term uuid default null) returns jsonb
language plpgsql stable security definer
set search_path = ''
set jit = off
as $$
begin
  if not private.academic_runs_college(p_institution) then perform private.academic_denied(); end if;
  return (
    with c as materialized (select * from private.academic_college_rows(p_institution, p_term)),
    e as materialized (select distinct x.membership_id, x.course_id from public.course_enrolments x join public.institution_memberships m on m.id = x.membership_id where x.course_id in (select course_id from c) and x.status in ('active', 'completed') and m.status = 'active'),
    s as materialized (select distinct x.membership_id, x.course_id from public.course_staff x join public.institution_memberships m on m.id = x.membership_id where x.course_id in (select course_id from c where status = 'active') and x.status = 'active' and m.status = 'active' and x.role = 'instructor'),
    handed as materialized (
      select date_trunc('week', k.at at time zone 'utc') as week, count(*) filter (where k.kind = 'a') as a, count(*) filter (where k.kind = 'quiz') as q, count(*) filter (where k.kind = 'exam') as e
        from (select 'a' as kind, v.submitted_at as at from c join public.assignment_submissions b on b.course_id = c.course_id join public.submission_versions v on v.submission_id = b.id where v.attempt_id is null
              union all
              select q.kind, t.submitted_at from c join public.assessment_attempts t on t.course_id = c.course_id join public.assessments q on q.id = t.assessment_id where t.submitted_at is not null) k
       where k.at >= (date_trunc('week', now() at time zone 'utc') - interval '77 days') at time zone 'utc' group by 1)
    select jsonb_build_object('now', now(), 'whole', p_institution in (select public.academic_my_institutions(array['institution_admin'])), 'students', (select count(distinct membership_id) from e), 'teachers', (select count(distinct membership_id) from s), 'courses', (select count(*) from c where status = 'active'), 'all_courses', (select count(*) from c),
      'work', (select jsonb_build_object('assignment', jsonb_build_array(coalesce(sum(done_a), 0), coalesce(sum(expected_a), 0)), 'quiz', jsonb_build_array(coalesce(sum(done_q), 0), coalesce(sum(expected_q), 0)), 'exam', jsonb_build_array(coalesce(sum(done_e), 0), coalesce(sum(expected_e), 0)), 'pending', coalesce(sum(pending), 0)) from c),
      'departments', (select coalesce(jsonb_agg(to_jsonb(d) order by d.name nulls last), '[]') from (
          select c.department_id as id, max(d.name) as name, count(*) filter (where c.status = 'active') as active, count(*) as courses, (select count(distinct e.membership_id) from e join c y on y.course_id = e.course_id where y.department_id is not distinct from c.department_id) as students,
                 (select count(distinct s.membership_id) from s join c y on y.course_id = s.course_id where y.department_id is not distinct from c.department_id) as teachers,
                 jsonb_build_array(sum(done_a), sum(expected_a)) as assignment, jsonb_build_array(sum(done_q), sum(expected_q)) as quiz, jsonb_build_array(sum(done_e), sum(expected_e)) as exam
            from c left join public.departments d on d.id = c.department_id group by c.department_id) d),
      -- Work that was handed in, week by week (weeks start on Monday, in UTC).
      'weeks', (select jsonb_agg(jsonb_build_object('week', w::date, 'assignment', coalesce(h.a, 0), 'quiz', coalesce(h.q, 0), 'exam', coalesce(h.e, 0)) order by w)
                  from generate_series(date_trunc('week', now() at time zone 'utc') - interval '77 days', date_trunc('week', now() at time zone 'utc'), interval '7 days') g (x) cross join lateral (select x at time zone 'utc' as w) y
                  left join handed h on h.week = x),
      'list', (select coalesce(jsonb_agg(to_jsonb(c) order by c.status, c.code), '[]') from c)));
end
$$;

revoke all on function private.academic_cells(uuid, uuid[], boolean, boolean) from public, anon, authenticated;

-- -------------------------------------------------- handing in twice
-- When the connection broke right after handing in, trying again made a second version and used up an attempt (or was refused at the limit,
-- although the work was there). Otherwise the function is the one of migration 31.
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
  sha text;
  same record;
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
  sha := encode(extensions.digest(f::text || chr(10) || coalesce(p_text, ''), 'sha256'), 'hex');
  insert into public.assignment_submissions (institution_id, course_id, assignment_id, enrolment_id)
  values (a.institution_id, a.course_id, a.id, e.id) on conflict (assignment_id, enrolment_id) do nothing;
  select * into s from public.assignment_submissions where assignment_id = a.id and enrolment_id = e.id for update;
  -- Sent twice, because the answer to the first one got lost: the same work again isn't another attempt.
  if s.status = 'submitted' then
    select v.version_number, v.submitted_at, v.is_late into same from public.submission_versions v
     where v.submission_id = s.id and v.version_number = s.current_version and v.content_sha256 = sha and v.top_module is not distinct from top;
    if found then return jsonb_build_object('submission_id', s.id, 'version_number', same.version_number, 'submitted_at', same.submitted_at, 'is_late', same.is_late, 'again', true); end if;
  end if;
  if s.current_version >= a.max_versions + s.extra_versions then
    raise exception 'You have handed this in % times, which is the limit.', a.max_versions + s.extra_versions using errcode = 'check_violation';
  end if;
  insert into public.submission_versions (submission_id, enrolment_id, version_number, files, top_module, answer_text, design_id, design_revision, content_sha256, is_late, submitted_at, submitted_by, practice_run)
  values (s.id, e.id, s.current_version + 1, f, top, nullif(p_text, ''), d.id, d.revision,
          sha, late, t, auth.uid(), run);
  update public.assignment_submissions set current_version = s.current_version + 1, submitted_at = t, is_late = late, status = 'submitted', return_note = null where id = s.id;
  return jsonb_build_object('submission_id', s.id, 'version_number', s.current_version + 1, 'submitted_at', t, 'is_late', late);
end
$$;

-- ------------------------------------------------------------------ deleted accounts
-- The invitation somebody accepted kept their email address and name after they deleted their account. Now these go with the account. The
-- college keeps the row, the role and the roll number.
create or replace function private.academic_membership_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.institution_id <> old.institution_id or new.role <> old.role or (new.user_id is distinct from old.user_id and new.user_id is not null) then
    raise exception 'The person, college and role of a membership can''t be changed. Remove it and add another.' using errcode = 'check_violation';
  end if;
  if new.user_id is null and old.user_id is not null then
    new.status := 'removed';
    new.display_name := null;
    update public.institution_invitations set email = 'deleted-' || id || '@account.invalid', display_name = null where institution_id = new.institution_id and membership_id = new.id;
  end if;
  return new;
end
$$;
update public.institution_invitations i set email = 'deleted-' || i.id || '@account.invalid', display_name = null
  from public.institution_memberships m where m.id = i.membership_id and m.user_id is null and i.email not like 'deleted-%@account.invalid';
