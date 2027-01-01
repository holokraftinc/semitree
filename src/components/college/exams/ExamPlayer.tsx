"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import type { Db } from "@/lib/college/api";
import { openCode, openPart, submitCode, warningAt, type CodeState, type ExamAttempt, type ExamPart, type ExamQuestion } from "@/lib/college/exams";
import { clock, inText, isAnswered, kindLabel } from "@/lib/college/quizzes";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { count } from "../courses/shared";
import { AnswerField, Asked, number } from "../quizzes/shared";
import { useAttempt } from "../quizzes/useAttempt";
import { ConfirmDialog } from "../ui";
import { TaskBrief, useNotices } from "./shared";

/** Where the student was, so that coming back from Chip Lab or a reload leads to the same question. */
const AT = "semitree:exam-at:";
const place = {
  read: (attempt: string) => {
    try {
      return sessionStorage.getItem(AT + attempt);
    } catch {
      return null;
    }
  },
  keep: (attempt: string, id: string) => {
    try {
      sessionStorage.setItem(AT + attempt, id);
    } catch {
      // Starts at the first question then.
    }
  },
};

/**
 * Taking an examination: as a quiz, with sections, coding tasks that open in Chip Lab, and sections whose own time starts when they are
 * opened. Questions of such a section aren't in the browser before. Every limit shown here is checked by the database.
 */
export function ExamPlayer({ db, title, attempt: first, onDone }: { db: Db; title: string; attempt: ExamAttempt; onDone: (late: boolean) => void }) {
  const [attempt, setAttempt] = useState(first);
  const { answers, answer, flagged, mark, saved, refused, flush, left, ahead, asking, setAsking, error, handing, handIn, timeUp } = useAttempt(db, first, onDone, false);
  useNotices(db, attempt.attempt_id);
  const { paper, parts, code } = attempt;
  const [at, setAt] = useState<{ part: string; id: string | null }>(() => {
    const q = paper.find((x) => x.question_id === place.read(attempt.attempt_id)) ?? paper.find((x) => x.part === parts[0].id);
    return q ? { part: q.part!, id: q.question_id } : { part: parts[0].id, id: null };
  });
  const [opening, setOpening] = useState<ExamPart | null>(null);
  const part = parts.find((p) => p.id === at.part)!;
  const list = paper.filter((q) => q.part === part.id);
  const i = Math.max(0, list.findIndex((q) => q.question_id === at.id));
  const q = list[i] as ExamQuestion | undefined;
  useEffect(() => {
    if (q) place.keep(attempt.attempt_id, q.question_id);
  }, [q, attempt.attempt_id]);

  const ends = (p: ExamPart) => (p.minutes !== null && p.ends_at ? (Date.parse(p.ends_at) - (Date.now() + ahead.current)) / 1000 : null);
  const own = ends(part);
  const over = timeUp || (own !== null && own <= 0);
  const closed = (p: ExamPart) => p.minutes !== null && !p.opened_at;
  const has = (x: ExamQuestion) => (x.kind === "rtl" ? !!code[x.question_id]?.changed : isAnswered(answers[x.question_id]));
  const done = (p: ExamPart) => paper.filter((x) => x.part === p.id && has(x)).length;
  const all = parts.reduce((n, p) => n + p.questions, 0);
  const answered = paper.filter(has).length;
  const warn = left === null ? null : warningAt(left, (Date.parse(attempt.deadline_at!) - Date.parse(attempt.started_at)) / 1000);
  const warnPart = own === null || own <= 0 ? null : warningAt(own, part.minutes! * 60);
  const k = parts.indexOf(part);
  const to = (p: ExamPart, last = false) => {
    void flush();
    const qs = paper.filter((x) => x.part === p.id);
    setAt({ part: p.id, id: (last ? qs[qs.length - 1] : qs[0])?.question_id ?? null });
    window.scrollTo({ top: 0 });
  };
  const go = (n: number) => {
    void flush();
    if (n < 0) return to(parts[k - 1], true);
    if (n >= list.length) return to(parts[k + 1]);
    setAt({ part: part.id, id: list[n].question_id });
    document.getElementById("exam-question")?.scrollIntoView({ block: "nearest" });
  };
  const unopened = parts.filter((p) => closed(p));
  return (
    <div className="space-y-4" data-testid="exam-player" data-attempt={attempt.attempt_id}>
      <div className="sticky top-16 z-10 -mx-4 space-y-1 border-b border-border bg-background/95 px-4 py-2 text-sm backdrop-blur sm:mx-0 sm:rounded-lg sm:border" data-testid="exam-bar">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <span data-testid="answered-count">
            {answered} of {all} answered
          </span>
          <span className={cn("text-muted-foreground", saved === "offline" && "font-medium text-warning")} role="status" data-testid="save-state" data-state={saved}>
            {saved === "saved" ? "All answers saved" : saved === "saving" ? "Saving…" : "Not saved yet. We keep trying."}
          </span>
          <span className="flex items-center gap-3">
            {left !== null && (
              <span className={cn("font-mono text-base font-semibold tabular-nums", warn !== null && (warn === 1 ? "text-danger" : "text-warning"))} role="timer" aria-label="Time left" data-testid="time-left">
                {clock(left)}
              </span>
            )}
            <Button size="sm" disabled={handing} onClick={() => setAsking(true)} data-testid="submit-exam">
              {handing ? "Submitting…" : "Submit examination"}
            </Button>
          </span>
        </div>
        {own !== null && !timeUp && (
          <p className={cn("text-muted-foreground", warnPart !== null && "font-medium text-warning")} data-testid="part-time">
            {own > 0 ? (
              <>
                {part.title}: <span className="font-mono tabular-nums">{clock(own)}</span> left
              </>
            ) : (
              `The time of ${part.title} is over.`
            )}
          </p>
        )}
      </div>
      {warn !== null && (
        <Alert key={warn} variant={warn === 1 ? "danger" : "warning"} role="alert" data-testid="time-warning" data-minutes={warn}>
          {warn === 1 ? "Less than a minute left. Everything saved is submitted for you when the time is over." : `Less than ${warn} minutes left.`}
        </Alert>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      {saved === "offline" && !error && <Alert variant="warning">We can&apos;t reach Semitree just now. Your answers are kept in this browser and saved as soon as the connection is back. The time keeps running.</Alert>}
      {refused.length > 0 && <Alert variant="warning">{count(refused.length, "answer")} came after the time of the section and {refused.length === 1 ? "wasn't" : "weren't"} taken. What was saved before counts.</Alert>}
      <nav aria-label="Sections" className="flex gap-2 overflow-x-auto pb-1" data-testid="exam-sections">
        {parts.map((p) => {
          const e = ends(p);
          return (
            <button
              key={p.id}
              type="button"
              aria-current={p === part ? "true" : undefined}
              onClick={() => to(p)}
              className={cn("shrink-0 rounded-lg border px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", p === part ? "border-brand bg-brand/10" : "border-border hover:bg-muted")}
              data-testid="exam-section"
            >
              <span className="block max-w-56 truncate font-medium">{p.title}</span>
              <span className="block text-xs text-muted-foreground">{closed(p) ? `Not opened, ${p.minutes} minutes` : e !== null && e <= 0 ? "Time is over" : `${done(p)} of ${p.questions} answered`}</span>
            </button>
          );
        })}
      </nav>
      <section aria-label={part.title} className="rounded-xl border border-border bg-card p-4 text-sm shadow-card sm:p-5" data-testid="section-head">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">{part.title}</h2>
          <p className="text-muted-foreground">
            {count(part.questions, "question")}, {count(Number(part.marks), "mark")}
            {part.minutes !== null && `, ${part.minutes} minutes`}
          </p>
        </div>
        {part.instructions && <p className="mt-2 whitespace-pre-wrap break-words">{part.instructions}</p>}
        {closed(part) && (
          <div className="mt-4 space-y-3">
            <p>This section has its own time. It starts when you open the section, and can&apos;t be stopped.</p>
            <Button onClick={() => setOpening(part)} disabled={timeUp} data-testid="open-section">
              Open this section
            </Button>
          </div>
        )}
      </section>
      {q && (
        <div className="grid items-start gap-4 lg:grid-cols-[1fr_15rem]">
          <section id="exam-question" aria-label={`Question ${q.n}`} className="min-w-0 scroll-mt-40 space-y-4 rounded-xl border border-border bg-card p-4 shadow-card sm:p-5" data-testid="question" data-id={q.question_id} data-kind={q.kind}>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <p>
                Question {q.n} of {all}, {q.kind === "rtl" ? "coding task" : inText(kindLabel(q.kind))}
              </p>
              <p>
                {count(Number(q.marks), "mark")}
                {Number(q.negative) > 0 && `, −${number(q.negative)} if wrong`}
              </p>
            </div>
            {over && !timeUp && <Alert variant="neutral">The time of this section is over. What you saved before counts.</Alert>}
            {q.kind === "rtl" ? (
              <CodeTask db={db} attempt={attempt.attempt_id} q={q} state={code[q.question_id]} over={over || handing} before={flush} submitted={(s) => setAttempt((a) => ({ ...a, code: { ...a.code, [q.question_id]: s } }))} />
            ) : (
              <>
                <Asked db={db} q={q} />
                <fieldset disabled={over || handing}>
                  <legend className="sr-only">Your answer to question {q.n}</legend>
                  <AnswerField key={q.question_id} q={q} value={answers[q.question_id]} onChange={(v) => answer(q.question_id, v)} />
                </fieldset>
              </>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" aria-pressed={flagged.includes(q.question_id)} onClick={() => mark(q.question_id)} data-testid="flag">
                  {flagged.includes(q.question_id) ? "Unmark" : "Mark for review"}
                </Button>
                {has(q) && (q.kind === "mcq" || q.kind === "true-false" || q.kind === "multi") && (
                  <Button size="sm" variant="ghost" disabled={over || handing} onClick={() => answer(q.question_id, null)} data-testid="clear-answer">
                    Clear the answer
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={i === 0 && k === 0} onClick={() => go(i - 1)} data-testid="previous">
                  Previous
                </Button>
                {i === list.length - 1 && k === parts.length - 1 ? (
                  <Button size="sm" disabled={handing} onClick={() => setAsking(true)} data-testid="finish">
                    Submit examination
                  </Button>
                ) : (
                  <Button size="sm" onClick={() => go(i + 1)} data-testid="next">
                    {i === list.length - 1 ? "Save and go to the next section" : "Save and continue"}
                  </Button>
                )}
              </div>
            </div>
          </section>
          <aside className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card">
            <h2 className="text-sm font-semibold">Questions in this section</h2>
            <nav aria-label="Questions" className="flex flex-wrap gap-1.5">
              {list.map((x, n) => {
                const f = flagged.includes(x.question_id);
                return (
                  <button
                    key={x.question_id}
                    type="button"
                    aria-current={n === i ? "step" : undefined}
                    aria-label={`Question ${x.n}, ${has(x) ? "answered" : "not answered"}${f ? ", marked for review" : ""}`}
                    onClick={() => go(n)}
                    className={cn("relative h-10 min-w-10 rounded-md border px-1.5 text-sm tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", has(x) ? "border-brand bg-brand/10 font-medium" : "border-border text-muted-foreground hover:bg-muted", n === i && "ring-2 ring-brand")}
                    data-testid="question-number"
                    data-answered={has(x)}
                    data-flagged={f}
                  >
                    {x.n}
                    {f && <span aria-hidden="true" className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-warning" />}
                  </button>
                );
              })}
            </nav>
            <p className="text-xs text-muted-foreground">Coloured: answered. Dot: marked for review.</p>
          </aside>
        </div>
      )}
      <ConfirmDialog
        open={opening !== null}
        onClose={() => setOpening(null)}
        title={`Open ${opening?.title ?? "the section"}?`}
        confirm="Open and start its time"
        run={async () => {
          const r = await openPart(db, attempt.attempt_id, opening!.id);
          if (r.error !== null) return r.error;
          if (r.data.status !== "in_progress") {
            onDone(true);
            return null;
          }
          setAttempt(r.data);
          setAt({ part: opening!.id, id: r.data.paper.find((x) => x.part === opening!.id)?.question_id ?? null });
          return null;
        }}
      >
        You get {opening?.minutes} minutes for it{left !== null && opening?.minutes && left < opening.minutes * 60 ? `, but only ${clock(left)} of the examination are left` : ""}. The time starts now and keeps running when you go to another section or close the page.
      </ConfirmDialog>
      <ConfirmDialog open={asking} onClose={() => setAsking(false)} title={`Submit ${title}?`} confirm="Submit examination" run={() => handIn(false)}>
        <span data-testid="hand-in-summary">
          You answered {answered} of {all} questions.
          {flagged.length > 0 && ` ${flagged.length} ${flagged.length === 1 ? "is" : "are"} marked for review.`}
          {unopened.length > 0 && ` You haven't opened ${unopened.map((p) => p.title).join(" and ")}.`}
          {Object.keys(code).length > 0 && " The code you saved in Chip Lab goes along."} After this you can&apos;t change anything.
        </span>
      </ConfirmDialog>
    </div>
  );
}

function CodeTask({ db, attempt, q, state: s, over, before, submitted }: { db: Db; attempt: string; q: ExamQuestion; state: CodeState | undefined; over: boolean; before: () => Promise<void>; submitted: (s: CodeState) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const open = async () => {
    setBusy(true);
    setError(null);
    await before();
    const r = await openCode(db, attempt, q.question_id);
    if (r.error === null) return window.location.assign(designHref(r.data.design_id));
    setBusy(false);
    setError(r.error);
  };
  return (
    <div className="space-y-4" data-testid="code-task" data-state={s?.submitted_at ? "submitted" : s?.changed ? "saved" : s ? "opened" : "new"}>
      <h3 className="text-base font-semibold" data-testid="prompt">
        {q.prompt}
      </h3>
      <div className="space-y-3 rounded-lg border border-brand/40 bg-brand/5 p-4 text-sm">
        {s?.submitted_at ? (
          <p className="flex flex-wrap items-center gap-2">
            <Badge variant="success">Code submitted</Badge> {moment(s.submitted_at)}. It can&apos;t be changed any more.
          </p>
        ) : s ? (
          <p>{s.changed ? `Your code was last saved ${moment(s.saved_at)}. Without submitting it here, it goes along when you submit the examination or the time is over.` : "There is only the starter code so far."}</p>
        ) : (
          <p>You write the code in Chip Lab, in a project of its own for this examination. It is saved as you go, and the time and the task stay in view.</p>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
        <div className="flex flex-wrap gap-2">
          {(s || !over) && (
            <Button size="sm" disabled={busy || (over && !s)} onClick={() => void (over && s ? window.location.assign(designHref(s.design_id)) : open())} data-testid="open-code">
              {busy ? "Opening…" : s?.submitted_at || over ? "Look at the code" : s ? "Continue in Chip Lab" : "Open in Chip Lab"}
            </Button>
          )}
          {s?.changed && !s.submitted_at && !over && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(true)} data-testid="submit-code">
              Submit this code
            </Button>
          )}
        </div>
      </div>
      <TaskBrief q={q} />
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Submit this code?"
        confirm="Submit the code"
        run={async () => {
          const r = await submitCode(db, attempt, q.question_id, s!.revision);
          if (r.error === null) submitted({ ...s!, submitted_at: r.data.submitted_at });
          return r.error;
        }}
      >
        It is frozen as it was saved {s && moment(s.saved_at)}, and you can&apos;t change it any more. The other questions stay open.
      </ConfirmDialog>
    </div>
  );
}
