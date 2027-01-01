"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { fieldBase } from "@/components/ui/Input";
import { LoadingState } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { deleteFeedback } from "@/lib/college/assignments";
import { addAttemptFeedback, attemptFeedback, markAnswer, quizResults, reviewAttempt, verdict, type AnsweredQuestion, type AttemptFeedback, type ReviewedAttempt } from "@/lib/college/quizzes";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { Panel, useLoad } from "../ui";
import { FeedbackFields, FeedbackTag, metaRow, NEEDS_REASON, NO_META, Reason } from "../grades/shared";
import { Check, count, Textarea } from "../courses/shared";
import type { StaffQuizData } from "./QuizPage";
import { number, Reviewed, Tiles, took } from "./shared";

interface Loaded {
  attempt: ReviewedAttempt;
  feedback: AttemptFeedback[];
  item: string;
}

/** One student's attempt, to read and to mark what the database can't. */
export function AttemptForMarking({ db, data, id, back, open }: { db: Db; data: StaffQuizData; id: string; back: () => void; open: (attempt: string) => void }) {
  const [only, setOnly] = useState(false);
  const { data: d, error, reload } = useLoad<Loaded>(async () => {
    const [a, f, r] = await Promise.all([reviewAttempt(db, id), attemptFeedback(db, id), quizResults(db, data.quiz.id, { search: "-" })]);
    const bad = a.error ?? f.error ?? r.error;
    return bad !== null ? { data: null, error: bad } : { data: { attempt: a.data!, feedback: f.data!, item: r.data!.grade_item_id }, error: null };
  }, id);
  const top = (
    <Button size="sm" variant="ghost" onClick={back} data-testid="back-to-results">
      ← All students
    </Button>
  );
  if (!d) return <div className="space-y-4">{top}{error ? <ErrorState title="The attempt couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading the attempt…" />}</div>;
  const { attempt: a, feedback, item } = d;
  const r = a.result;
  const waits = (q: AnsweredQuestion) => verdict(q) === "waiting";
  const shown = a.questions.map((q, i) => ({ q, n: i + 1 })).filter((x) => !only || waits(x.q));
  return (
    <div className="space-y-6" data-testid="attempt-review">
      <div className="space-y-2">
        {top}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{a.student.name ?? a.student.roll_number ?? "Former student"}</h2>
            <p className="text-sm text-muted-foreground">
              {[a.student.name && a.student.roll_number, a.student.section && `Section ${a.student.section}`, `attempt ${a.number}`, a.submitted_at ? `handed in ${moment(a.submitted_at)}` : `started ${moment(a.started_at)}`, r && took(r.seconds), a.quiz_version !== data.quiz.version && `quiz version ${a.quiz_version}`].filter(Boolean).join(", ")}
            </p>
          </div>
          {a.attempts.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {a.attempts.map((x) => (
                <Button key={x.id} size="sm" variant={x.id === a.attempt_id ? "secondary" : "outline"} onClick={() => open(x.id)} disabled={x.status !== "submitted"}>
                  Attempt {x.number}
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {a.status !== "submitted" ? (
        <Alert variant="info">The student is still working on this attempt. You see the answers once it is handed in.</Alert>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[1fr_18rem]">
          <div className="min-w-0 space-y-4">
            {r && <Tiles rows={[["Score", `${number(r.score)} of ${number(r.total_marks)}`], ["Right", r.correct], ["Partly right", r.partly], ["Wrong", r.incorrect], ["Not answered", r.unanswered], ["To mark", r.waiting]]} />}
            {(only || (!!r && r.waiting > 0)) && <Check label="Only what waits for my marks" checked={only} onChange={(e) => setOnly(e.target.checked)} data-testid="only-waiting" />}
            {shown.length === 0 && <Alert variant="success">Everything is marked.</Alert>}
            <ol className="space-y-4">
              {shown.map(({ q, n }) => (
                <Reviewed key={q.question_id} db={db} q={q} n={n}>
                  <Marks db={db} attempt={a.attempt_id} q={q} done={() => void reload()} />
                </Reviewed>
              ))}
            </ol>
          </div>
          <Feedback db={db} data={data} attempt={a} item={item} list={feedback} done={() => void reload()} />
        </div>
      )}
    </div>
  );
}

export function Marks({ db, attempt, q, suggested = null, done }: { /** What the tests give, for a teacher to take over. */ suggested?: number | null; db: Db; attempt: string; q: AnsweredQuestion; done: () => void }) {
  const waiting = verdict(q) === "waiting";
  const [open, setOpen] = useState(false);
  const [marks, setMarks] = useState(q.awarded === null ? "" : number(q.awarded));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Marks that are final aren't replaced without a reason.
  const fixed = q.awarded !== null && !q.provisional;
  if (!waiting && !open)
    return (
      <p className="text-sm text-muted-foreground">
        {q.source === "teacher" ? "Marked by hand. " : ""}
        <button type="button" className="font-medium text-brand hover:underline" onClick={() => setOpen(true)} data-testid="change-marks">
          Change the marks
        </button>
      </p>
    );
  const save = async (n: number) => {
    if (!(n >= 0 && n <= q.marks)) return setError(`Enter marks from 0 to ${number(q.marks)}.`);
    if (fixed && n !== Number(q.awarded) && reason.trim().length < 3) return setError(NEEDS_REASON);
    setBusy(true);
    setError(null);
    const r = await markAnswer(db, attempt, q.question_id, n, reason);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    setOpen(false);
    done();
  };
  return (
    <form
      className="space-y-2 rounded-lg bg-muted/50 p-3 text-sm"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save(marks.trim() === "" ? NaN : Number(marks));
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          Marks <input type="number" min={0} max={q.marks} step="any" value={marks} onChange={(e) => setMarks(e.target.value)} className={cn(fieldBase, "h-9 w-24")} data-testid="marks-input" /> of {number(q.marks)}
        </label>
        <Button size="sm" type="submit" disabled={busy} data-testid="save-marks">
          {busy ? "Saving…" : "Save"}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(Number(q.marks))}>
          Full marks
        </Button>
        {suggested !== null && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void save(suggested)} data-testid="take-suggested">
            Take the {number(suggested)} of the tests
          </Button>
        )}
      </div>
      {fixed && <Reason value={reason} onChange={setReason} was={`${number(q.awarded!)} marks`} />}
      {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
    </form>
  );
}

export function Feedback({ db, data, attempt: a, item, list, done }: { db: Db; data: StaffQuizData; attempt: Pick<ReviewedAttempt, "attempt_id" | "enrolment_id">; item: string; list: AttemptFeedback[]; done: () => void }) {
  const { user, notify } = useAuth();
  const [text, setText] = useState("");
  const [meta, setMeta] = useState(NO_META);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const after = (r: { error: string | null }, said: string) => {
    setBusy(false);
    setError(r.error);
    if (r.error !== null) return;
    notify(said);
    done();
  };
  return (
    <Panel title="Feedback" testId="attempt-feedback" intro={list.length ? undefined : "The student reads it when the results are released."}>
      <div className="space-y-4 text-sm">
        {list.length > 0 && (
          <ul className="space-y-3" aria-label={count(list.length, "comment")}>
            {list.map((f) => (
              <li key={f.id} className="rounded-lg bg-muted/50 p-3">
                <FeedbackTag f={f} />
                <p className="whitespace-pre-line break-words">{f.body}</p>
                <p className="mt-1 flex justify-between gap-2 text-xs text-muted-foreground">
                  {moment(f.updated_at)}
                  {f.created_by === user?.id && (
                    <button type="button" className="font-medium text-brand hover:underline" onClick={async () => after(await deleteFeedback(db, f.id), "Deleted.")}>
                      Delete
                    </button>
                  )}
                </p>
              </li>
            ))}
          </ul>
        )}
        <FeedbackFields value={meta} onChange={setMeta} />
        <Textarea label="Write a comment" name="feedback" rows={4} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} />
        {error && <Alert variant="danger">{error}</Alert>}
        <Button
          size="sm"
          disabled={busy || !text.trim()}
          data-testid="save-feedback"
          onClick={async () => {
            setBusy(true);
            const r = await addAttemptFeedback(db, data.opened.course, { grade_item_id: item, enrolment_id: a.enrolment_id, attempt_id: a.attempt_id, body: text.trim(), ...metaRow(meta) });
            if (r.error === null) {
              setText("");
              setMeta(NO_META);
            }
            after(r, "Saved.");
          }}
        >
          {busy ? "Saving…" : "Save"}
        </Button>
      </div>
    </Panel>
  );
}
