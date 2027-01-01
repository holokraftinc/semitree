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
import { DIFFICULTIES, type Problem } from "@/lib/college/assignments";
import { openCourse, type OpenedCourse } from "@/lib/college/courses";
import {
  asBody,
  byHand,
  checkQuestion,
  deleteQuestion,
  dropQuestionImage,
  KINDS,
  listQuestions,
  questionVersions,
  readLines,
  readQuestion,
  saveQuestion,
  setQuestionStatus,
  SUBJECTS,
  uploadQuestionImage,
  type Body,
  type Key,
  type Kind,
  type OpenedQuestion,
  type QuestionInput,
  type QuestionList,
  type VersionRow,
} from "@/lib/college/quizzes";
import { COLLEGE, courseHref, questionHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { ConfirmDialog, Dialog, Panel, StatusBadge, useLoad } from "../ui";
import { Check, Textarea } from "../courses/shared";
import { Problems } from "../assignments/editors";
import { bankLabel } from "./QuestionBrowser";
import { AnswerField, Asked, Reviewed, QuestionImage } from "./shared";

interface Loaded {
  opened: OpenedCourse;
  list: QuestionList;
  found: OpenedQuestion | null;
}
async function load(db: Db, q: { course: string; id: string }): Promise<{ data: Loaded | null; error: null } | { data: null; error: string }> {
  const o = await openCourse(db, q.course);
  if (o.error !== null) return o;
  if (!o.data) return { data: null, error: null };
  const [l, f] = await Promise.all([listQuestions(db, o.data.course.institution_id, {}), q.id ? readQuestion(db, q.id) : null]);
  const bad = l.error ?? f?.error ?? null;
  if (bad !== null) return { data: null, error: bad };
  if (l.data!.banks.length === 0 || (q.id && !f?.data)) return { data: null, error: null };
  return { data: { opened: o.data, list: l.data!, found: f?.data ?? null }, error: null };
}

export function QuestionPage() {
  return (
    <RequireAccount keep>
      <Loader />
    </RequireAccount>
  );
}

function Loader() {
  const { db, user } = useAuth();
  const [query, setQuery] = useState<{ course: string; id: string; bank: string; n: number } | null>(null);
  const read = () => {
    const q = new URLSearchParams(window.location.search);
    setQuery((x) => ({ course: q.get("course") ?? "", id: q.get("id") ?? "", bank: q.get("bank") ?? "", n: (x?.n ?? 0) + 1 }));
  };
  useEffect(read, []);
  const { data, error, loading, reload } = useLoad(db && user && query ? () => load(db, query) : null, `${user?.id}:${JSON.stringify(query)}`);
  if (!db || !query || (!data && loading)) return <PageSpinner label="Loading the question" />;
  if (!data && error) return <Container className="py-12"><ErrorState title="The question couldn't be loaded" description={error} onRetry={() => void reload()} /></Container>;
  if (!data)
    return (
      <AuthCard title="You can't open this question">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">Questions are only for teachers who can use their bank.</p>
          <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink>
        </div>
      </AuthCard>
    );
  return <Form key={`${data.found?.question.id ?? "new"}:${query.n}`} db={db} {...data} bank={query.bank} again={read} />;
}

const LANGUAGES = [
  { value: "verilog", label: "Verilog" },
  { value: "systemverilog", label: "SystemVerilog" },
  { value: "vhdl", label: "VHDL" },
];
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const num = (s: string) => (s.trim() === "" ? undefined : Number(s));

function start(f: OpenedQuestion | null) {
  const body: Body = asBody(f?.question.body);
  const key: Key = f?.key ?? {};
  const kind = (f?.question.kind ?? "mcq") as Kind;
  const a = key.answer;
  return {
    kind,
    prompt: f?.question.prompt ?? "",
    code: body.code ?? "",
    language: body.language ?? "verilog",
    options: body.options?.length ? body.options : ["", "", "", ""],
    right: kind === "multi" && Array.isArray(a) ? (a as number[]) : kind === "mcq" && typeof a === "number" ? [a] : [],
    keep: body.keep_order ?? false,
    partial: body.partial ?? false,
    truth: kind === "true-false" && typeof a === "boolean" ? String(a) : "",
    blanks: kind === "blanks" && Array.isArray(a) ? (a as string[][]).map((b) => b.join("\n")) : [""],
    number: kind === "calculation" && typeof a === "number" ? String(a) : "",
    tolerance: key.tolerance ? String(key.tolerance) : "",
    unit: body.unit ?? "",
    accepted: [...(kind === "text" && typeof a === "string" && a && !key.accepted?.length ? [a] : []), ...(key.accepted ?? [])].join("\n"),
    exact: key.case_sensitive ?? false,
    model: byHand(kind) && typeof a === "string" ? a : "",
    prints: kind === "output" && typeof a === "string" ? a : "",
    faulty: kind === "error-line" && Array.isArray(a) ? a.join(", ") : "",
    explanation: key.explanation ?? "",
    subject: f?.question.subject ?? "digital_logic",
    topic: f?.question.topic ?? "",
    difficulty: f?.question.difficulty ?? "",
    tags: f?.question.tags.join(", ") ?? "",
    marks: String(Number(f?.question.default_marks ?? 1)),
    negative: String(Number(f?.question.negative_marks ?? 0)),
    image: f?.question.image_path ?? null,
    image_alt: f?.question.image_alt ?? "",
  };
}
type Draft = ReturnType<typeof start>;

/** The form as it is kept: only what belongs to the type. */
function toInput(v: Draft, status: string): QuestionInput {
  const body: Body = {};
  const key: Key = {};
  if (v.code.trim()) Object.assign(body, { code: v.code.replace(/\s+$/, ""), language: v.language });
  if (v.explanation.trim()) key.explanation = v.explanation.trim();
  if (v.kind === "mcq" || v.kind === "multi") {
    // Empty places at the end aren't choices.
    const options = v.options.map((o) => o.trim());
    while (options.length > 2 && !options[options.length - 1]) options.pop();
    body.options = options;
    if (v.keep) body.keep_order = true;
    const right = v.right.filter((i) => i < options.length).sort((a, b) => a - b);
    if (v.kind === "multi") {
      key.answer = right;
      if (v.partial) body.partial = true;
    } else if (right.length) key.answer = right[0];
  }
  if (v.kind === "true-false" && v.truth) key.answer = v.truth === "true";
  if (v.kind === "blanks") {
    key.answer = v.blanks.map(lines);
    body.blanks = v.blanks.length;
    if (v.partial) body.partial = true;
  }
  if (v.kind === "calculation") {
    key.answer = num(v.number);
    if (num(v.tolerance)) key.tolerance = num(v.tolerance);
    if (v.unit.trim()) body.unit = v.unit.trim();
  }
  if (v.kind === "text") {
    key.accepted = lines(v.accepted);
    key.answer = v.model.trim();
  }
  if ((v.kind === "blanks" || v.kind === "text") && v.exact) key.case_sensitive = true;
  if (v.kind === "output") key.answer = v.prints;
  if (v.kind === "error-line") key.answer = readLines(v.faulty);
  if (v.kind === "code" || v.kind === "testbench") key.answer = v.model.replace(/\s+$/, "");
  return {
    kind: v.kind,
    prompt: v.prompt.trim(),
    body,
    key,
    subject: v.subject,
    topic: v.topic.trim(),
    difficulty: v.difficulty,
    tags: [...new Set(v.tags.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))],
    default_marks: Number(v.marks),
    negative_marks: byHand(v.kind) ? 0 : Number(v.negative || 0),
    status,
    image_path: v.image,
    image_alt: v.image ? v.image_alt.trim() : "",
  };
}

function Form({ db, opened, list, found, bank: wanted, again }: Loaded & { db: Db; bank: string; again: () => void }) {
  const router = useRouter();
  const { notify } = useAuth();
  const { course } = opened;
  const q = found?.question ?? null;
  const banks = list.banks.filter((b) => b.can_edit);
  const edits = q ? banks.some((b) => b.id === q.bank_id) : banks.length > 0;
  const [bank, setBank] = useState(q?.bank_id ?? banks.find((b) => b.id === wanted)?.id ?? banks.find((b) => b.course_id === course.id)?.id ?? banks[0]?.id ?? "");
  const [v, setV] = useState<Draft>(() => start(found));
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState(false);
  const [history, setHistory] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dirty = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  const back = courseHref(course.id, "questions");
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, []);
  const set = (x: Partial<Draft>) => {
    dirty.current = true;
    setV((y) => ({ ...y, ...x }));
    setProblems([]);
  };
  const wrong = (k: string) => problems.find((p) => p.field === k)?.text;
  type Text = { [K in keyof Draft]: Draft[K] extends string ? K : never }[keyof Draft];
  const field = (k: Text, problem: string = k) => ({ name: k, value: v[k] as string, error: wrong(problem), onChange: (e: { target: { value: string } }) => set({ [k]: e.target.value }) });
  const type = KINDS.find((k) => k.value === v.kind)!;
  const save = async (status: string, more: boolean) => {
    const input = toInput(v, status);
    const bad = checkQuestion(input);
    setProblems(bad);
    setError(null);
    if (bad.length) {
      setTimeout(() => (box.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? box.current)?.scrollIntoView({ block: "center" }), 0);
      return;
    }
    setBusy(true);
    const r = await saveQuestion(db, bank, q?.id ?? null, input);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    dirty.current = false;
    notify(status === "draft" ? "Saved as a draft." : "The question is saved.");
    if (!more) return router.push(back);
    window.history.replaceState(window.history.state, "", questionHref(course.id, { bank }));
    window.scrollTo({ top: 0 });
    again();
  };
  const choices = v.kind === "mcq" || v.kind === "multi";
  const needsCode = v.kind === "output" || v.kind === "error-line";
  const shown = toInput(v, "active");
  const asked = { question_id: "preview", version: 1, kind: v.kind, prompt: shown.prompt || "Your question", body: shown.body, marks: Number(v.marks) || 0, negative: shown.negative_marks, image: v.image, image_alt: v.image_alt };
  return (
    <Container className="max-w-4xl space-y-6 py-8 sm:py-10" data-testid="question-form">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm text-muted-foreground">
            <Link href={back} className="hover:text-foreground hover:underline">
              Question bank of {course.code}
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{!q ? "Write a question" : edits ? "Edit the question" : "Question"}</h1>
            {q && q.status !== "active" && <StatusBadge status={q.status} />}
          </div>
        </div>
        {q && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setHistory(true)} data-testid="versions">
              Earlier versions
            </Button>
            {edits && q.status !== "draft" && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const r = await setQuestionStatus(db, q.id, q.status === "retired" ? "active" : "retired");
                  if (r.error !== null) return setError(r.error);
                  notify(q.status === "retired" ? "The question is in use again." : "Retired. Quizzes that have it keep it; new draws don't take it.");
                  dirty.current = false;
                  again();
                }}
                data-testid="retire"
              >
                {q.status === "retired" ? "Use it again" : "Retire"}
              </Button>
            )}
            {edits && (
              <Button size="sm" variant="ghost" onClick={() => setDeleting(true)}>
                Delete
              </Button>
            )}
          </div>
        )}
      </div>
      {!edits && <Alert variant="info">This question belongs to a bank that you can use but not change.</Alert>}
      {q && edits && q.status === "active" && <Alert variant="info">Students who already had this question keep the version they got. Correcting the answer key doesn&apos;t change marks by itself: open the quiz, then Questions, and mark it again there.</Alert>}
      <fieldset disabled={!edits} className="min-w-0">
        <div ref={box} className="space-y-6">
          <Panel title="The question">
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Select label="Type" name="kind" options={KINDS} help={type.help} value={v.kind} onChange={(e) => set({ kind: e.target.value as Kind })} />
                <Select label="Bank" name="bank" options={(edits ? banks : list.banks).map((b) => ({ value: b.id, label: bankLabel(b) }))} value={bank} onChange={(e) => setBank(e.target.value)} disabled={!!v.image} help={v.image ? "The picture is already in this bank." : undefined} />
              </div>
              <Textarea label="Question" rows={4} maxLength={20000} required help={v.kind === "blanks" ? "Show each blank in the text, for example with ____." : undefined} {...field("prompt")} />
              <Picture db={db} bank={bank} path={v.image} saved={q?.image_path ?? null} alt={v.image_alt} error={wrong("image_alt")} onChange={set} busy={uploading} setBusy={setUploading} />
              <Textarea label={needsCode ? "Code to read" : "Code snippet (optional)"} rows={needsCode ? 10 : 5} spellCheck={false} maxLength={60000} className="font-mono text-xs leading-relaxed" required={needsCode} help={needsCode ? undefined : "Shown with line numbers and colours, as in Chip Lab."} {...field("code")} />
              {v.code.trim() && <Select label="Language of the code" options={LANGUAGES} {...field("language")} />}
            </div>
          </Panel>
          <Panel title="The answer" intro="Students get none of this before you release it." testId="answer-part">
            <div className="space-y-4">
              {choices && (
                <fieldset className="space-y-2" data-testid="choices">
                  <legend className="text-sm font-medium">Answer choices</legend>
                  <p className="text-xs text-muted-foreground">{v.kind === "mcq" ? "Tick the right one." : "Tick all that are right."}</p>
                  {v.options.map((o, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        type={v.kind === "mcq" ? "radio" : "checkbox"}
                        name="right"
                        aria-label={`Choice ${i + 1} is right`}
                        className="h-4 w-4 shrink-0 accent-[rgb(var(--brand))]"
                        checked={v.right.includes(i) && (v.kind === "multi" || v.right[0] === i)}
                        onChange={(e) => set({ right: v.kind === "mcq" ? [i] : e.target.checked ? [...v.right, i] : v.right.filter((x) => x !== i) })}
                        data-testid="right"
                      />
                      <input aria-label={`Choice ${i + 1}`} value={o} maxLength={2000} aria-invalid={!!wrong("options") || undefined} onChange={(e) => set({ options: v.options.map((x, n) => (n === i ? e.target.value : x)) })} className={cn(fieldBase, "h-9 min-w-0 flex-1")} data-testid="choice" />
                      {v.options.length > 2 && (
                        <Button size="sm" variant="ghost" aria-label={`Remove choice ${i + 1}`} onClick={() => set({ options: v.options.filter((_, n) => n !== i), right: v.right.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)) })}>
                          Remove
                        </Button>
                      )}
                    </div>
                  ))}
                  {wrong("options") && <p role="alert" className="text-xs font-medium text-danger">{wrong("options")}</p>}
                  {v.options.length < 12 && (
                    <Button size="sm" variant="outline" onClick={() => set({ options: [...v.options, ""] })} data-testid="add-choice">
                      Add a choice
                    </Button>
                  )}
                  <div className="space-y-2 pt-1">
                    <Check label="Keep the choices in this order" help="Also in quizzes that mix the answers, for example with “None of these” at the end." checked={v.keep} onChange={(e) => set({ keep: e.target.checked })} />
                    {v.kind === "multi" && <Check label="Give part of the marks" help="Each right choice counts, and each wrong one takes one away. Otherwise only the complete answer counts." checked={v.partial} onChange={(e) => set({ partial: e.target.checked })} />}
                  </div>
                </fieldset>
              )}
              {v.kind === "true-false" && <Select label="Right answer" options={[{ value: "", label: "Choose…" }, { value: "true", label: "True" }, { value: "false", label: "False" }]} {...field("truth", "answer")} />}
              {v.kind === "blanks" && (
                <fieldset className="space-y-3" data-testid="blanks">
                  <legend className="text-sm font-medium">Accepted answers</legend>
                  {v.blanks.map((b, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <Textarea label={`Blank ${i + 1}`} name={`blank-${i + 1}`} rows={2} maxLength={5000} help="One accepted answer per line." value={b} onChange={(e) => set({ blanks: v.blanks.map((x, n) => (n === i ? e.target.value : x)) })} error={i === 0 ? wrong("answer") : undefined} />
                      </div>
                      {v.blanks.length > 1 && (
                        <Button size="sm" variant="ghost" className="mt-6" aria-label={`Remove blank ${i + 1}`} onClick={() => set({ blanks: v.blanks.filter((_, n) => n !== i) })}>
                          Remove
                        </Button>
                      )}
                    </div>
                  ))}
                  {v.blanks.length < 20 && (
                    <Button size="sm" variant="outline" onClick={() => set({ blanks: [...v.blanks, ""] })} data-testid="add-blank">
                      Add a blank
                    </Button>
                  )}
                  <Check label="Give part of the marks" help="Each right blank counts. Otherwise all have to be right." checked={v.partial} onChange={(e) => set({ partial: e.target.checked })} />
                </fieldset>
              )}
              {v.kind === "calculation" && (
                <div className="grid gap-4 sm:grid-cols-3">
                  <Input label="Right number" type="number" step="any" required {...field("number", "answer")} />
                  <Input label="Tolerance" type="number" step="any" min={0} help="0.1 accepts 0.1 more or less." {...field("tolerance")} />
                  <Input label="Unit" maxLength={30} placeholder="ns" {...field("unit")} />
                </div>
              )}
              {v.kind === "text" && <Textarea label="Accepted answers" rows={3} maxLength={10000} help="One per line. These get full marks by themselves; you mark every other answer." {...field("accepted")} />}
              {(v.kind === "text" || v.kind === "blanks") && <Check label="Capital letters matter" checked={v.exact} onChange={(e) => set({ exact: e.target.checked })} />}
              {v.kind === "output" && <Textarea label="What the code prints" rows={4} spellCheck={false} maxLength={20000} className="font-mono text-xs leading-relaxed" required {...field("prints", "answer")} />}
              {v.kind === "error-line" && <Input label="Line with the mistake" required placeholder="3" help="If several lines would be a right answer, separate them with commas." {...field("faulty", "answer")} />}
              {byHand(v.kind) && <Textarea label={v.kind === "text" ? "Model answer (optional)" : "Model solution (optional)"} rows={v.kind === "text" ? 3 : 10} spellCheck={v.kind === "text"} maxLength={60000} className={v.kind === "text" ? undefined : "font-mono text-xs leading-relaxed"} help="For whoever marks, and for students once right answers are released." {...field("model")} />}
              <Textarea label="Explanation (optional)" rows={3} maxLength={20000} help="Why this is the answer. Students see it if you release explanations." {...field("explanation")} />
            </div>
          </Panel>
          <Panel title="Where it belongs">
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Subject" options={SUBJECTS} {...field("subject")} />
              <Input label="Topic" maxLength={100} list="topics" placeholder="Karnaugh maps" {...field("topic")} />
              <datalist id="topics">
                {list.topics.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
              <Select label="Difficulty" options={[{ value: "", label: "Not given" }, ...DIFFICULTIES]} {...field("difficulty")} />
              <Input label="Tags" maxLength={800} placeholder="midterm, k-map" help="Separate them with commas." {...field("tags")} />
              <Input label="Marks" type="number" min={0.25} step="any" required help="A quiz starts with these, and can change them." {...field("marks", "default_marks")} />
              {!byHand(v.kind) && <Input label="Negative marks" type="number" min={0} step="any" help="Taken off for a wrong answer, only in quizzes with negative marking." {...field("negative", "negative_marks")} />}
            </div>
          </Panel>
        </div>
      </fieldset>
      <Problems list={problems.map((p) => p.text)} />
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        {edits && (
          <>
            <Button disabled={busy || uploading} onClick={() => void save(q?.status === "retired" ? "retired" : "active", false)} data-testid="save-question">
              {busy ? "Saving…" : "Save"}
            </Button>
            {!q && (
              <Button variant="outline" disabled={busy || uploading} onClick={() => void save("active", true)} data-testid="save-and-next">
                Save and write another
              </Button>
            )}
            {(!q || q.status === "draft") && (
              <Button variant="outline" disabled={busy || uploading} onClick={() => void save("draft", false)} data-testid="save-question-draft">
                Save as a draft
              </Button>
            )}
          </>
        )}
        <Button variant="outline" onClick={() => setPreview(true)} data-testid="preview">
          Preview
        </Button>
        <ButtonLink variant="ghost" href={back}>
          {edits ? "Cancel" : "Back"}
        </ButtonLink>
      </div>
      <Dialog open={preview} onClose={() => setPreview(false)} title="As a student sees it" wide testId="preview-dialog">
        <Preview db={db} q={asked} />
      </Dialog>
      <Dialog open={history} onClose={() => setHistory(false)} title="Earlier versions" wide testId="versions-dialog">
        {q && <Versions db={db} id={q.id} marks={Number(q.default_marks)} />}
      </Dialog>
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete this question?"
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteQuestion(db, q!.id);
          if (r.error !== null) return r.error;
          dirty.current = false;
          router.push(back);
          return null;
        }}
      >
        This can&apos;t be undone. A question that is in a quiz can&apos;t be deleted, only retired.
      </ConfirmDialog>
    </Container>
  );
}

function Preview({ db, q }: { db: Db; q: Parameters<typeof Asked>[0]["q"] & Parameters<typeof AnswerField>[0]["q"] }) {
  const [value, setValue] = useState<unknown>(null);
  return (
    <div className="space-y-4">
      <Asked db={db} q={q} />
      <AnswerField q={q} value={value} onChange={setValue} />
    </div>
  );
}

function Versions({ db, id, marks }: { db: Db; id: string; marks: number }) {
  const { data, error } = useLoad<VersionRow[]>(() => questionVersions(db, id), id);
  if (error) return <Alert variant="danger">{error}</Alert>;
  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted-foreground">A new version is kept each time the question, its picture, its code or its answer changes.</p>
      <ol className="space-y-4" data-testid="version-list">
        {data.map((v) => (
          <li key={v.version}>
            <p className="mb-2 font-medium">
              Version {v.version}, {moment(v.created_at)}
            </p>
            <ul>
              <Reviewed db={db} n={1} q={{ question_id: `${id}-${v.version}`, version: v.version, kind: v.kind, prompt: v.prompt, body: asBody(v.body), marks, negative: 0, image: v.image_path, image_alt: v.image_alt, response: null, answered: false, awarded: null, source: null, answer: v.key?.answer, accepted: v.key?.accepted, tolerance: v.key?.tolerance, explanation: v.key?.explanation }} plain />
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Picture({ db, bank, path, saved, alt, error, onChange, busy, setBusy }: { db: Db; bank: string; path: string | null; saved: string | null; alt: string; error?: string; onChange: (v: { image?: string | null; image_alt?: string }) => void; busy: boolean; setBusy: (b: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const drop = () => path && path !== saved && dropQuestionImage(db, path);
  return (
    <div className="space-y-2" data-testid="picture">
      <p className="text-sm font-medium">Picture (optional)</p>
      {path && <QuestionImage db={db} path={path} alt={alt} />}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? "Uploading…" : path ? "Replace" : "Add a picture"}
        </Button>
        {path && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              drop();
              onChange({ image: null, image_alt: "" });
            }}
          >
            Remove
          </Button>
        )}
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          tabIndex={-1}
          aria-label="Picture of the question"
          data-testid="picture-file"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setBusy(true);
            setProblem(null);
            const r = await uploadQuestionImage(db, bank, file);
            setBusy(false);
            if (r.error !== null) return setProblem(r.error);
            drop();
            onChange({ image: r.data });
          }}
        />
      </div>
      {problem && <p role="alert" className="text-xs font-medium text-danger">{problem}</p>}
      {path && <Input label="What the picture shows" name="image_alt" required maxLength={500} help="For students who can't see it. Don't give the answer away." value={alt} error={error} onChange={(e) => onChange({ image_alt: e.target.value })} />}
    </div>
  );
}
