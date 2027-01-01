"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { can, canSomewhere } from "@/lib/college/courses";
import { deleteQuiz, kindLabel, quizQuestions, quizResults, readQuestionsOf, remarkQuestion, RESULT_STATES, setQuizStatus, shownQuizStatus, subjectLabel, type QuestionStat } from "@/lib/college/quizzes";
import { releaseMarks } from "@/lib/college/assignments";
import { courseHref, editQuizHref, questionHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { Facts } from "../assignments/shared";
import { ConfirmDialog, FilterSelect, Pager, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { count, SectionBadge } from "../courses/shared";
import type { StaffQuizData } from "./QuizPage";
import { AttemptForMarking } from "./AttemptForMarking";
import { number, releaseWords, Tiles, took } from "./shared";

type View = "results" | "questions" | "details";

export function StaffQuiz({ db, data, reload }: { db: Db; data: StaffQuizData; reload: () => void }) {
  const router = useRouter();
  const { notify } = useAuth();
  const { quiz: q, opened } = data;
  const { course, rights, sections } = opened;
  const edits = can(rights, "manage_activities", q.section_id);
  const grades = (q.section_id ? can(rights, "grade", q.section_id) : canSomewhere(rights, "grade")) && q.status !== "draft";
  const [query, setQuery] = useState<{ view: string | null; attempt: string | null }>({ view: null, attempt: null });
  useEffect(() => {
    const read = () => {
      const p = new URLSearchParams(window.location.search);
      setQuery({ view: p.get("view"), attempt: p.get("attempt") });
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const go = (view: View, attempt?: string) => {
    window.history.pushState(window.history.state, "", `${window.location.pathname}?${new URLSearchParams({ id: q.id, view, ...(attempt && { attempt }) })}`);
    setQuery({ view, attempt: attempt ?? null });
    window.scrollTo({ top: 0 });
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<"delete" | "close" | null>(null);
  const views: Array<[View, string]> = [...(grades ? ([["results", "Results"], ["questions", "Questions"]] as Array<[View, string]>) : []), ["details", "Quiz"]];
  const view = views.find(([v]) => v === query.view)?.[0] ?? views[0][0];
  const shown = shownQuizStatus(q, Date.now());
  const to = async (status: string, said: string): Promise<string | null> => {
    setBusy(true);
    const r = await setQuizStatus(db, q.id, status);
    setBusy(false);
    setError(r.error);
    if (r.error !== null) return r.error;
    notify(said);
    reload();
    return null;
  };
  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="staff-quiz">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">
            <Link href={courseHref(course.id, "quizzes")} className="hover:text-foreground hover:underline">
              {course.code} {course.title}
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="break-words text-xl font-bold tracking-tight sm:text-2xl">{q.title}</h1>
            <StatusBadge status={shown} />
            {q.section_id && <SectionBadge name={sections.find((s) => s.id === q.section_id)?.name} />}
          </div>
        </div>
        {edits && (
          <div className="flex flex-wrap gap-2">
            {q.status === "draft" && (
              <Button size="sm" disabled={busy} onClick={() => void to(q.opens_at && Date.parse(q.opens_at) > Date.now() ? "scheduled" : "published", "The quiz is published.")} data-testid="publish">
                Publish
              </Button>
            )}
            {(q.status === "published" || q.status === "scheduled") && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking("close")} data-testid="close">
                Close
              </Button>
            )}
            {q.status === "closed" && (
              <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("published", "The quiz is open again.")} data-testid="reopen">
                  Open again
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("archived", "The quiz is archived.")} data-testid="archive">
                  Archive
                </Button>
              </>
            )}
            {q.status === "archived" && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("closed", "The quiz is back, closed.")}>
                Take out of the archive
              </Button>
            )}
            <ButtonLink size="sm" variant="outline" href={editQuizHref(q.id)} data-testid="edit">
              Edit
            </ButtonLink>
            <Button size="sm" variant="ghost" onClick={() => setAsking("delete")} data-testid="delete">
              Delete
            </Button>
          </div>
        )}
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {q.status === "draft" && <Alert variant="info">Only teachers see this draft.</Alert>}
      {shown === "scheduled" && <Alert variant="info">Students can read the rules now and start {moment(q.opens_at!)}.</Alert>}
      {q.status === "archived" && <Alert variant="info">Archived. Students who took it still see their attempts and released results.</Alert>}
      {query.attempt && grades ? (
        <AttemptForMarking key={query.attempt} db={db} data={data} id={query.attempt} back={() => go("results")} open={(id) => go("results", id)} />
      ) : (
        <>
          {views.length > 1 && (
            <nav aria-label="Quiz" className="flex flex-wrap gap-1.5">
              {views.map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  aria-current={v === view ? "page" : undefined}
                  onClick={() => go(v)}
                  className={cn("rounded-full border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", v === view ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}
                  data-testid={`view-${v}`}
                >
                  {label}
                </button>
              ))}
            </nav>
          )}
          {view === "results" && <Results db={db} data={data} open={(id) => go("results", id)} />}
          {view === "questions" && <Questions db={db} data={data} edits={edits} />}
          {view === "details" && <Details db={db} data={data} />}
        </>
      )}
      <ConfirmDialog open={asking === "close"} onClose={() => setAsking(null)} title={`Close ${q.title}?`} confirm="Close it" run={() => to("closed", "The quiz is closed.")}>
        Nobody can start any more. Attempts that are still open are handed in now, with the answers saved so far.{q.release_mode === "after_close" && " The results come out straight away."}
      </ConfirmDialog>
      <ConfirmDialog
        open={asking === "delete"}
        onClose={() => setAsking(null)}
        title={`Delete ${q.title}?`}
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteQuiz(db, q.id);
          if (r.error === null) router.push(courseHref(course.id, "quizzes"));
          return r.error;
        }}
      >
        This can&apos;t be undone. The questions stay in the bank. A quiz that a student has started can&apos;t be deleted, only closed and archived.
      </ConfirmDialog>
    </Container>
  );
}

export const STATE = { not_started: ["Not started", "neutral"], in_progress: ["In progress", "info"], waiting: ["To mark", "brand"], marked: ["Marked", "success"] } as const;

function Results({ db, data: { quiz: q, opened }, open }: { db: Db; data: StaffQuizData; open: (attempt: string) => void }) {
  const { notify } = useAuth();
  const [f, setF] = useState({ state: "", section: "", search: "" });
  const [page, setPage] = useState(0);
  const [asking, setAsking] = useState(false);
  const { data, error, loading, reload } = useLoad(() => quizResults(db, q.id, f, page), JSON.stringify([q.id, f, page]));
  if (!data) return error ? <ErrorState title="The results couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading results…" />;
  const filter = (v: Partial<typeof f>) => {
    setF({ ...f, ...v });
    setPage(0);
  };
  const s = data.summary;
  const of = (n: number | null) => (n === null ? "–" : `${number(n)} of ${number(data.total_marks)}`);
  const out = !!data.released_at && Date.parse(data.released_at) <= Date.now();
  return (
    <div className="space-y-6" data-testid="results">
      <Tiles
        rows={[
          ["Took part", `${s.took_part} of ${s.students}`],
          ["Attempts", s.attempts],
          ["Average", of(s.average)],
          ["Highest", of(s.highest)],
          ["Lowest", of(s.lowest)],
          s.passed !== null ? ["Passed", s.passed] : ["To mark", data.counts.waiting],
        ]}
      />
      {s.took_part > 0 && <p className="text-sm text-muted-foreground">Counted with each student&apos;s best attempt.{data.counts.waiting > 0 && ` ${count(data.counts.waiting, "student")} ${data.counts.waiting === 1 ? "has" : "have"} answers that wait for your marks, so these numbers can still go up.`}</p>}
      {data.can_release && (
        <Alert variant={out ? "success" : "info"} data-testid="release">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{out ? `Results are released since ${moment(data.released_at!)}.` : data.released_at ? `Results come out by themselves ${moment(data.released_at)}.` : q.release_mode === "after_close" ? "Results come out when you close the quiz." : "Results are hidden from students until you release them."}</span>
            <Button size="sm" variant={out ? "outline" : "primary"} onClick={() => setAsking(true)} data-testid="release-results">
              {out ? "Hide them again" : data.released_at ? "Release them now" : "Release results"}
            </Button>
          </div>
        </Alert>
      )}
      <Panel title="Students">
        <div className="mb-4 flex flex-wrap gap-2">
          <SearchBox label="Search by name or roll number" onSearch={(search) => filter({ search })} />
          <FilterSelect label="Status" value={f.state} onChange={(state) => filter({ state })} options={RESULT_STATES} />
          {!q.section_id && opened.sections.length > 0 && <FilterSelect label="Section" value={f.section} onChange={(section) => filter({ section })} options={opened.sections.map((x) => ({ value: x.id, label: x.name }))} />}
        </div>
        {error && <Alert variant="danger">{error}</Alert>}
        {data.rows.length === 0 ? (
          <EmptyState title={data.counts.all === 0 ? "No students yet" : "No students match"} />
        ) : (
          <div className="relative overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  {["Student", "Status", "Attempts", "Marks"].map((h) => (
                    <th key={h} scope="col" className="whitespace-nowrap px-2 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.rows.map((r) => (
                  <tr key={r.id} className="align-top" data-testid="result-row" data-state={r.state}>
                    <td className="px-2 py-2.5">
                      <span className="font-medium">{r.name ?? r.roll_number ?? "Former student"}</span>
                      <span className="block text-xs text-muted-foreground">{[r.name && r.roll_number, r.section && `Section ${r.section}`].filter(Boolean).join(", ")}</span>
                    </td>
                    <td className="px-2 py-2.5">
                      <Badge variant={STATE[r.state][1]}>{STATE[r.state][0]}</Badge>
                    </td>
                    <td className="px-2 py-2.5">
                      <ul className="space-y-1">
                        {r.attempts.map((a) => (
                          <li key={a.id}>
                            {a.status === "submitted" ? (
                              <button type="button" className="text-left text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => open(a.id)} aria-label={`Attempt ${a.number} of ${r.name ?? r.roll_number ?? "this student"}`} data-testid="open-attempt">
                                {a.number}: {a.score === null ? "–" : number(a.score)} of {a.total === null ? "–" : number(a.total)}
                              </button>
                            ) : (
                              <span>{a.number}: in progress</span>
                            )}
                            <span className="hidden text-xs text-muted-foreground sm:inline"> {a.submitted_at ? `${moment(a.submitted_at)}, ${took(a.seconds)}` : `since ${moment(a.started_at)}`}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 tabular-nums">
                      {r.marks !== null && of(r.marks)}
                      {r.marks_source === "teacher" && <span className="block text-xs text-muted-foreground">entered by hand</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={data.total} onPage={setPage} />
      </Panel>
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title={out ? "Hide the results again?" : "Release the results?"}
        confirm={out ? "Hide them" : "Release them"}
        run={async () => {
          const r = await releaseMarks(db, data.grade_item_id, !out);
          if (r.error === null) {
            notify(out ? "Students don't see the results any more." : "Students see their results now.");
            void reload();
          }
          return r.error;
        }}
      >
        {out ? (
          "Students stop seeing scores and answers of this quiz. Some may have read them already."
        ) : (
          <>
            {releaseWords("manual", q.release_level, null).replace(/^.*?: /, "Students see ")}
            {data.counts.in_progress > 0 && ` ${count(data.counts.in_progress, "student")} ${data.counts.in_progress === 1 ? "is" : "are"} still working on it.`}
            {data.counts.waiting > 0 && " Answers that you mark later show straight away."}
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** Also for examinations. A coding task has no answer key to mark again with. */
export function Questions({ db, data: { quiz: q, opened }, edits }: { db: Db; data: StaffQuizData; edits: boolean }) {
  const { notify } = useAuth();
  const { data, error, reload } = useLoad<QuestionStat[]>(() => quizQuestions(db, q.id), q.id);
  const [again, setAgain] = useState<QuestionStat | null>(null);
  if (!data) return error ? <ErrorState title="The questions couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Counting answers…" />;
  return (
    <Panel title="How each question went" intro="Over all handed-in attempts, the hardest first." testId="question-stats">
      {data.length === 0 ? (
        <EmptyState title="Nobody has handed in yet" />
      ) : (
        <ul className="divide-y divide-border">
          {data.map((x) => {
            const part = x.right_part === null ? null : Math.round(Number(x.right_part) * 100);
            return (
              <li key={x.question_id} className="space-y-2 py-4 text-sm first:pt-0 last:pb-0" data-testid="question-stat">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="min-w-0 flex-1 basis-60 break-words">
                    <span className="line-clamp-2 font-medium">{x.prompt}</span>
                    <span className="text-muted-foreground">{x.kind === "rtl" ? "Coding task" : kindLabel(x.kind)}</span>
                  </p>
                  {edits && x.kind !== "rtl" && (
                    <span className="flex flex-wrap gap-2">
                      <ButtonLink size="sm" variant="outline" href={questionHref(opened.course.id, { id: x.question_id })}>
                        Open
                      </ButtonLink>
                      <Button size="sm" variant="outline" onClick={() => setAgain(x)} data-testid="remark">
                        Mark again
                      </Button>
                    </span>
                  )}
                </div>
                {part !== null && (
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${part}% of the marks on average`}>
                    <div className="h-full rounded-full bg-brand" style={{ width: `${part}%` }} />
                  </div>
                )}
                <p className="text-muted-foreground">
                  {[part !== null && `${part}% of the marks on average`, `${x.correct} of ${x.given} right`, x.given > x.answered && `${x.given - x.answered} not answered`, x.waiting > 0 && `${x.waiting} to mark`].filter(Boolean).join(" · ")}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={again !== null}
        onClose={() => setAgain(null)}
        title="Mark this question again?"
        confirm="Mark again"
        run={async () => {
          const r = await remarkQuestion(db, q.id, again!.question_id);
          if (r.error !== null) return r.error;
          notify(r.data === 0 ? "Nothing to change: every attempt is marked with the current answer key." : `${count(r.data, "attempt")} marked again.`);
          void reload();
          return null;
        }}
      >
        For when the answer key was wrong: correct the question in the bank first, then every handed-in attempt gets the marks of the new key. Marks you gave by hand stay. Attempts with other words or other choices in the question stay as they are.
      </ConfirmDialog>
    </Panel>
  );
}

function Details({ db, data: { quiz: q, opened } }: { db: Db; data: StaffQuizData }) {
  const { data, error } = useLoad(() => readQuestionsOf(db, q.id), q.id);
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[2fr_1fr]">
      <div className="space-y-6">
        {(q.description || q.instructions) && (
          <Panel title="Instructions">
            <div className="space-y-3 text-sm">
              {q.description && <p className="whitespace-pre-line break-words text-muted-foreground">{q.description}</p>}
              {q.instructions && <p className="whitespace-pre-wrap break-words">{q.instructions}</p>}
            </div>
          </Panel>
        )}
        <Panel title="Questions" testId="paper">
          {error && <Alert variant="danger">{error}</Alert>}
          {!data ? (
            !error && <p className="text-sm text-muted-foreground">Loading…</p>
          ) : data.items.length + data.pools.length === 0 ? (
            <p className="text-sm text-muted-foreground">No questions yet, or only people who can edit this quiz see them.</p>
          ) : (
            <ol className="divide-y divide-border text-sm">
              {data.items.map((i) => (
                <li key={i.question_id} className="flex justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="min-w-0 break-words">
                    {i.question ? (
                      <Link href={questionHref(opened.course.id, { id: i.question_id })} className="font-medium hover:underline">
                        {i.question.prompt}
                      </Link>
                    ) : (
                      "A question of a bank you can't open"
                    )}
                    {i.question && <span className="block text-muted-foreground">{kindLabel(i.question.kind)}, {subjectLabel(i.question.subject)}</span>}
                  </span>
                  <span className="shrink-0 tabular-nums">{count(Number(i.marks), "mark")}{q.negative_marking && Number(i.negative_marks) > 0 && `, −${number(i.negative_marks)}`}</span>
                </li>
              ))}
              {data.pools.map((p, i) => (
                <li key={`pool-${i}`} className="flex justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span>
                    <span className="font-medium">{count(p.pick, "random question")}</span>
                    <span className="block text-muted-foreground">{[p.subject && subjectLabel(p.subject), p.topic, p.kind && kindLabel(p.kind), p.difficulty, p.tag && `tag ${p.tag}`].filter(Boolean).join(", ") || "From the whole bank"}</span>
                  </span>
                  <span className="shrink-0 tabular-nums">{count(Number(p.marks), "mark")} each</span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
      <Panel title="Rules">
        <Facts
          rows={[
            ["Start", q.opens_at ? moment(q.opens_at) : "When published"],
            ["End", q.closes_at ? moment(q.closes_at) : "When you close it"],
            ["Time limit", q.duration_minutes ? `${q.duration_minutes} minutes` : "None"],
            ["Attempts", q.max_attempts],
            ["To pass", q.passing_marks !== null ? number(q.passing_marks) : null],
            ["Question order", q.shuffle_questions ? "Mixed" : "As written"],
            ["Answer choices", q.shuffle_options ? "Mixed" : "As written"],
            ["Negative marks", q.negative_marking ? "Yes" : "No"],
            ["Results", releaseWords(q.release_mode, q.release_level, q.release_mode === "on_date" ? q.release_at : q.closes_at)],
            ["Version", q.version],
          ]}
        />
      </Panel>
    </div>
  );
}
