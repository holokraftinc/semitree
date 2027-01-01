"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { Input } from "@/components/ui/Input";
import { LoadingState } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import { createDesign } from "@/features/chip-lab/projects/DesignRepository";
import type { Answer, Db } from "@/lib/college/api";
import {
  addFeedback,
  asCases,
  asFiles,
  deleteFeedback,
  editFeedback,
  lateBy,
  listFeedback,
  listSubmissions,
  listVersions,
  readMaterials,
  review,
  type Feedback,
  type Materials,
  type PracticeRun,
  type SubmissionRow,
  type Version,
} from "@/lib/college/assignments";
import { moment } from "@/lib/college/text";
import { ConfirmDialog, Dialog, Panel, useLoad } from "../ui";
import { FeedbackFields, FeedbackTag, metaRow, NEEDS_REASON, NO_META, Reason } from "../grades/shared";
import { Check, count, Textarea } from "../courses/shared";
import type { StaffData } from "./AssignmentPage";
import { EvaluationPanel } from "./Grading";
import { Cases, Facts, FileViewer, Practice, StateBadge } from "./shared";

interface Loaded {
  row: SubmissionRow;
  item: string;
  released: boolean;
  /** The marks are final, so changing them needs a reason. */
  fixed: boolean;
  versions: Version[];
  feedback: Feedback[];
  materials: Materials | null;
}
async function load(db: Db, assignment: string, enrolment: string): Promise<Answer<Loaded | null>> {
  const l = await listSubmissions(db, assignment, { search: enrolment });
  if (l.error !== null) return l;
  const row = l.data.rows.find((r) => r.id === enrolment);
  if (!row?.submission_id) return { data: null, error: null };
  const [v, f, m, g] = await Promise.all([
    listVersions(db, row.submission_id), listFeedback(db, l.data.grade_item_id, enrolment), readMaterials(db, assignment),
    db.from("grade_entries").select("status").eq("grade_item_id", l.data.grade_item_id).eq("enrolment_id", enrolment).maybeSingle(),
  ]);
  const bad = v.error ?? f.error ?? m.error ?? g.error?.message ?? null;
  if (bad !== null) return { data: null, error: bad };
  return { data: { row, item: l.data.grade_item_id, released: !!l.data.released_at, fixed: g.data?.status === "final", versions: v.data!, feedback: f.data!, materials: m.data }, error: null };
}

/** One student's work: every version, the last simulation their browser reported, marks, feedback and returning it. */
export function ReviewPage({ db, data, enrolment, back }: { db: Db; data: StaffData; enrolment: string; back: () => void }) {
  const { assignment: a } = data;
  const { data: d, error, loading, reload } = useLoad(() => load(db, a.id, enrolment), `${a.id}:${enrolment}`);
  const [picked, setPicked] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<{ marks: number; of: number } | null>(null);
  const top = (
    <Button size="sm" variant="ghost" onClick={back} data-testid="back-to-submissions">
      ← All submissions
    </Button>
  );
  if (!d) return <div className="space-y-4">{top}{error ? <ErrorState title="The work couldn't be loaded" description={error} onRetry={() => void reload()} /> : loading ? <LoadingState label="Loading the work…" /> : <p className="text-sm text-muted-foreground">This student hasn&apos;t handed in anything, or isn&apos;t in a section you mark.</p>}</div>;
  const { row, versions, materials: m } = d;
  const v = versions.find((x) => x.id === picked) ?? versions[0];
  const who = row.name ?? row.roll_number ?? "Former student";
  const files = asFiles(v.files);
  const run = v.practice_run as unknown as PracticeRun | null;
  const late = lateBy(a.due_at, v.submitted_at, Number(a.late_penalty), Number(a.max_marks));
  return (
    <div className="space-y-6" data-testid="review-page">
      {top}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold">{who}</h2>
        <StateBadge state={row.state} late={row.is_late} />
        <span className="text-sm text-muted-foreground">{[row.name && row.roll_number, row.section && `Section ${row.section}`].filter(Boolean).join(", ")}</span>
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="min-w-0 space-y-6">
          <Panel
            title={`Version ${v.version_number}`}
            testId="reviewed-version"
            action={
              versions.length > 1 && (
                <select aria-label="Version" value={v.id} onChange={(e) => setPicked(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm" data-testid="pick-version">
                  {versions.map((x) => (
                    <option key={x.id} value={x.id}>
                      Version {x.version_number}, {moment(x.submitted_at)}
                    </option>
                  ))}
                </select>
              )
            }
          >
            <div className="space-y-4">
              {v.id !== versions[0].id && <Alert variant="info">There is a newer version.</Alert>}
              <Facts
                rows={[
                  ["Handed in", moment(v.submitted_at)],
                  ["Late", v.is_late && `${count(late.days, "day")}${late.off > 0 ? `. By your rule, ${late.off} marks come off.` : ""}`],
                  ["Top module", v.top_module],
                ]}
              />
              {v.answer_text && (
                <div>
                  <h3 className="mb-1 text-sm font-semibold">Written answer</h3>
                  <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 text-sm" data-testid="answer-text">
                    {v.answer_text}
                  </p>
                </div>
              )}
              {Object.keys(files).length > 0 && (
                <>
                  <FileViewer key={v.id} files={files} name={`${row.roll_number ?? who} ${a.title} v${v.version_number}`} testId="submitted-files" />
                  <TryIt db={db} name={`${a.title}: ${row.roll_number ?? who}, version ${v.version_number}`} files={files} top={v.top_module} hidden={asFiles(m?.hidden_files)} />
                </>
              )}
              {Object.keys(files).length > 0 && (
                <div>
                  <h3 className="mb-1 text-sm font-semibold">Last simulation by the student</h3>
                  {run ? <Practice run={run} /> : <p className="text-sm text-muted-foreground">None was recorded.</p>}
                  <p className="mt-1 text-xs text-muted-foreground">Reported by the student&apos;s browser. It isn&apos;t proof that the design works: run it yourself before you mark it.</p>
                </div>
              )}
            </div>
          </Panel>
          {Object.keys(files).length > 0 && asCases(m?.test_cases).some((t) => t.testbench) && <EvaluationPanel db={db} assignment={a.id} submission={row.submission_id!} version={v.id} onSuggest={setSuggested} onChange={() => void reload()} />}
          {m && <Key m={m} />}
        </div>
        <Marking key={`${row.submission_id}:${row.state}:${row.marks}`} db={db} data={data} loaded={d} version={v} suggested={suggested} reload={() => void reload()} />
      </div>
    </div>
  );
}

/** The teacher's own copy in Chip Lab, to compile and simulate. The student's version isn't touched. */
export function TryIt({ db, name, files, top, hidden }: { db: Db; name: string; files: Record<string, string>; top: string | null; hidden: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  const has = Object.keys(hidden).length > 0;
  const [tests, setTests] = useState(has);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clash = Object.keys(hidden).filter((f) => f in files);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="try-in-chip-lab">
        Try it in Chip Lab
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Try this version in Chip Lab" testId="try-dialog">
        <div className="space-y-4 text-sm">
          <p className="text-muted-foreground">This saves a copy with your own designs, where you can compile and simulate it. Delete it there when you are done.</p>
          {has && <Check label="Add the private testbenches" help={clash.length ? `They replace the student's ${clash.join(", ")} in the copy.` : "The copy is only yours, so students don't see them."} checked={tests} onChange={(e) => setTests(e.target.checked)} />}
          {error && <Alert variant="danger">{error}</Alert>}
          <Button
            disabled={busy}
            data-testid="make-copy"
            onClick={async () => {
              setBusy(true);
              setError(null);
              const all = { ...files, ...(tests ? hidden : {}) };
              const r = await createDesign(db, { name: name.slice(0, 120), language: Object.keys(all).some((f) => /\.svh?$/i.test(f)) ? "systemverilog" : "verilog", files: all, top: top && top.length <= 64 ? top : undefined });
              setBusy(false);
              if (r.error || !r.data) return setError(r.error?.message.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "The copy couldn't be saved. Try again.");
              window.location.assign(designHref(r.data.id));
            }}
          >
            {busy ? "Copying…" : "Copy and open"}
          </Button>
        </div>
      </Dialog>
    </>
  );
}

export function Key({ m }: { m: Materials }) {
  const cases = asCases(m.test_cases);
  const solution = asFiles(m.solution_files);
  if (!m.answer_key && !m.marking_notes && !cases.length && !Object.keys(solution).length) return null;
  return (
    <Panel title="Only for teachers" testId="review-key">
      <div className="space-y-4">
        {m.answer_key && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Answer key</h3>
            <p className="whitespace-pre-wrap break-words font-mono text-sm">{m.answer_key}</p>
          </div>
        )}
        {m.marking_notes && (
          <div>
            <h3 className="mb-1 text-sm font-semibold">Notes for marking</h3>
            <p className="whitespace-pre-wrap break-words text-sm">{m.marking_notes}</p>
          </div>
        )}
        {cases.length > 0 && <Cases cases={cases} />}
        {Object.keys(solution).length > 0 && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">Solution</summary>
            <div className="mt-2">
              <FileViewer files={solution} name="solution" short />
            </div>
          </details>
        )}
      </div>
    </Panel>
  );
}

function Marking({ db, data, loaded, version, suggested, reload }: { db: Db; data: StaffData; loaded: Loaded; version: Version; suggested: { marks: number; of: number } | null; reload: () => void }) {
  const { user, notify } = useAuth();
  const { assignment: a, opened } = data;
  const { row, item, released, fixed, feedback, versions } = loaded;
  const max = Number(a.max_marks);
  const [marks, setMarks] = useState(row.marks === null ? "" : String(Number(row.marks)));
  const [text, setText] = useState("");
  const [meta, setMeta] = useState(NO_META);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [returning, setReturning] = useState(false);
  const [editing, setEditing] = useState<Feedback | null>(null);
  const [deleting, setDeleting] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const over = Date.now() > Date.parse(a.late_until ?? a.due_at ?? "9999-01-01") || a.status === "closed";
  // Final marks aren't replaced without a reason.
  const replaces = fixed && row.marks !== null && marks.trim() !== "" && Number(marks) !== Number(row.marks);
  const save = async () => {
    const n = marks.trim() === "" ? undefined : Number(marks);
    if (n !== undefined && !(n >= 0 && n <= max)) return setError(`Enter marks from 0 to ${max}.`);
    if (replaces && reason.trim().length < 3) return setError(NEEDS_REASON);
    setBusy(true);
    setError(null);
    // The feedback first: the marks close the review.
    if (text.trim()) {
      const f = await (editing ? editFeedback(db, editing.id, text.trim()) : addFeedback(db, opened.course, { grade_item_id: item, enrolment_id: row.id, submission_version_id: version.id, body: text.trim(), ...metaRow(meta) }));
      if (f.error !== null) {
        setBusy(false);
        return setError(f.error);
      }
      setText("");
      setMeta(NO_META);
      setEditing(null);
    }
    const r = await review(db, row.submission_id!, "reviewed", { marks: n, reason });
    setBusy(false);
    if (r.error !== null) {
      reload();
      return setError(r.error);
    }
    notify(released ? "Saved. The student sees it now." : "Saved. The student sees it when you release the marks.");
    reload();
  };
  return (
    <div className="space-y-6">
      <Panel title="Marks and feedback" testId="marking">
        <div className="space-y-4">
          {row.state === "returned" && (
            <Alert variant="warning">
              <p className="font-medium">Returned for changes</p>
              <p className="mt-1 whitespace-pre-line break-words">{row.return_note}</p>
            </Alert>
          )}
          {feedback.length > 0 && (
            <ul className="space-y-3">
              {feedback.map((f) => (
                <li key={f.id} className="rounded-lg bg-muted/50 p-3 text-sm" data-testid="feedback">
                  <FeedbackTag f={f} />
                  <p className="whitespace-pre-line break-words">{f.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {moment(f.updated_at)}
                    {versions.find((x) => x.id === f.submission_version_id) && `, version ${versions.find((x) => x.id === f.submission_version_id)!.version_number}`}
                  </p>
                  {f.created_by === user?.id && (
                    <p className="mt-1 flex gap-3 text-xs">
                      <button
                        type="button"
                        className="font-medium text-brand hover:underline"
                        onClick={() => {
                          setEditing(f);
                          setText(f.body);
                        }}
                      >
                        Edit
                      </button>
                      <button type="button" className="font-medium text-brand hover:underline" onClick={() => setDeleting(f)}>
                        Delete
                      </button>
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          <Input label={`Marks, of ${max}`} name="marks" type="number" min={0} max={max} step="any" value={marks} onChange={(e) => setMarks(e.target.value)} />
          {suggested && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3 text-sm" data-testid="suggested-marks">
              <span>
                Automatic tests: {suggested.marks} of {suggested.of}.{suggested.of < max && ` The other ${Number((max - suggested.of).toFixed(2))} are yours to give.`}
              </span>
              {marks !== String(suggested.marks) && (
                <Button size="sm" variant="outline" onClick={() => setMarks(String(suggested.marks))}>
                  Fill in {suggested.marks}
                </Button>
              )}
            </div>
          )}
          {replaces && <Reason value={reason} onChange={setReason} was={`${Number(row.marks)} marks`} />}
          {!editing && <FeedbackFields value={meta} onChange={setMeta} files={Object.keys(asFiles(version.files))} />}
          <Textarea label={editing ? "Edit the feedback" : "Feedback"} name="feedback" rows={5} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} help={editing ? undefined : `About version ${version.version_number}.`} />
          {error && <Alert variant="danger">{error}</Alert>}
          <Button className="w-full" disabled={busy} onClick={() => void save()} data-testid="save-review">
            {busy ? "Saving…" : "Save as reviewed"}
          </Button>
          <p className="text-xs text-muted-foreground">{released ? "Marks of this assignment are released, so the student sees changes straight away." : "The student sees marks and feedback when you release them for the whole assignment."}</p>
        </div>
      </Panel>
      {row.state !== "returned" && (
        <Panel title="Ask for another version" testId="return">
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">The student reads your note straight away and gets one more attempt if they have none left.</p>
            {over && <Alert variant="warning">Nothing can be handed in any more. Move the dates or open the assignment again, or the student can&apos;t answer.</Alert>}
            <Button size="sm" variant="outline" onClick={() => setReturning(true)} data-testid="return-work">
              Return for changes
            </Button>
          </div>
        </Panel>
      )}
      <ConfirmDialog
        open={returning}
        onClose={() => setReturning(false)}
        title="Return for changes"
        confirm="Return it"
        run={async () => {
          if (!note.trim()) return "Say what the student should change.";
          const r = await review(db, row.submission_id!, "returned", { note: note.trim() });
          if (r.error === null) reload();
          return r.error;
        }}
      >
        <Textarea label="What should change?" name="note" rows={4} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} />
      </ConfirmDialog>
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete this feedback?"
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteFeedback(db, deleting!.id);
          if (r.error === null) reload();
          return r.error;
        }}
      >
        This can&apos;t be undone.
      </ConfirmDialog>
    </div>
  );
}
