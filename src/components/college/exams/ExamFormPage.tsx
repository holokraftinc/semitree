"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { AuthCard, PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { deleteAssignment, fromLocalInput, toLocalInput, type Problem } from "@/lib/college/assignments";
import { can, openCourse, type OpenedCourse } from "@/lib/college/courses";
import { checkExam, EXAM_TYPES, hasQuestions, hasTasks, MARKINGS, readExamContent, saveExam, shareMarks, type ExamContent, type ExamInput, type ExamTask } from "@/lib/college/exams";
import { byHand, listQuestions, listQuizzes, readQuiz, RELEASE_LEVELS, RELEASE_MODES, showsAnswers, totalMarks, type ListedBank, type Quiz } from "@/lib/college/quizzes";
import { assignmentHref, COLLEGE, courseHref, editAssignmentHref, examHref, newTaskHref, questionHref } from "@/lib/college/routes";
import { cn } from "@/lib/utils/cn";
import { Problems } from "../assignments/editors";
import { Facts } from "../assignments/shared";
import { Check, count, sectionOptions, Textarea } from "../courses/shared";
import { QuestionBrowser } from "../quizzes/QuestionBrowser";
import { drawOf, Draws, fits, int, rowOf, Rows, type DrawRow, type Row } from "../quizzes/QuizFormPage";
import { number } from "../quizzes/shared";
import { ConfirmDialog, Dialog, Panel, StatusBadge, useLoad } from "../ui";

interface Loaded {
  opened: OpenedCourse;
  exam: Quiz | null;
  content: ExamContent | null;
  banks: ListedBank[];
  topics: string[];
  tags: string[];
  /** Somebody has started: sections, questions, tasks and marks are fixed. */
  started: boolean;
}
async function load(db: Db, q: { course: string; id: string }): Promise<{ data: Loaded | null; error: null } | { data: null; error: string }> {
  const a = q.id ? await readQuiz(db, q.id, "exam") : null;
  if (a && a.error !== null) return a;
  if (q.id && !a?.data) return { data: null, error: null };
  const exam = a?.data ?? null;
  const o = await openCourse(db, exam?.course_id ?? q.course);
  if (o.error !== null) return o;
  if (!o.data || !(exam ? can(o.data.rights, "manage_activities", exam.section_id) : sectionOptions(o.data, "manage_activities", "x").length > 0)) return { data: null, error: null };
  const [l, c, n] = await Promise.all([listQuestions(db, o.data.course.institution_id, {}), exam ? readExamContent(db, exam.id) : null, exam ? listQuizzes(db, exam.course_id, "exam") : null]);
  const bad = l.error ?? c?.error ?? n?.error ?? null;
  if (bad !== null) return { data: null, error: bad };
  return { data: { opened: o.data, exam, content: c?.data ?? null, banks: l.data!.banks, topics: l.data!.topics, tags: l.data!.tags, started: (n?.data?.rows.find((x) => x.id === exam?.id)?.attempts ?? 0) > 0 }, error: null };
}

export function ExamFormPage() {
  return (
    <RequireAccount keep>
      <Loader />
    </RequireAccount>
  );
}

function Loader() {
  const { db, user } = useAuth();
  const [query, setQuery] = useState<{ course: string; id: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setQuery({ course: q.get("course") ?? "", id: q.get("id") ?? "" });
  }, []);
  const { data, error, loading, reload } = useLoad(db && user && query ? () => load(db, query) : null, `${user?.id}:${query?.course}:${query?.id}`);
  if (!db || !query || (!data && loading)) return <PageSpinner label="Loading the form" />;
  if (!data && error) return <Container className="py-12"><ErrorState title="The form couldn't be loaded" description={error} onRetry={() => void reload()} /></Container>;
  if (!data)
    return (
      <AuthCard title="You can't write examinations here">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">Only teachers of the course, and assistants who may write assignments and quizzes, can.</p>
          <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink>
        </div>
      </AuthCard>
    );
  return <Form key={data.exam?.id ?? "new"} db={db} {...data} />;
}

interface PartRow {
  id: string;
  title: string;
  instructions: string;
  minutes: string;
  marks: string;
  marking: string;
  rows: Row[];
  draws: DrawRow[];
  tasks: ExamTask[];
}
const letter = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
const fresh = (i: number): PartRow => ({ id: crypto.randomUUID(), title: `Section ${letter(i)}`, instructions: "", minutes: "", marks: "", marking: "automatic", rows: [], draws: [], tasks: [] });
function partsOf(c: ExamContent | null): PartRow[] {
  if (!c) return [fresh(0)];
  return c.parts.map((p) => ({
    id: p.id,
    title: p.title,
    instructions: p.instructions,
    minutes: p.minutes === null ? "" : String(p.minutes),
    marks: p.marks === null ? "" : number(p.marks),
    marking: p.marking,
    rows: c.items.filter((i) => i.part_id === p.id).map(rowOf),
    draws: c.pools.filter((i) => i.part_id === p.id).map(drawOf),
    tasks: c.tasks.filter((t) => t.part_id === p.id),
  }));
}
const MODES = RELEASE_MODES.map((m) => ({ ...m, label: m.label.replace("the quiz", "the examination").replace("handing in", "submitting") }));
const marksOf = (p: PartRow) => totalMarks(p.rows.map((r) => ({ marks: Number(r.marks) })), p.draws.map((d) => ({ marks: Number(d.marks), pick: Number(d.pick) }))) + p.tasks.reduce((n, t) => n + Number(t.max_marks), 0);
const sizeOf = (p: PartRow) => p.rows.length + p.tasks.length + p.draws.reduce((n, d) => n + (Number(d.pick) || 0), 0);

function Form({ db, opened, exam: a, content, banks, topics, tags, started }: Loaded & { db: Db }) {
  const router = useRouter();
  const { notify } = useAuth();
  const { course, sections } = opened;
  const options = sectionOptions(opened, "manage_activities", "Everybody in the course");
  /** Several sections, or everybody, is a matter of the whole course. */
  const whole = options[0]?.value === "";
  const [v, setV] = useState({
    title: a?.title ?? "",
    description: a?.description ?? "",
    instructions: a?.instructions ?? "",
    type: a?.exam_type ?? "combined",
    opens_at: toLocalInput(a?.opens_at ?? null),
    closes_at: toLocalInput(a?.closes_at ?? null),
    duration: a ? String(a.duration_minutes ?? "") : "60",
    late: a?.late_start_minutes == null ? "" : String(a.late_start_minutes),
    max_attempts: String(a?.max_attempts ?? 1),
    passing_marks: a?.passing_marks == null ? "" : number(a.passing_marks),
    release_mode: a?.release_mode ?? "manual",
    release_at: toLocalInput(a?.release_at ?? null),
    release_level: a?.release_level ?? "correctness",
  });
  const [who, setWho] = useState<string[]>(a ? (a.section_ids ?? (a.section_id ? [a.section_id] : [])) : whole ? [] : [options[0]?.value ?? ""]);
  const [mix, setMix] = useState({ questions: a?.shuffle_questions ?? true, options: a?.shuffle_options ?? true, negative: a?.negative_marking ?? false });
  const [parts, setParts] = useState(() => partsOf(content));
  const [picking, setPicking] = useState<string | null>(null);
  const [removing, setRemoving] = useState<ExamTask | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(a?.id ?? null);
  const dirty = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    // Back from a coding task: to its section.
    if (window.location.hash.startsWith("#part-")) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    return () => window.removeEventListener("beforeunload", ask);
  }, []);
  const field = (k: keyof typeof v) => ({
    name: k,
    value: v[k],
    error: problems.find((p) => p.field === k)?.text,
    onChange: (e: { target: { value: string } }) => {
      const text = e.target.value;
      dirty.current = true;
      setV((x) => ({ ...x, [k]: text }));
      setProblems((x) => x.filter((p) => p.field !== k));
    },
  });
  const change = <T,>(set: (v: T) => void) => (x: T) => {
    dirty.current = true;
    setProblems((p) => p.filter((y) => y.field !== "parts"));
    set(x);
  };
  const edit = (id: string, x: Partial<PartRow>) => {
    dirty.current = true;
    setProblems((p) => p.filter((y) => y.field !== `part:${id}` && y.field !== "parts"));
    setParts((list) => list.map((p) => (p.id === id ? { ...p, ...x } : p)));
  };
  const live = !!a && a.status !== "draft";
  const later = !!v.opens_at && Date.parse(fromLocalInput(v.opens_at)!) > Date.now();
  const total = parts.reduce((n, p) => n + marksOf(p), 0);

  const input = (status: string): ExamInput => {
    let at = 0;
    const items: ExamInput["items"] = [];
    const pools: ExamInput["pools"] = [];
    const tasks: ExamInput["tasks"] = [];
    for (const p of parts) {
      for (const r of p.rows) items.push({ question_id: r.id, marks: Number(r.marks), negative_marks: mix.negative && !byHand(r.kind) ? Number(r.negative || 0) : 0, position: ++at, part_id: p.id });
      for (const d of p.draws) pools.push({ ...fits(d), pick: Number(d.pick), marks: Number(d.marks), negative_marks: mix.negative ? Number(d.negative || 0) : 0, position: ++at, part_id: p.id });
      for (const t of p.tasks) tasks.push({ id: t.id, part_id: p.id, position: ++at });
    }
    return {
      kind: "exam",
      title: v.title.trim(),
      description: v.description.trim(),
      instructions: v.instructions.trim(),
      exam_type: v.type,
      section_id: who.length === 1 ? who[0] : null,
      section_ids: who.length > 1 ? who : null,
      opens_at: fromLocalInput(v.opens_at),
      closes_at: fromLocalInput(v.closes_at),
      duration_minutes: int(v.duration),
      late_start_minutes: int(v.late),
      max_attempts: Number(v.max_attempts),
      passing_marks: int(v.passing_marks),
      shuffle_questions: mix.questions,
      shuffle_options: mix.options,
      negative_marking: mix.negative,
      release_mode: v.release_mode,
      release_at: v.release_mode === "on_date" ? fromLocalInput(v.release_at) : null,
      release_level: v.release_level,
      status,
      ...(!started && { parts: parts.map((p, i) => ({ id: p.id, position: i, title: p.title.trim(), instructions: p.instructions.trim(), minutes: int(p.minutes), marks: int(p.marks), marking: p.marking })), items, pools, tasks }),
    };
  };
  const save = async (status: string): Promise<string | null> => {
    const x = input(status);
    const list = checkExam(x, parts.flatMap((p) => p.tasks.map((t) => ({ part_id: p.id, max_marks: Number(t.max_marks) }))), Date.now());
    setProblems(list);
    setError(null);
    if (list.length) {
      setTimeout(() => (box.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong]') ?? box.current)?.scrollIntoView({ block: "center" }), 0);
      return null;
    }
    setBusy(true);
    const r = await saveExam(db, course.id, saved, x);
    setBusy(false);
    if (r.error !== null) {
      setError(r.error);
      return null;
    }
    dirty.current = false;
    setSaved(r.data);
    return r.data;
  };
  const now = a?.status === "scheduled" && !later ? "published" : (a?.status ?? "draft");
  const finish = async (publish: boolean) => {
    const id = await save(publish ? (later ? "scheduled" : "published") : now);
    if (!id) return;
    notify(publish ? (later ? "The examination is scheduled." : "The examination is published.") : "Saved.");
    router.push(examHref(id));
  };
  /** The task points to its examination, so that is saved first. */
  const addTask = async (part: string) => {
    const id = await save(now);
    if (id) router.push(newTaskHref(id, part));
  };
  const leave = async (href: string) => {
    if (dirty.current && !(await save(now))) return;
    router.push(href);
  };
  const open = parts.find((p) => p.id === picking);
  return (
    <Container className="max-w-4xl space-y-6 py-8 sm:py-10" data-testid="exam-form" data-id={saved ?? ""}>
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={courseHref(course.id, "exams")} className="hover:text-foreground hover:underline">
            {course.code} {course.title}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{a ? "Edit the examination" : "Write an examination"}</h1>
          {a && <StatusBadge status={a.status} />}
        </div>
      </div>
      {started && <Alert variant="info">Students have started, so the sections, questions, coding tasks and marks are fixed. A new end or duration also counts for those who are at it now.</Alert>}
      <div ref={box} className="space-y-6">
        <Panel title="The examination">
          <div className="space-y-4">
            <Facts rows={[["College", opened.institution?.name], ["Department", opened.department], ["Course", `${course.code} ${course.title}`], ["Term", opened.term]]} />
            <Input label="Name" required maxLength={200} {...field("title")} />
            <Select label="Type" options={EXAM_TYPES} help={EXAM_TYPES.find((t) => t.value === v.type)?.help} disabled={started} {...field("type")} />
            <Textarea label="Short description" rows={2} maxLength={2000} help="One or two lines: what it is about." {...field("description")} />
            <Textarea label="Instructions" rows={4} maxLength={20000} help="Students read these before they press Start." {...field("instructions")} />
            {whole && sections.length > 0 ? (
              <fieldset className="space-y-2" data-testid="exam-sections-for">
                <legend className="text-sm font-medium">For</legend>
                <Check label="Everybody in the course" checked={who.length === 0} onChange={() => change(setWho)([])} />
                {options.slice(1).map((o) => (
                  <Check key={o.value} label={o.label} checked={who.includes(o.value)} onChange={(e) => change(setWho)(e.target.checked ? [...who, o.value] : who.filter((x) => x !== o.value))} />
                ))}
              </fieldset>
            ) : (
              <Select label="For" name="section" options={options} value={who[0] ?? ""} onChange={(e) => change(setWho)(e.target.value ? [e.target.value] : [])} />
            )}
          </div>
        </Panel>
        <Panel title="Time and attempts" intro="All times are checked by the server's clock, not by the student's computer.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Start" type="datetime-local" {...field("opens_at")} />
            <Input label="End" type="datetime-local" help="Nobody can go on after this." {...field("closes_at")} />
            <Input label="Duration in minutes" type="number" min={1} max={1440} step={1} help="From the moment a student starts." {...field("duration")} />
            <Input label="Latest start, in minutes after the start" type="number" min={1} max={1440} step={1} help="Empty: a student can start until the end, with the time that is left." {...field("late")} />
            <Input label="Attempts" type="number" min={1} max={50} step={1} help="The best one counts." {...field("max_attempts")} />
            <Input label="Marks to pass" type="number" min={0} step="any" help="Empty: nothing is said about passing." {...field("passing_marks")} />
          </div>
        </Panel>
        <p className="text-sm font-medium" data-testid="exam-total">
          {count(parts.length, "section")}, {count(parts.reduce((n, p) => n + sizeOf(p), 0), "question")}, {number(Number.isFinite(total) ? Math.round(total * 100) / 100 : 0)} marks in total.
        </p>
        {problems.some((p) => p.field === "parts") && (
          <p role="alert" data-wrong className="text-sm font-medium text-danger">
            {problems.find((p) => p.field === "parts")!.text}
          </p>
        )}
        {!started &&
          parts.map((p, i) => (
            <Part
              key={p.id}
              db={db}
              p={p}
              i={i}
              last={i === parts.length - 1}
              type={v.type}
              negative={mix.negative}
              banks={banks}
              topics={topics}
              tags={tags}
              course={course.id}
              busy={busy}
              wrong={problems.filter((x) => x.field === `part:${p.id}`).map((x) => x.text)}
              edit={(x) => edit(p.id, x)}
              move={(d) => {
                const next = parts.slice();
                [next[i], next[i + d]] = [next[i + d], next[i]];
                change(setParts)(next);
              }}
              remove={() => change(setParts)(parts.filter((x) => x.id !== p.id))}
              pick={() => setPicking(p.id)}
              addTask={() => void addTask(p.id)}
              leave={(href) => void leave(href)}
              removeTask={setRemoving}
            />
          ))}
        {!started && (
          <Button variant="outline" onClick={() => change(setParts)([...parts, fresh(parts.length)])} data-testid="add-section">
            Add a section
          </Button>
        )}
        <Panel title="Order and wrong answers">
          <div className="space-y-2">
            <Check label="Mix the order of the questions within each section" checked={mix.questions} onChange={(e) => change(setMix)({ ...mix, questions: e.target.checked })} />
            <Check label="Mix the order of the answer choices" help="Except for questions that keep theirs." checked={mix.options} onChange={(e) => change(setMix)({ ...mix, options: e.target.checked })} />
            <Check label="Negative marking" help="A wrong answer costs the marks you set. Code and answers that you mark by hand never do, and nobody ends below 0." checked={mix.negative} disabled={started} onChange={(e) => change(setMix)({ ...mix, negative: e.target.checked })} />
          </div>
        </Panel>
        <Panel title="Results" intro="Students see nothing of the result before this.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="Results come out" options={MODES} {...field("release_mode")} />
            <Select label="Students see" options={RELEASE_LEVELS} help={showsAnswers(v.release_level) ? "Right answers wait until the student has no attempt left, or the examination has ended. Your solutions and private tests are never shown." : "Your solutions and private tests are never shown."} {...field("release_level")} />
            {v.release_mode === "on_date" && <Input label="Date of the results" type="datetime-local" {...field("release_at")} />}
          </div>
        </Panel>
      </div>
      <Problems list={problems.map((p) => p.text)} />
      {error && <Alert variant="danger" data-testid="form-error">{error}</Alert>}
      {course.status !== "active" && <Alert variant="warning">This course isn&apos;t published, so students don&apos;t see its examinations yet.</Alert>}
      <div className="flex flex-wrap gap-2">
        {live ? (
          <Button disabled={busy} onClick={() => void finish(false)} data-testid="save-exam">
            {busy ? "Saving…" : "Save the changes"}
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={() => void finish(true)} data-testid="publish-exam">
              {busy ? "Saving…" : later ? "Save and schedule" : "Save and publish"}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void finish(false)} data-testid="save-exam-draft">
              Save as a draft
            </Button>
          </>
        )}
        <ButtonLink variant="ghost" href={saved ? examHref(saved) : courseHref(course.id, "exams")}>
          Cancel
        </ButtonLink>
      </div>
      <Dialog open={!!open} onClose={() => setPicking(null)} title={`Questions for ${open?.title || "the section"}`} wide testId="pick-dialog">
        {open && (
          <>
            <QuestionBrowser
              db={db}
              institution={course.institution_id}
              pick={{
                has: (id) => open.rows.some((r) => r.id === id),
                toggle: (q) => {
                  const there = parts.find((p) => p.rows.some((r) => r.id === q.id));
                  if (there?.id === open.id) return edit(open.id, { rows: open.rows.filter((r) => r.id !== q.id) });
                  // A question is in an examination once.
                  if (there) {
                    edit(there.id, { rows: there.rows.filter((r) => r.id !== q.id) });
                    notify(`Moved here from ${there.title || "another section"}.`);
                  }
                  edit(open.id, { rows: [...open.rows, { id: q.id, prompt: q.prompt, kind: q.kind, subject: q.subject, marks: number(q.marks), negative: number(q.negative) }] });
                },
              }}
            />
            <div className="sticky bottom-0 -mx-5 mt-4 flex items-center justify-between gap-3 border-t border-border bg-card px-5 py-3 text-sm sm:-mx-6 sm:px-6">
              <span>{count(open.rows.length, "question")} chosen</span>
              <Button size="sm" onClick={() => setPicking(null)} data-testid="picked">
                Done
              </Button>
            </div>
          </>
        )}
      </Dialog>
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Delete ${removing?.title ?? "the task"}?`}
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteAssignment(db, removing!.id);
          if (r.error === null) setParts((list) => list.map((p) => ({ ...p, tasks: p.tasks.filter((t) => t.id !== removing!.id) })));
          return r.error;
        }}
      >
        The coding task goes with its private tests and your solution. This can&apos;t be undone.
      </ConfirmDialog>
    </Container>
  );
}

const TESTS = { on: ["Marked by tests", "success"], off: ["Tests not switched on", "warning"], none: ["You mark it", "neutral"] } as const;

function Part({
  db,
  p,
  i,
  last,
  type,
  negative,
  banks,
  topics,
  tags,
  course,
  busy,
  wrong,
  edit,
  move,
  remove,
  pick,
  addTask,
  leave,
  removeTask,
}: {
  db: Db;
  p: PartRow;
  i: number;
  last: boolean;
  type: string;
  negative: boolean;
  banks: ListedBank[];
  topics: string[];
  tags: string[];
  course: string;
  busy: boolean;
  wrong: string[];
  edit: (x: Partial<PartRow>) => void;
  move: (d: -1 | 1) => void;
  remove: () => void;
  pick: () => void;
  addTask: () => void;
  leave: (href: string) => void;
  removeTask: (t: ExamTask) => void;
}) {
  const has = Math.round(marksOf(p) * 100) / 100;
  const want = int(p.marks);
  const shared = want ? shareMarks(want, p.rows.length, p.draws.map((d) => Number(d.pick)), p.tasks.reduce((n, t) => n + Number(t.max_marks), 0)) : null;
  const asks = hasQuestions(type) || p.rows.length + p.draws.length > 0;
  const codes = hasTasks(type) || p.tasks.length > 0;
  return (
    <div id={`part-${p.id}`} className="scroll-mt-24">
      <Panel
        title={p.title.trim() || `Section ${letter(i)}`}
        testId="exam-part"
        action={
          <span className="flex gap-1">
            <Button size="sm" variant="ghost" aria-label={`Move section ${i + 1} up`} disabled={i === 0} onClick={() => move(-1)}>
              ↑
            </Button>
            <Button size="sm" variant="ghost" aria-label={`Move section ${i + 1} down`} disabled={last} onClick={() => move(1)}>
              ↓
            </Button>
            <Button size="sm" variant="ghost" disabled={p.tasks.length > 0} title={p.tasks.length ? "Delete its coding tasks first." : undefined} onClick={remove} data-testid="remove-section">
              Remove
            </Button>
          </span>
        }
      >
        <div className="space-y-5">
          {wrong.map((w) => (
            <p key={w} role="alert" data-wrong className="text-sm font-medium text-danger">
              {w}
            </p>
          ))}
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Title of the section" maxLength={200} value={p.title} onChange={(e) => edit({ title: e.target.value })} />
            <Select label="Marked" options={MARKINGS} help={p.marking === "manual" ? "Nothing gets marks by itself, except 0 for no answer. Test results are a suggestion." : undefined} value={p.marking} onChange={(e) => edit({ marking: e.target.value })} />
            <Input label="Marks of the section" type="number" min={0.25} step="any" help="Empty: the sum of its questions." value={p.marks} onChange={(e) => edit({ marks: e.target.value })} />
            <Input label="Its own time in minutes" type="number" min={1} max={1440} step={1} help="Runs from when the student opens the section. Empty: only the duration of the examination counts." value={p.minutes} onChange={(e) => edit({ minutes: e.target.value })} />
          </div>
          <Textarea label="Instructions for the section" rows={2} maxLength={20000} value={p.instructions} onChange={(e) => edit({ instructions: e.target.value })} />
          <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="part-total">
            <span className={cn(want !== null && want !== has && "font-medium text-warning")}>
              {count(sizeOf(p), "question")}, {Number.isFinite(has) ? number(has) : 0}
              {want !== null && ` of ${number(want)}`} marks
            </span>
            {shared && want !== has && (
              <Button size="sm" variant="outline" onClick={() => edit({ rows: p.rows.map((r, n) => ({ ...r, marks: number(shared.chosen[n]) })), draws: p.draws.map((d, n) => ({ ...d, marks: number(shared.picks[n]) })) })} data-testid="share-marks">
                Share the marks out evenly
              </Button>
            )}
          </div>
          {asks && (
            <>
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">Chosen questions</h3>
                <p className="text-sm text-muted-foreground">Every student gets these.</p>
                {p.rows.length > 0 && <Rows rows={p.rows} negative={negative} onChange={(rows) => edit({ rows })} />}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={pick} data-testid="choose-questions">
                    Choose from the question bank
                  </Button>
                  {banks.some((b) => b.can_edit) && (
                    <ButtonLink size="sm" variant="ghost" href={questionHref(course, { bank: banks.find((b) => b.can_edit)!.id })} target="_blank" data-testid="new-question" title="Opens in another tab. Save it there, then choose it here.">
                      Write a new question
                    </ButtonLink>
                  )}
                </div>
              </div>
              <Draws db={db} draws={p.draws} banks={banks} topics={topics} tags={tags} negative={negative} onChange={(draws) => edit({ draws })} />
            </>
          )}
          {codes && (
            <div className="space-y-2" data-testid="coding-tasks">
              <h3 className="text-sm font-semibold">Coding tasks</h3>
              <p className="text-sm text-muted-foreground">Students solve them in the Chip Lab editor. Your private tests can mark them.</p>
              {p.tasks.length > 0 && (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {p.tasks.map((t, n) => (
                    <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm" data-testid="coding-task">
                      <span className="min-w-0 space-y-1">
                        <span className="block break-words font-medium">{t.title}</span>
                        <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
                          {count(Number(t.max_marks), "mark")}
                          {t.top_module && <span className="font-mono text-xs">{t.top_module}</span>}
                          <Badge variant={TESTS[t.tests][1]}>{TESTS[t.tests][0]}</Badge>
                        </span>
                      </span>
                      <span className="flex flex-wrap gap-1">
                        <Button size="sm" variant="ghost" aria-label={`Move ${t.title} up`} disabled={n === 0} onClick={() => edit({ tasks: [...p.tasks.slice(0, n - 1), t, p.tasks[n - 1], ...p.tasks.slice(n + 1)] })}>
                          ↑
                        </Button>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => leave(editAssignmentHref(t.id))} data-testid="edit-task">
                          Edit
                        </Button>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => leave(assignmentHref(t.id, "grading"))} data-testid="task-tests">
                          Automatic tests
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => removeTask(t)}>
                          Delete
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <Button size="sm" variant="outline" disabled={busy} onClick={addTask} data-testid="add-task">
                {busy ? "Saving…" : "Write a coding task"}
              </Button>
              <p className="text-xs text-muted-foreground">The examination is saved first, as it is now.</p>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
