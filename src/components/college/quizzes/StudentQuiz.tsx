"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import type { Db } from "@/lib/college/api";
import { attemptResult, clock, standing, startQuiz, type Attempt, type AttemptResult, type MyQuiz } from "@/lib/college/quizzes";
import type { ExamAttempt } from "@/lib/college/exams";
import { courseHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { FeedbackTag } from "../grades/shared";
import { Facts, useServerNow } from "../assignments/shared";
import { Panel, useLoad } from "../ui";
import { AboutExam, CodeResult, ExamRules, SectionScores } from "../exams/StudentExam";
import { ExamPlayer } from "../exams/ExamPlayer";
import { QuizPlayer } from "./QuizPlayer";
import { number, releaseWords, Reviewed, Tiles, took } from "./shared";

/** A quiz or an examination for its student: the rules, then the questions, then the result. The address says which (&view=take, &attempt=…). */
export function StudentQuiz({ db, quiz: q, reload }: { db: Db; quiz: MyQuiz; reload: () => Promise<void> }) {
  const [query, setQuery] = useState<{ view: string | null; attempt: string | null } | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [late, setLate] = useState(false);
  const now = useServerNow(q.now);
  useEffect(() => {
    const read = () => {
      const p = new URLSearchParams(window.location.search);
      setQuery({ view: p.get("view"), attempt: p.get("attempt") });
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const go = useCallback(
    (v: { view?: string; attempt?: string }, replace = false) => {
      window.history[replace ? "replaceState" : "pushState"](window.history.state, "", `${window.location.pathname}?${new URLSearchParams({ id: q.id, ...v })}`);
      setQuery({ view: v.view ?? null, attempt: v.attempt ?? null });
      window.scrollTo({ top: 0 });
    },
    [q.id],
  );
  const exam = q.parts !== null;
  const state = standing(q, now);
  const begin = useCallback(async () => {
    setStarting(true);
    setError(null);
    const r = await startQuiz(db, q.id);
    setStarting(false);
    if (r.error !== null) {
      setError(r.error);
      return void reload();
    }
    // The time of an older attempt was over: it is handed in now, and nothing new started.
    if (r.data.status !== "in_progress") {
      setLate(true);
      await reload();
      return go({ attempt: r.data.attempt_id }, true);
    }
    setAttempt(r.data);
    go({ view: "take" });
  }, [db, q.id, go, reload]);
  // After a reload in the middle of the quiz: carry on. Never starts a new attempt by itself.
  const resumed = useRef(false);
  useEffect(() => {
    if (query?.view !== "take" || attempt || resumed.current) return;
    resumed.current = true;
    if (state === "continue") void begin();
    else go({}, true);
  }, [query, attempt, state, begin, go]);
  // The page opens by itself when the quiz does.
  const opens = q.upcoming && q.opens_at ? Date.parse(q.opens_at) : null;
  const due = opens !== null && now >= opens;
  useEffect(() => {
    if (due) void reload();
  }, [due, reload]);

  const done = (wasLate: boolean) => {
    setLate(wasLate);
    go({ attempt: attempt!.attempt_id }, true);
    setAttempt(null);
    void reload();
  };
  const taking = query?.view === "take" && attempt;
  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="student-quiz" data-state={state}>
      <div>
        <p className="text-sm text-muted-foreground">
          {taking ? (
            `${q.course} ${q.course_title}`
          ) : (
            <Link href={courseHref(q.course_id, exam ? "exams" : "quizzes")} className="hover:text-foreground hover:underline">
              {q.course} {q.course_title}
            </Link>
          )}
        </p>
        <h1 className="break-words text-xl font-bold tracking-tight sm:text-2xl">{q.title}</h1>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {taking ? (
        exam ? (
          <ExamPlayer db={db} title={q.title} attempt={attempt as ExamAttempt} onDone={done} />
        ) : (
          <QuizPlayer db={db} title={q.title} attempt={attempt} onDone={done} />
        )
      ) : query?.attempt ? (
        <>
          {late && <Alert variant="warning">The time was over, so the {exam ? "examination was submitted with the answers and code" : "quiz was handed in with the answers"} saved until then.</Alert>}
          <Result db={db} id={query.attempt} quiz={q} back={() => go({})} />
        </>
      ) : starting && query?.view === "take" ? (
        <LoadingState label={exam ? "Opening your examination…" : "Opening your quiz…"} />
      ) : (
        <Intro q={q} state={state} now={now} starting={starting} begin={() => void begin()} open={(id) => { setLate(false); go({ attempt: id }); }} />
      )}
    </Container>
  );
}

/** quiz or examination, in the words of the page. */
const word = (q: MyQuiz) => (q.parts ? "examination" : "quiz");

function Intro({ q, state, now, starting, begin, open }: { q: MyQuiz; state: ReturnType<typeof standing>; now: number; starting: boolean; begin: () => void; open: (attempt: string) => void }) {
  const done = q.attempts.filter((a) => a.status === "submitted");
  const opens = q.opens_at ? Date.parse(q.opens_at) : null;
  const exam = q.parts !== null;
  const minutesLeft = q.closes_at ? (Date.parse(q.closes_at) - now) / 60_000 : null;
  const short = state === "start" && q.duration_minutes !== null && minutesLeft !== null && minutesLeft < q.duration_minutes;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]" data-testid="quiz-intro">
      <div className="space-y-6">
        <Panel title="Before you start">
          <div className="space-y-4 text-sm">
            {q.description && <p className="whitespace-pre-line break-words text-muted-foreground">{q.description}</p>}
            {q.instructions && <p className="whitespace-pre-wrap break-words" data-testid="instructions">{q.instructions}</p>}
            <ul className="list-disc space-y-1 pl-5">
              {q.duration_minutes !== null && <li>You have {q.duration_minutes} minutes from the moment you press Start. The clock keeps running if you close the page.</li>}
              {q.duration_minutes === null && q.closes_at && <li>There is no time limit other than the end of the {word(q)}.</li>}
              {exam && q.late_until && state !== "continue" && <li>You can start until {moment(q.late_until)}. After that the examination can&apos;t be started any more.</li>}
              <li>Your answers are saved as you go. After a reload or a lost connection you can carry on.</li>
              <li>You can go back and change answers until you hand in.{(q.duration_minutes !== null || q.closes_at) && " When the time is over, what is saved is handed in for you."}</li>
              {q.negative_marking && <li>Wrong answers can cost marks. Each question says how many. A question without an answer costs nothing.</li>}
            </ul>
            {short && <Alert variant="warning">The {word(q)} ends at {moment(q.closes_at!)}, so you have less than {q.duration_minutes} minutes if you start now.</Alert>}
            {state === "upcoming" && <Alert variant="info">Opens {moment(q.opens_at!)}{opens && opens - now < 3_600_000 ? `, in ${clock((opens - now) / 1000)}` : ""}.</Alert>}
            {state === "closed" && <Alert variant="neutral">{done.length ? `This ${word(q)} is closed.` : exam && q.open ? "It is too late to start this examination. Talk to your teacher." : `This ${word(q)} is closed, and you didn't take it.`}</Alert>}
            {state === "used" && <Alert variant="neutral">You have used {q.max_attempts === 1 ? "your attempt" : `all ${q.max_attempts} attempts`}.</Alert>}
            {(state === "start" || state === "continue") && (
              <Button size="lg" disabled={starting} onClick={begin} data-testid="start-quiz">
                {starting ? "Opening…" : state === "continue" ? "Continue" : done.length ? "Start another attempt" : `Start the ${word(q)}`}
              </Button>
            )}
          </div>
        </Panel>
        {exam && <AboutExam q={q} />}
        {q.attempts.length > 0 && (
          <Panel title="Your attempts" testId="my-attempts">
            <ul className="divide-y divide-border text-sm">
              {q.attempts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0" data-testid="attempt">
                  <span>
                    Attempt {a.number}
                    <span className="block text-xs text-muted-foreground">{a.submitted_at ? `handed in ${moment(a.submitted_at)}` : `started ${moment(a.started_at)}`}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    {a.score !== null && (
                      <span className="font-medium tabular-nums">
                        {number(a.score)} of {number(q.total_marks)}
                      </span>
                    )}
                    {a.status === "submitted" ? (
                      <Button size="sm" variant="outline" onClick={() => open(a.id)} data-testid="open-attempt" aria-label={`Open attempt ${a.number}`}>
                        {q.released ? "See the result" : "Open"}
                      </Button>
                    ) : (
                      <Badge variant="warning">In progress</Badge>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {q.marks !== null && q.attempts.length > 1 && <p className="mt-3 text-sm text-muted-foreground">Your best attempt counts.</p>}
          </Panel>
        )}
      </div>
      <Panel title="Rules">
        <Facts
          rows={[
            ...(exam ? ExamRules(q) : []),
            ["Questions", q.questions],
            ["Total marks", number(q.total_marks)],
            ["To pass", q.passing_marks !== null ? number(q.passing_marks) : null],
            ["Time limit", q.duration_minutes !== null ? `${q.duration_minutes} minutes` : "None"],
            ["Opens", q.opens_at ? moment(q.opens_at) : null],
            ["Ends", q.closes_at ? moment(q.closes_at) : null],
            ["Attempts", `${q.attempts.length} of ${q.max_attempts} used`],
            ["Negative marks", q.negative_marking ? "Yes" : "No"],
            ["Results", releaseWords(q.release_mode, q.release_level, q.release_at, word(q))],
          ]}
        />
      </Panel>
    </div>
  );
}

function Result({ db, id, quiz: q, back }: { db: Db; id: string; quiz: MyQuiz; back: () => void }) {
  const { data: r, error, reload } = useLoad<AttemptResult>(() => attemptResult(db, id), `${id}:${q.released}`);
  if (!r) return error ? <ErrorState title="This attempt couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading your result…" />;
  const more = standing(q) === "start";
  const go = (
    <Button size="sm" variant="outline" onClick={back} data-testid="back-to-quiz">
      {more ? "Back, with another attempt left" : `Back to the ${word(q)}`}
    </Button>
  );
  if (!r.released)
    return (
      <Panel title={r.status === "submitted" ? `Attempt ${r.number} is handed in` : `Attempt ${r.number} is still open`} testId="result" action={go}>
        <div className="space-y-2 text-sm" data-testid="not-released">
          {r.submitted_at && (
            <p>
              Handed in {moment(r.submitted_at)}
              {r.seconds !== null && `, after ${took(r.seconds)}`}.
            </p>
          )}
          <p className="text-muted-foreground">{r.release_at ? `Results come out ${moment(r.release_at)}.` : r.release_mode === "manual" ? "Your teacher releases the results. You get a notification then." : "Results aren't out yet."}</p>
        </div>
      </Panel>
    );
  const pass = r.passing_marks != null && r.waiting === 0 ? r.score! >= r.passing_marks : null;
  return (
    <div className="space-y-6" data-testid="result" data-level={r.level}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
          Result of attempt {r.number}
          {pass !== null && <Badge variant={pass ? "success" : "danger"}>{pass ? "Passed" : "Not passed"}</Badge>}
          {!!r.waiting && <Badge variant="info">Not final</Badge>}
        </h2>
        {go}
      </div>
      <Tiles
        rows={[
          ["Score", `${number(r.score!)} of ${number(r.total_marks!)}`],
          r.correct !== undefined && ["Right", r.correct],
          !!r.partly && ["Partly right", r.partly],
          r.incorrect !== undefined && ["Wrong", r.incorrect],
          r.unanswered !== undefined && ["Not answered", r.unanswered],
          ["Time", took(r.seconds)],
          !!r.class && ["Class average", number(r.class.average)],
        ]}
      />
      {!!r.waiting && <Alert variant="info">{r.waiting === 1 ? "1 answer still waits" : `${r.waiting} answers still wait`} for your teacher, so the score can go up.</Alert>}
      {r.answers_later && <Alert variant="info">The right answers appear here when you have no attempt left, or when the {word(q)} ends.</Alert>}
      {r.parts && <SectionScores parts={r.parts} />}
      {!!r.feedback?.length && (
        <Panel title="Feedback" testId="feedback">
          <ul className="space-y-3 text-sm">
            {r.feedback.map((f) => (
              <li key={f.id}>
                <FeedbackTag f={f} />
                <p className="whitespace-pre-line break-words">{f.body}</p>
                <p className="text-xs text-muted-foreground">{moment(f.at)}</p>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {r.questions && (
        <ol className="space-y-4">
          {r.questions.map((x, i) => (
            <Reviewed key={x.question_id} db={db} q={x} n={i + 1}>
              {x.kind === "rtl" && <CodeResult name={x.prompt} code={r.code?.[x.question_id]} />}
            </Reviewed>
          ))}
        </ol>
      )}
    </div>
  );
}
