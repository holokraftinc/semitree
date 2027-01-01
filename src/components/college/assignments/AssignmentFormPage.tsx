"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { AuthCard, PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import {
  asCases,
  asFiles,
  asPorts,
  checkAssignment,
  DIFFICULTIES,
  FORMATS,
  fromLocalInput,
  listTypes,
  moduleHeader,
  readAssignment,
  readMaterials,
  saveAssignment,
  toLocalInput,
  type Assignment,
  type AssignmentInput,
  type AssignmentType,
  type Materials,
  type PrivateInput,
  type Problem,
  type TestCase,
} from "@/lib/college/assignments";
import { can, listTopics, openCourse, type OpenedCourse, type Topic } from "@/lib/college/courses";
import { testbenchPaths } from "@/lib/college/evaluation";
import { readQuiz, type Quiz } from "@/lib/college/quizzes";
import { assignmentHref, COLLEGE, courseHref, editExamHref } from "@/lib/college/routes";
import { Panel, StatusBadge, useLoad } from "../ui";
import { sectionOptions, Textarea } from "../courses/shared";
import { CasesField, FilesField, PortsField, Problems, toFiles, toRows } from "./editors";

interface Loaded {
  opened: OpenedCourse;
  topics: Topic[];
  types: AssignmentType[];
  assignment: Assignment | null;
  materials: Materials | null;
  /** The form writes a coding task for this examination, into this section. */
  exam: Quiz | null;
  part: string;
}
interface Query {
  course: string;
  id: string;
  exam: string;
  part: string;
}
async function load(db: Db, q: Query): Promise<{ data: Loaded | null; error: null } | { data: null; error: string }> {
  const a = q.id ? await readAssignment(db, q.id) : null;
  if (a && a.error !== null) return a;
  if (q.id && !a?.data) return { data: null, error: null };
  const x = a?.data?.exam_id || q.exam ? await readQuiz(db, a?.data?.exam_id ?? q.exam, "exam") : null;
  if (x && x.error !== null) return x;
  if (x && !x.data) return { data: null, error: null };
  const course = a?.data?.course_id ?? x?.data?.course_id ?? q.course;
  const [o, t, k, m] = await Promise.all([openCourse(db, course), listTopics(db, course), listTypes(db), q.id ? readMaterials(db, q.id) : null]);
  const bad = o.error ?? k.error ?? (o.data ? t.error : null) ?? m?.error ?? null;
  if (bad !== null) return { data: null, error: bad };
  const allowed = o.data && (a?.data ? can(o.data.rights, "manage_activities", a.data.section_id) : x?.data ? can(o.data.rights, "manage_activities", x.data.section_id) : sectionOptions(o.data, "manage_activities", "x").length > 0);
  return { data: allowed ? { opened: o.data!, topics: t.data ?? [], types: k.data!, assignment: a?.data ?? null, materials: m?.data ?? null, exam: x?.data ?? null, part: a?.data?.part_id ?? q.part } : null, error: null };
}

export function AssignmentFormPage() {
  return (
    <RequireAccount keep>
      <Loader />
    </RequireAccount>
  );
}

function Loader() {
  const { db, user } = useAuth();
  const [query, setQuery] = useState<Query | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setQuery({ course: q.get("course") ?? "", id: q.get("id") ?? "", exam: q.get("exam") ?? "", part: q.get("part") ?? "" });
  }, []);
  const { data, error, loading, reload } = useLoad(db && user && query ? () => load(db, query) : null, `${user?.id}:${query?.course}:${query?.id}:${query?.exam}`);
  if (!db || !query || (!data && loading)) return <PageSpinner label="Loading the form" />;
  if (!data && error) return <Container className="py-12"><ErrorState title="The form couldn't be loaded" description={error} onRetry={() => void reload()} /></Container>;
  if (!data)
    return (
      <AuthCard title="You can't write assignments here">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">Only teachers of the course, and assistants who may write assignments, can.</p>
          <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink>
        </div>
      </AuthCard>
    );
  return <Form key={data.assignment?.id ?? "new"} db={db} {...data} />;
}

const LATE = [
  { value: "no", label: "Not accepted" },
  { value: "until", label: "Accepted until a last date, marked as late" },
];
/** Empty fields of a test case aren't kept. */
const tidy = (c: TestCase[]): TestCase[] =>
  c.map((x) => ({ name: x.name.trim(), ...(x.input?.trim() && { input: x.input }), ...(x.expected?.trim() && { expected: x.expected }), ...(x.note?.trim() && { note: x.note }), ...(typeof x.marks === "number" && { marks: x.marks }),
    ...(x.testbench && { testbench: x.testbench, mode: x.mode ?? "compare", ...(x.args?.trim() && { args: x.args.trim() }), ...(x.seconds !== undefined && { seconds: x.seconds }), ...(x.partial && { partial: true }), ...(x.show && { show: true }) }) }));

function Form({ db, opened, topics, types: allTypes, assignment: a, materials: m, exam, part }: Loaded & { db: Db }) {
  const router = useRouter();
  const { notify } = useAuth();
  const { course, sections } = opened;
  // Students write a coding task in Chip Lab, so the types that are answered in words aren't for it.
  const types = exam ? allTypes.filter((t) => t.answer_format !== "text") : allTypes;
  const [id, setId] = useState(a?.id ?? null);
  const options = sectionOptions(opened, "manage_activities", "Everybody in the course");
  if (a?.section_id && !options.some((o) => o.value === a.section_id)) options.push({ value: a.section_id, label: `Section ${sections.find((s) => s.id === a.section_id)?.name ?? ""}` });
  const [v, setV] = useState({
    title: a?.title ?? "",
    type_id: a?.type_id ?? types[0]?.id ?? "write_module",
    description: a?.description ?? "",
    instructions: a?.instructions ?? "",
    learning_objective: a?.learning_objective ?? "",
    difficulty: a?.difficulty ?? "",
    topic: a?.topic_id ?? "",
    section: a ? (a.section_id ?? "") : (options[0]?.value ?? ""),
    top_module: a?.top_module ?? "",
    expected_behaviour: a?.expected_behaviour ?? "",
    timing_requirements: a?.timing_requirements ?? "",
    design_constraints: a?.design_constraints ?? "",
    max_marks: String(Number(a?.max_marks ?? 10)),
    max_versions: String(a?.max_versions ?? 3),
    format: a?.submission_format ?? "files",
    files: a?.submission_files.join("\n") ?? "",
    start: toLocalInput(a?.available_from ?? null),
    due: toLocalInput(a?.due_at ?? null),
    late: a?.late_until ? "until" : "no",
    late_until: toLocalInput(a?.late_until ?? null),
    late_penalty: String(Number(a?.late_penalty ?? 0)),
    answer_key: m?.answer_key ?? "",
    marking_notes: m?.marking_notes ?? "",
  });
  const [ports, setPorts] = useState(asPorts(a?.ports));
  const [examples, setExamples] = useState(asCases(a?.sample_tests));
  const [secret, setSecret] = useState(asCases(m?.test_cases));
  const [starter, setStarter] = useState(toRows(asFiles(a?.starter_files)));
  const [hidden, setHidden] = useState(toRows(asFiles(m?.hidden_files)));
  const [solution, setSolution] = useState(toRows(asFiles(m?.solution_files)));
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);
  const form = useRef<HTMLDivElement>(null);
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
      setV((x) => ({ ...x, [k]: text }));
      setProblems((x) => x.filter((p) => p.field !== k));
    },
  });
  const wrong = (k: string) => problems.find((p) => p.field === k)?.text;
  const type = types.find((t) => t.id === v.type_id);
  const live = !!a && a.status !== "draft";
  const later = !!v.start && Date.parse(fromLocalInput(v.start)!) > Date.now();

  const save = async (publish: boolean) => {
    const files = toFiles(starter);
    const input: AssignmentInput = {
      title: v.title.trim(),
      type_id: v.type_id,
      description: v.description.trim(),
      instructions: v.instructions.trim(),
      learning_objective: v.learning_objective.trim(),
      difficulty: v.difficulty || null,
      topic_id: v.topic || null,
      section_id: v.section || null,
      top_module: v.top_module.trim() || null,
      ports: ports.map(({ description, ...p }) => ({ ...p, ...(description?.trim() && { description: description.trim() }) })),
      expected_behaviour: v.expected_behaviour.trim(),
      timing_requirements: v.timing_requirements.trim(),
      design_constraints: v.design_constraints.trim(),
      sample_tests: tidy(examples),
      starter_files: files,
      max_marks: Number(v.max_marks),
      max_versions: Number(v.max_versions),
      late_penalty: v.due && v.late === "until" ? Number(v.late_penalty) : 0,
      submission_format: v.format,
      submission_files: v.format === "text" ? [] : [...new Set(v.files.split(/[\n,]/).map((f) => f.trim()).filter(Boolean))],
      // A published one stays published whatever its start; a new one that starts later is scheduled.
      status: publish ? (later ? "scheduled" : "published") : a?.status === "scheduled" && !later ? "published" : (a?.status ?? "draft"),
      available_from: fromLocalInput(v.start),
      due_at: fromLocalInput(v.due),
      late_until: v.due && v.late === "until" ? fromLocalInput(v.late_until) : null,
    };
    const hiddenPart: PrivateInput = { test_cases: tidy(secret), hidden_files: toFiles(hidden), solution_files: toFiles(solution), answer_key: v.answer_key, marking_notes: v.marking_notes.trim() || null };
    if (exam) Object.assign(input, { exam_id: exam.id, part_id: part, section_id: exam.section_id, submission_format: "files", submission_files: [], status: "draft", available_from: null, due_at: null, late_until: null, late_penalty: 0, max_versions: 1 });
    const list = checkAssignment(input, hiddenPart, Date.now());
    if (exam && !input.instructions) list.push({ field: "instructions", text: "Write the problem statement." });
    if (exam && !input.top_module && input.type_id !== "write_testbench") list.push({ field: "top_module", text: "Enter the name the module must have." });
    if (exam && input.max_marks > 1000) list.push({ field: "max_marks", text: "Enter 1000 marks at most." });
    if (v.due && v.late === "until" && !v.late_until) list.push({ field: "late_until", text: "Enter the last date for late work." });
    for (const rows of [starter, hidden, solution]) if (new Set(rows.map((r) => r.path.trim())).size < rows.length) list.push({ field: "", text: "Two files have the same name." });
    setProblems(list);
    setError(null);
    if (list.length) {
      // To the first field that needs attention, once it is marked.
      setTimeout(() => (form.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? form.current)?.scrollIntoView({ block: "center" }), 0);
      return;
    }
    setBusy(true);
    const r = await saveAssignment(db, course, id, input, hiddenPart, setId);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    dirty.current = false;
    notify(publish ? (later ? "The assignment is scheduled." : "The assignment is published.") : "Saved.");
    router.push(exam ? `${editExamHref(exam.id)}#part-${part}` : assignmentHref(r.data));
  };
  return (
    <Container className="max-w-4xl space-y-6 py-8 sm:py-10" data-testid="assignment-form">
      <div>
        <p className="text-sm text-muted-foreground">
          <Link href={exam ? editExamHref(exam.id) : courseHref(course.id, "assignments")} className="hover:text-foreground hover:underline">
            {exam ? exam.title : `${course.code} ${course.title}`}
          </Link>
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{exam ? (a ? "Edit the coding task" : "Write a coding task") : a ? "Edit the assignment" : "Write an assignment"}</h1>
          {a && !exam && <StatusBadge status={a.status} />}
        </div>
      </div>
      {live && <Alert variant="info">Students who already started keep the starter files they got. What was handed in never changes.</Alert>}
      <div ref={form} className="space-y-6" onInput={() => (dirty.current = true)}>
        <Panel title={exam ? "The coding task" : "The assignment"}>
          <div className="space-y-4">
            <Select label="Type" options={types.map((t) => ({ value: t.id, label: t.name }))} help={type?.help} {...field("type_id")} onChange={(e) => {
              const next = types.find((t) => t.id === e.target.value);
              // The format follows the type as long as it wasn't chosen differently.
              setV((x) => ({ ...x, type_id: e.target.value, format: !live && next && x.format === (type?.answer_format ?? "files") ? next.answer_format : x.format }));
            }} />
            <Input label="Title" required maxLength={200} {...field("title")} />
            {!exam && <Textarea label="Short description" rows={2} maxLength={2000} help="One or two lines, shown in the list of assignments." {...field("description")} />}
            <div className="grid gap-4 sm:grid-cols-2">
              {!exam && <Select label="For" options={options} {...field("section")} />}
              {!exam && <Select label="Topic" options={[{ value: "", label: "Without a topic" }, ...topics.map((t) => ({ value: t.id, label: t.title }))]} {...field("topic")} />}
              {!exam && <Select label="Difficulty" options={[{ value: "", label: "Not given" }, ...DIFFICULTIES]} {...field("difficulty")} />}
              <Input label="Maximum marks" type="number" min={0.5} step={0.5} required {...field("max_marks")} />
            </div>
            {!exam && <Textarea label="Learning objective" rows={2} maxLength={2000} {...field("learning_objective")} />}
          </div>
        </Panel>
        <Panel title="Specification">
          <div className="space-y-4">
            <Textarea label="Problem statement" rows={8} maxLength={50000} required {...field("instructions")} />
            <Input label="Module name" maxLength={64} spellCheck={false} placeholder="counter" {...field("top_module")} />
            <PortsField name={v.top_module.trim()} ports={ports} onChange={setPorts} error={wrong("ports")} />
            <Textarea label="Expected behaviour" rows={4} maxLength={20000} {...field("expected_behaviour")} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Textarea label="Timing requirements" rows={3} maxLength={10000} help="Clock, reset and latency, where they matter." {...field("timing_requirements")} />
              <Textarea label="Constraints" rows={3} maxLength={10000} help="For example: no latches, structural Verilog only." {...field("design_constraints")} />
            </div>
          </div>
        </Panel>
        <Panel title="What students get">
          <div className="space-y-6">
            <FilesField
              db={db}
              label="Starter files"
              help={v.format === "text" ? "The code to read. Students see it on the assignment's page." : "They open in Chip Lab as the student's own copy. Without any, students start with an empty module that has the ports above."}
              rows={starter}
              onChange={setStarter}
              error={wrong("starter_files")}
              testId="starter"
              starter={{ path: `${v.top_module.trim() || "design"}.v`, text: `${moduleHeader(v.top_module.trim(), ports.filter((p) => p.name))}\n\n  // Your code here.\n\nendmodule\n` }}
            />
            <CasesField label="Public examples" help="Students see these. Use them to make the task clear." cases={examples} onChange={setExamples} error={wrong("sample_tests")} testId="samples" />
          </div>
        </Panel>
        <Panel title="Only for teachers" intro={`Private tests, the solution and the answer key are never sent to students, not even after the ${exam ? "examination" : "due date"}.`} testId="private-part">
          <div className="space-y-6">
            <CasesField label="Private test cases" help="What the work is checked against: by you, or automatically with one of the private testbenches below." cases={secret} testbenches={testbenchPaths(hidden.map((f) => f.path))} onChange={setSecret} marks error={wrong("test_cases")} testId="private-cases" />
            <FilesField db={db} label="Private testbenches" help="For automatic tests, and to open a student's code together with them in Chip Lab when you review." rows={hidden} onChange={setHidden} error={wrong("hidden_files")} testId="hidden-files" />
            <FilesField db={db} label="Solution" help="Your own version, to compare with. Automatic tests are tried with it before they are used." rows={solution} onChange={setSolution} error={wrong("solution_files")} testId="solution-files" />
            <div className="grid gap-4 sm:grid-cols-2">
              <Textarea label="Answer key" rows={4} maxLength={50000} help="For a written answer, such as the right simulation output." {...field("answer_key")} />
              <Textarea label="Notes for marking" rows={4} maxLength={50000} {...field("marking_notes")} />
            </div>
          </div>
        </Panel>
        {!exam && <Panel title="Dates and handing in">
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Start" type="datetime-local" help="Students see it from then on. Empty: as soon as it is published." {...field("start")} />
              <Input label="Due" type="datetime-local" {...field("due")} error={wrong("due_at")} />
              <Select label="Late work" options={LATE} disabled={!v.due} {...field("late")} />
              {v.due && v.late === "until" && (
                <>
                  <Input label="Last date for late work" type="datetime-local" {...field("late_until")} />
                  <Input label="Taken off for each day late (%)" type="number" min={0} max={100} help="Students see this rule, and you see the amount when you mark. You still enter the marks yourself." {...field("late_penalty")} />
                </>
              )}
              <Input label="Attempts" type="number" min={1} max={50} help="How often a student can hand in. Every version is kept." {...field("max_versions")} />
              <Select label="Students hand in" options={FORMATS} disabled={live} {...field("format")} />
            </div>
            {v.format !== "text" && (
              <Textarea label="Files to hand in" rows={2} spellCheck={false} className="font-mono text-xs" placeholder="rtl/counter.v" help="One name per line. Exactly these are taken, and all of them have to be there. Empty: the whole project." {...field("files")} error={wrong("submission_files")} />
            )}
          </div>
        </Panel>}
      </div>
      <Problems list={problems.map((p) => p.text)} />
      {error && <Alert variant="danger">{error}</Alert>}
      {course.status !== "active" && !exam && <Alert variant="warning">This course isn&apos;t published, so students don&apos;t see its assignments yet.</Alert>}
      <div className="flex flex-wrap gap-2">
        {live || exam ? (
          <Button disabled={busy} onClick={() => void save(false)} data-testid="save-assignment">
            {busy ? "Saving…" : exam ? "Save the coding task" : "Save the changes"}
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={() => void save(true)} data-testid="publish-assignment">
              {busy ? "Saving…" : later ? "Save and schedule" : "Save and publish"}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void save(false)} data-testid="save-draft">
              Save as a draft
            </Button>
          </>
        )}
        <ButtonLink variant="ghost" href={exam ? editExamHref(exam.id) : a ? assignmentHref(a.id) : courseHref(course.id, "assignments")}>
          Cancel
        </ButtonLink>
      </div>
    </Container>
  );
}
