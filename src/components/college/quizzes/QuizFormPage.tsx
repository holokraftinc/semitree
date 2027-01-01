"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { fieldBase, Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { AuthCard, PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { DIFFICULTIES, fromLocalInput, toLocalInput, type Problem } from "@/lib/college/assignments";
import { can, openCourse, type OpenedCourse } from "@/lib/college/courses";
import {
  byHand,
  checkQuiz,
  countQuestions,
  inText,
  kindLabel,
  KINDS,
  listQuestions,
  listQuizzes,
  readQuestionsOf,
  readQuiz,
  RELEASE_LEVELS,
  RELEASE_MODES,
  saveQuiz,
  showsAnswers,
  SUBJECTS,
  subjectLabel,
  totalMarks,
  type ItemRow,
  type ListedBank,
  type Pool,
  type Quiz,
  type QuizInput,
} from "@/lib/college/quizzes";
import { COLLEGE, courseHref, quizHref } from "@/lib/college/routes";
import { cn } from "@/lib/utils/cn";
import { Dialog, Panel, StatusBadge, useLoad } from "../ui";
import { Check, count, sectionOptions, Textarea } from "../courses/shared";
import { Problems } from "../assignments/editors";
import { bankLabel, QuestionBrowser } from "./QuestionBrowser";
import { number } from "./shared";

export interface Row {
  id: string;
  prompt: string;
  kind: string;
  subject: string;
  marks: string;
  negative: string;
}
export type DrawRow = Omit<Pool, "pick" | "marks" | "negative_marks" | "position"> & { key: string; pick: string; marks: string; negative: string };
export const rowOf = (i: ItemRow): Row => ({ id: i.question_id, prompt: i.question?.prompt ?? "A question of a bank you can't open", kind: i.question?.kind ?? "", subject: i.question?.subject ?? "", marks: number(i.marks), negative: number(i.negative_marks) });
export const drawOf = (p: Pool, i: number): DrawRow => ({ key: `p${i}`, bank_id: p.bank_id, subject: p.subject ?? "", topic: p.topic ?? "", difficulty: p.difficulty ?? "", kind: p.kind ?? "", tag: p.tag ?? "", pick: String(p.pick), marks: number(p.marks), negative: number(p.negative_marks) });
interface Loaded {
  opened: OpenedCourse;
  quiz: Quiz | null;
  rows: Row[];
  draws: DrawRow[];
  banks: ListedBank[];
  topics: string[];
  tags: string[];
  /** Somebody has started: the questions and marks are fixed. */
  started: boolean;
}
async function load(db: Db, q: { course: string; id: string }): Promise<{ data: Loaded | null; error: null } | { data: null; error: string }> {
  const a = q.id ? await readQuiz(db, q.id) : null;
  if (a && a.error !== null) return a;
  if (q.id && !a?.data) return { data: null, error: null };
  const quiz = a?.data ?? null;
  const o = await openCourse(db, quiz?.course_id ?? q.course);
  if (o.error !== null) return o;
  if (!o.data || !(quiz ? can(o.data.rights, "manage_activities", quiz.section_id) : sectionOptions(o.data, "manage_activities", "x").length > 0)) return { data: null, error: null };
  const [l, r, n] = await Promise.all([listQuestions(db, o.data.course.institution_id, {}), quiz ? readQuestionsOf(db, quiz.id) : null, quiz ? listQuizzes(db, quiz.course_id) : null]);
  const bad = l.error ?? r?.error ?? n?.error ?? null;
  if (bad !== null) return { data: null, error: bad };
  return {
    data: {
      opened: o.data,
      quiz,
      banks: l.data!.banks,
      topics: l.data!.topics,
      tags: l.data!.tags,
      started: (n?.data?.rows.find((x) => x.id === quiz?.id)?.attempts ?? 0) > 0,
      rows: (r?.data?.items ?? []).map(rowOf),
      draws: (r?.data?.pools ?? []).map(drawOf),
    },
    error: null,
  };
}

export function QuizFormPage() {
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
      <AuthCard title="You can't write quizzes here">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">Only teachers of the course, and assistants who may write assignments and quizzes, can.</p>
          <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink>
        </div>
      </AuthCard>
    );
  return <Form key={data.quiz?.id ?? "new"} db={db} {...data} />;
}

/** Which questions a draw takes. */
export const fits = (d: DrawRow) => ({ bank_id: d.bank_id, subject: d.subject, topic: d.topic, difficulty: d.difficulty, kind: d.kind, tag: d.tag });
export const int = (s: string) => (s.trim() === "" ? null : Number(s));

function Form({ db, opened, quiz: a, rows: firstRows, draws: firstDraws, banks, topics, tags, started }: Loaded & { db: Db }) {
  const router = useRouter();
  const { notify } = useAuth();
  const { course, sections } = opened;
  const options = sectionOptions(opened, "manage_activities", "Everybody in the course");
  if (a?.section_id && !options.some((o) => o.value === a.section_id)) options.push({ value: a.section_id, label: `Section ${sections.find((s) => s.id === a.section_id)?.name ?? ""}` });
  const [v, setV] = useState({
    title: a?.title ?? "",
    description: a?.description ?? "",
    instructions: a?.instructions ?? "",
    section: a ? (a.section_id ?? "") : (options[0]?.value ?? ""),
    opens_at: toLocalInput(a?.opens_at ?? null),
    closes_at: toLocalInput(a?.closes_at ?? null),
    duration: a ? String(a.duration_minutes ?? "") : "30",
    max_attempts: String(a?.max_attempts ?? 1),
    passing_marks: a?.passing_marks == null ? "" : number(a.passing_marks),
    release_mode: a?.release_mode ?? "manual",
    release_at: toLocalInput(a?.release_at ?? null),
    release_level: a?.release_level ?? "answers",
  });
  const [mix, setMix] = useState({ questions: a?.shuffle_questions ?? true, options: a?.shuffle_options ?? true, negative: a?.negative_marking ?? false });
  const [rows, setRows] = useState(firstRows);
  const [draws, setDraws] = useState(firstDraws);
  const [picking, setPicking] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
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
    setProblems((p) => p.filter((y) => y.field !== "questions"));
    set(x);
  };
  const live = !!a && a.status !== "draft";
  const later = !!v.opens_at && Date.parse(fromLocalInput(v.opens_at)!) > Date.now();
  const items = rows.map((r, i) => ({ question_id: r.id, marks: Number(r.marks), negative_marks: mix.negative && !byHand(r.kind) ? Number(r.negative || 0) : 0, position: i + 1 }));
  const pools = draws.map((d, i) => ({ ...fits(d), pick: Number(d.pick), marks: Number(d.marks), negative_marks: mix.negative ? Number(d.negative || 0) : 0, position: rows.length + i + 1 }));
  const total = totalMarks(items, pools);

  const save = async (publish: boolean) => {
    const input: QuizInput = {
      title: v.title.trim(),
      description: v.description.trim(),
      instructions: v.instructions.trim(),
      section_id: v.section || null,
      opens_at: fromLocalInput(v.opens_at),
      closes_at: fromLocalInput(v.closes_at),
      duration_minutes: int(v.duration),
      max_attempts: Number(v.max_attempts),
      passing_marks: int(v.passing_marks),
      shuffle_questions: mix.questions,
      shuffle_options: mix.options,
      negative_marking: mix.negative,
      release_mode: v.release_mode,
      release_at: v.release_mode === "on_date" ? fromLocalInput(v.release_at) : null,
      release_level: v.release_level,
      status: publish ? (later ? "scheduled" : "published") : a?.status === "scheduled" && !later ? "published" : (a?.status ?? "draft"),
      ...(!started && { items, pools }),
    };
    const list = checkQuiz(input, Date.now());
    setProblems(list);
    setError(null);
    if (list.length) {
      setTimeout(() => (box.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-wrong]') ?? box.current)?.scrollIntoView({ block: "center" }), 0);
      return;
    }
    setBusy(true);
    const r = await saveQuiz(db, course.id, a?.id ?? null, input);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    dirty.current = false;
    notify(publish ? (later ? "The quiz is scheduled." : "The quiz is published.") : "Saved.");
    router.push(quizHref(r.data));
  };
  const wrong = problems.find((p) => p.field === "questions")?.text;
  return (
    <Container className="max-w-4xl space-y-6 py-8 sm:py-10" data-testid="quiz-form">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={courseHref(course.id, "quizzes")} className="hover:text-foreground hover:underline">
            {course.code} {course.title}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{a ? "Edit the quiz" : "Write a quiz"}</h1>
          {a && <StatusBadge status={a.status} />}
        </div>
      </div>
      {started && <Alert variant="info">Students have started, so the questions and their marks are fixed. A new end or time limit also counts for those who are at it now.</Alert>}
      <div ref={box} className="space-y-6">
        <Panel title="The quiz">
          <div className="space-y-4">
            <Input label="Title" required maxLength={200} {...field("title")} />
            <Textarea label="Short description" rows={2} maxLength={2000} help="One or two lines: what it is about." {...field("description")} />
            <Textarea label="Instructions" rows={3} maxLength={20000} help="Students read these before they press Start." {...field("instructions")} />
            <Select label="For" options={options} {...field("section")} />
          </div>
        </Panel>
        <Panel title="Questions" testId="quiz-questions">
          <div className="space-y-5">
            <p className="text-sm" data-testid="quiz-total">
              {count(rows.length + pools.reduce((n, p) => n + (p.pick || 0), 0), "question")}, {number(Number.isFinite(total) ? total : 0)} marks in total.
            </p>
            {wrong && (
              <p role="alert" data-wrong className="text-sm font-medium text-danger">
                {wrong}
              </p>
            )}
            {!started && (
              <>
                <Check label="Negative marking" help="A wrong answer costs the marks you set. Answers that you mark by hand never do, and nobody ends below 0." checked={mix.negative} onChange={(e) => change(setMix)({ ...mix, negative: e.target.checked })} />
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold">Chosen questions</h3>
                  <p className="text-sm text-muted-foreground">Every student gets these.</p>
                  {rows.length > 0 && <Rows rows={rows} negative={mix.negative} onChange={change(setRows)} />}
                  <Button size="sm" variant="outline" onClick={() => setPicking(true)} data-testid="choose-questions">
                    Choose from the question bank
                  </Button>
                </div>
                <Draws db={db} draws={draws} banks={banks} topics={topics} tags={tags} negative={mix.negative} onChange={change(setDraws)} />
              </>
            )}
            <div className="space-y-2">
              <Check label="Mix the order of the questions" checked={mix.questions} onChange={(e) => change(setMix)({ ...mix, questions: e.target.checked })} />
              <Check label="Mix the order of the answer choices" help="Except for questions that keep theirs." checked={mix.options} onChange={(e) => change(setMix)({ ...mix, options: e.target.checked })} />
            </div>
          </div>
        </Panel>
        <Panel title="Time and attempts">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="Start" type="datetime-local" help="Empty: as soon as it is published." {...field("opens_at")} />
            <Input label="End" type="datetime-local" help="Nobody can go on after this. Empty: open until you close it." {...field("closes_at")} />
            <Input label="Time limit in minutes" type="number" min={1} max={1440} step={1} help="From the moment a student starts. Empty: no limit." {...field("duration")} />
            <Input label="Attempts" type="number" min={1} max={50} step={1} help="The best one counts." {...field("max_attempts")} />
            <Input label="Marks to pass" type="number" min={0} step="any" help="Empty: nothing is said about passing." {...field("passing_marks")} />
          </div>
        </Panel>
        <Panel title="Results" intro="Students see nothing of the result before this.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="Results come out" options={RELEASE_MODES} {...field("release_mode")} />
            <Select label="Students see" options={RELEASE_LEVELS} help={showsAnswers(v.release_level) ? "Right answers wait until the student has no attempt left, or the quiz has ended." : undefined} {...field("release_level")} />
            {v.release_mode === "on_date" && <Input label="Date of the results" type="datetime-local" {...field("release_at")} />}
          </div>
          {v.release_mode === "immediately" && showsAnswers(v.release_level) && <Alert variant="warning" className="mt-4">Somebody who finishes early can pass the right answers on to those who haven&apos;t started. “When the quiz ends” avoids that.</Alert>}
        </Panel>
      </div>
      <Problems list={problems.map((p) => p.text)} />
      {error && <Alert variant="danger">{error}</Alert>}
      {course.status !== "active" && <Alert variant="warning">This course isn&apos;t published, so students don&apos;t see its quizzes yet.</Alert>}
      <div className="flex flex-wrap gap-2">
        {live ? (
          <Button disabled={busy} onClick={() => void save(false)} data-testid="save-quiz">
            {busy ? "Saving…" : "Save the changes"}
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={() => void save(true)} data-testid="publish-quiz">
              {busy ? "Saving…" : later ? "Save and schedule" : "Save and publish"}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void save(false)} data-testid="save-quiz-draft">
              Save as a draft
            </Button>
          </>
        )}
        <ButtonLink variant="ghost" href={a ? quizHref(a.id) : courseHref(course.id, "quizzes")}>
          Cancel
        </ButtonLink>
      </div>
      <Dialog open={picking} onClose={() => setPicking(false)} title="Choose questions" wide testId="pick-dialog">
        <QuestionBrowser
          db={db}
          institution={course.institution_id}
          pick={{
            has: (id) => rows.some((r) => r.id === id),
            toggle: (q) => change(setRows)(rows.some((r) => r.id === q.id) ? rows.filter((r) => r.id !== q.id) : [...rows, { id: q.id, prompt: q.prompt, kind: q.kind, subject: q.subject, marks: number(q.marks), negative: number(q.negative) }]),
          }}
        />
        <div className="sticky bottom-0 -mx-5 mt-4 flex items-center justify-between gap-3 border-t border-border bg-card px-5 py-3 text-sm sm:-mx-6 sm:px-6">
          <span>{count(rows.length, "question")} chosen</span>
          <Button size="sm" onClick={() => setPicking(false)} data-testid="picked">
            Done
          </Button>
        </div>
      </Dialog>
    </Container>
  );
}

const small = cn(fieldBase, "h-9 w-20 px-2");

export function Rows({ rows, negative, onChange }: { rows: Row[]; negative: boolean; onChange: (r: Row[]) => void }) {
  const set = (i: number, v: Partial<Row>) => onChange(rows.map((r, n) => (n === i ? { ...r, ...v } : r)));
  const move = (i: number, d: -1 | 1) => {
    const next = rows.slice();
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  return (
    <ol className="divide-y divide-border rounded-lg border border-border">
      {rows.map((r, i) => (
        <li key={r.id} className="space-y-2 p-3 text-sm" data-testid="chosen">
          <p className="line-clamp-2 break-words">
            <span className="text-muted-foreground">{i + 1}.</span> {r.prompt}
            {r.kind && <span className="text-muted-foreground"> ({[kindLabel(r.kind), subjectLabel(r.subject)].map(inText).join(", ")})</span>}
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <label className="flex items-center gap-2">
              Marks <input type="number" min={0.25} step="any" value={r.marks} onChange={(e) => set(i, { marks: e.target.value })} className={small} />
            </label>
            {negative && !byHand(r.kind) && (
              <label className="flex items-center gap-2">
                If wrong, minus <input type="number" min={0} step="any" value={r.negative} onChange={(e) => set(i, { negative: e.target.value })} className={small} data-testid="negative" />
              </label>
            )}
            <span className="ml-auto flex gap-1">
              <Button size="sm" variant="ghost" aria-label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Move question ${i + 1} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                ↓
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Remove question ${i + 1}`} onClick={() => onChange(rows.filter((_, n) => n !== i))}>
                Remove
              </Button>
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Draws({ db, draws, banks, topics, tags, negative, onChange }: { db: Db; draws: DrawRow[]; banks: ListedBank[]; topics: string[]; tags: string[]; negative: boolean; onChange: (d: DrawRow[]) => void }) {
  const next = useRef(draws.length);
  const set = (i: number, v: Partial<DrawRow>) => onChange(draws.map((r, n) => (n === i ? { ...r, ...v } : r)));
  const any = (label: string, list: Array<{ value: string; label: string }>) => [{ value: "", label }, ...list];
  const plain = (list: string[]) => list.map((t) => ({ value: t, label: t }));
  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Random questions</h3>
      <p className="text-sm text-muted-foreground">Each attempt draws its own from a bank. Nobody gets a question twice in one attempt.</p>
      {draws.map((d, i) => (
        <fieldset key={d.key} className="space-y-3 rounded-lg border border-border p-3" data-testid="draw">
          <legend className="sr-only">Draw {i + 1}</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <Input label="How many" type="number" min={1} max={200} step={1} value={d.pick} onChange={(e) => set(i, { pick: e.target.value })} />
            <Input label="Marks for each" type="number" min={0.25} step="any" value={d.marks} onChange={(e) => set(i, { marks: e.target.value })} />
            {negative && <Input label="If wrong, minus" type="number" min={0} step="any" value={d.negative} onChange={(e) => set(i, { negative: e.target.value })} />}
            <Select label="From" options={banks.map((b) => ({ value: b.id, label: bankLabel(b) }))} value={d.bank_id} onChange={(e) => set(i, { bank_id: e.target.value })} />
            <Select label="Subject" options={any("Any", SUBJECTS)} value={d.subject} onChange={(e) => set(i, { subject: e.target.value })} />
            <Select label="Topic" options={any("Any", plain(topics))} value={d.topic} onChange={(e) => set(i, { topic: e.target.value })} />
            <Select label="Type" options={any("Any", KINDS)} value={d.kind} onChange={(e) => set(i, { kind: e.target.value })} />
            <Select label="Difficulty" options={any("Any", DIFFICULTIES)} value={d.difficulty} onChange={(e) => set(i, { difficulty: e.target.value })} />
            <Select label="Tag" options={any("Any", plain(tags))} value={d.tag} onChange={(e) => set(i, { tag: e.target.value })} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Fitting db={db} d={d} />
            <Button size="sm" variant="ghost" aria-label={`Remove draw ${i + 1}`} onClick={() => onChange(draws.filter((_, n) => n !== i))}>
              Remove
            </Button>
          </div>
        </fieldset>
      ))}
      <Button
        size="sm"
        variant="outline"
        disabled={banks.length === 0}
        onClick={() => onChange([...draws, { key: `n${next.current++}`, bank_id: banks[0].id, subject: "", topic: "", difficulty: "", kind: "", tag: "", pick: "5", marks: "1", negative: "0" }])}
        data-testid="add-draw"
      >
        Add a random draw
      </Button>
    </div>
  );
}

function Fitting({ db, d }: { db: Db; d: DrawRow }) {
  const p: Pool = { ...fits(d), pick: 1, marks: 1, negative_marks: 0, position: 0 };
  const { data, error } = useLoad<number>(() => countQuestions(db, p), JSON.stringify(p));
  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (data === null) return <p className="text-sm text-muted-foreground">Counting…</p>;
  const few = data < Number(d.pick);
  return (
    <p className={cn("text-sm", few ? "font-medium text-danger" : "text-muted-foreground")} data-testid="fitting">
      {count(data, "question")} in use {data === 1 ? "fits" : "fit"}.{few && " That is too few."}
    </p>
  );
}
