"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import type { Db } from "@/lib/college/api";
import { asCases, asFiles, readMaterials } from "@/lib/college/assignments";
import { eventText, reviewExam, type ReviewedExam } from "@/lib/college/exams";
import { attemptFeedback, quizResults, verdict, type AttemptFeedback } from "@/lib/college/quizzes";
import { moment } from "@/lib/college/text";
import { EvaluationPanel } from "../assignments/Grading";
import { Key, TryIt } from "../assignments/ReviewPage";
import { FileViewer, Practice } from "../assignments/shared";
import { Check } from "../courses/shared";
import { Feedback, Marks } from "../quizzes/AttemptForMarking";
import type { StaffQuizData } from "../quizzes/QuizPage";
import { number, Reviewed, Tiles, took } from "../quizzes/shared";
import { Panel, useLoad } from "../ui";
import { TaskBrief } from "./shared";

interface Loaded {
  attempt: ReviewedExam;
  feedback: AttemptFeedback[];
  item: string;
}
type Question = ReviewedExam["questions"][number];

/** One student's examination: every answer and every piece of code, what the tests say, what happened meanwhile, marks and feedback. */
export function ExamReview({ db, data, id, back, open }: { db: Db; data: StaffQuizData; id: string; back: () => void; open: (attempt: string) => void }) {
  const [only, setOnly] = useState(false);
  const { data: d, error, reload } = useLoad<Loaded>(async () => {
    const [a, f, r] = await Promise.all([reviewExam(db, id), attemptFeedback(db, id), quizResults(db, data.quiz.id, { search: "-" })]);
    const bad = a.error ?? f.error ?? r.error;
    return bad !== null ? { data: null, error: bad } : { data: { attempt: a.data!, feedback: f.data!, item: r.data!.grade_item_id }, error: null };
  }, id);
  const top = (
    <Button size="sm" variant="ghost" onClick={back} data-testid="back-to-students">
      ← All students
    </Button>
  );
  if (!d) return <div className="space-y-4">{top}{error ? <ErrorState title="The attempt couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading the attempt…" />}</div>;
  const { attempt: a, feedback, item } = d;
  const r = a.result;
  const waits = (q: Question) => verdict(q) === "waiting";
  const done = a.status === "submitted";
  const again = () => void reload();
  return (
    <div className="space-y-6" data-testid="exam-review">
      <div className="space-y-2">
        {top}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{a.student.name ?? a.student.roll_number ?? "Former student"}</h2>
            <p className="text-sm text-muted-foreground">
              {[a.student.name && a.student.roll_number, a.student.section && `Section ${a.student.section}`, a.attempts.length > 1 && `attempt ${a.number}`, `started ${moment(a.started_at)}`, a.submitted_at && `${a.time_up ? "submitted automatically" : "submitted"} ${moment(a.submitted_at)}`, r && took(r.seconds)].filter(Boolean).join(", ")}
            </p>
          </div>
          {a.attempts.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {a.attempts.map((x) => (
                <Button key={x.id} size="sm" variant={x.id === a.attempt_id ? "secondary" : "outline"} onClick={() => open(x.id)}>
                  Attempt {x.number}
                </Button>
              ))}
            </div>
          )}
        </div>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-6">
          {!done && <Alert variant="info">The student is still working on this attempt. You see the answers and the code once it is submitted.</Alert>}
          {done && r && (
            <>
              <Tiles rows={[["Score", `${number(r.score)} of ${number(r.total_marks)}`], ["Right", r.correct], ["Partly right", r.partly], ["Wrong", r.incorrect], ["Not answered", r.unanswered], ["To mark", r.waiting]]} />
              {(only || r.waiting > 0) && <Check label="Only what waits for my marks" checked={only} onChange={(e) => setOnly(e.target.checked)} data-testid="only-waiting" />}
              {only && !a.questions.some(waits) && <Alert variant="success">Everything is marked.</Alert>}
            </>
          )}
          {done &&
            a.parts.map((p) => {
              const list = a.questions.map((q, i) => ({ q, n: q.n ?? i + 1 })).filter((x) => x.q.part === p.id && (!only || waits(x.q)));
              const s = r?.parts?.find((x) => x.id === p.id);
              if (only && list.length === 0) return null;
              return (
                <section key={p.id} className="space-y-4" aria-label={p.title} data-testid="review-part">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2">
                    <h3 className="font-semibold">{p.title}</h3>
                    {s && (
                      <p className="text-sm tabular-nums" data-testid="part-score">
                        {number(s.score)} of {number(s.total)}
                        {s.waiting > 0 && `, ${s.waiting} to mark`}
                      </p>
                    )}
                  </div>
                  <ol className="space-y-4">
                    {list.map(({ q, n }) => (
                      <Reviewed key={q.question_id} db={db} q={q} n={n}>
                        {q.kind === "rtl" ? <ReviewedCode db={db} a={a} q={q} done={again} /> : <Marks key={String(q.awarded)} db={db} attempt={a.attempt_id} q={q} done={again} />}
                      </Reviewed>
                    ))}
                  </ol>
                </section>
              );
            })}
        </div>
        <div className="space-y-6">
          {done && <Feedback db={db} data={data} attempt={a} item={item} list={feedback} done={again} />}
          <History events={a.events} />
        </div>
      </div>
    </div>
  );
}

function ReviewedCode({ db, a, q, done }: { db: Db; a: ReviewedExam; q: Question; done: () => void }) {
  const c = a.code[q.question_id];
  const { data: m } = useLoad(() => readMaterials(db, q.question_id), q.question_id);
  const [tests, setTests] = useState<{ marks: number; of: number } | null>(null);
  const who = a.student.roll_number ?? a.student.name ?? "student";
  return (
    <div className="space-y-4" data-testid="reviewed-code">
      <details>
        <summary className="cursor-pointer text-sm font-medium">The task</summary>
        <div className="mt-3">
          <TaskBrief q={q} />
        </div>
      </details>
      {!c ? (
        <p className="text-sm text-muted-foreground">Nothing beyond the starter code was handed in.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Code of {moment(c.submitted_at)}
            {c.top_module && (
              <>
                , top module <span className="font-mono text-xs">{c.top_module}</span>
              </>
            )}
          </p>
          <FileViewer files={c.files} name={`${who} ${q.prompt}`} testId="submitted-files" short />
          <TryIt db={db} name={`${q.prompt}: ${who}`} files={c.files} top={c.top_module} hidden={asFiles(m?.hidden_files)} />
          {c.practice_run && (
            <div className="text-sm">
              <p className="mb-1 font-medium">Last simulation by the student</p>
              <Practice run={c.practice_run} />
              <p className="mt-1 text-xs text-muted-foreground">Reported by the student&apos;s browser. It isn&apos;t proof that the design works.</p>
            </div>
          )}
          {asCases(m?.test_cases).some((t) => t.testbench) && <EvaluationPanel db={db} assignment={q.question_id} submission={c.submission_id} version={c.version_id} onSuggest={setTests} onChange={done} />}
        </>
      )}
      {q.provisional && q.awarded !== null && <p className="text-sm">The tests gave {number(q.awarded)}. They don&apos;t cover all {number(q.marks)} marks, so the rest is yours to give.</p>}
      {q.by_hand && tests && <p className="text-sm">The tests would give {number(tests.marks)} of {number(tests.of)}. You mark this section yourself.</p>}
      <Marks key={`${q.awarded}:${q.provisional}`} db={db} attempt={a.attempt_id} q={q} suggested={verdict(q) === "waiting" && tests ? Math.min(tests.marks, q.marks) : null} done={done} />
      {m && <Key m={m} />}
    </div>
  );
}

function History({ events }: { events: ReviewedExam["events"] }) {
  const [all, setAll] = useState(false);
  const shown = all ? events : events.slice(-15);
  return (
    <Panel title="What happened" testId="attempt-events">
      <ul className="space-y-2.5 text-sm">
        {shown.map((e, i) => {
          const t = eventText(e);
          return (
            <li key={i} data-testid="event" data-kind={e.kind}>
              <span className={t.odd ? "font-medium" : undefined}>{t.text}</span> {t.noticed && <Badge>Browser</Badge>}
              <span className="block text-xs text-muted-foreground">{moment(e.at)}</span>
            </li>
          );
        })}
      </ul>
      {events.length > 15 && (
        <button type="button" className="mt-3 text-sm font-medium text-brand hover:underline" onClick={() => setAll(!all)}>
          {all ? "Show the last 15" : `Show all ${events.length}`}
        </button>
      )}
      <p className="mt-4 text-xs text-muted-foreground">“Browser”: reported by the student&apos;s own browser. Somebody who knows how can hold that back or make it up. Semitree can&apos;t see phones, other computers or people in the room.</p>
    </Panel>
  );
}
