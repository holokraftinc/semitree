"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import type { Answer, Db } from "@/lib/college/api";
import { releaseMarks, span } from "@/lib/college/assignments";
import { can, canSomewhere } from "@/lib/college/courses";
import { examTypeLabel, examWatch, MARKINGS, readExamContent, unusual, type Watched } from "@/lib/college/exams";
import { deleteQuiz, kindLabel, quizResults, RESULT_STATES, setQuizStatus, shownQuizStatus, type QuizResults } from "@/lib/college/quizzes";
import { assignmentHref, courseHref, editExamHref, questionHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { Facts, useServerNow } from "../assignments/shared";
import { count } from "../courses/shared";
import type { StaffQuizData } from "../quizzes/QuizPage";
import { number, releaseWords, Tiles } from "../quizzes/shared";
import { Questions, STATE } from "../quizzes/StaffQuiz";
import { ConfirmDialog, FilterSelect, Pager, Panel, SearchBox, StatusBadge, useLoad } from "../ui";
import { ExamReview } from "./ExamReview";

type View = "students" | "questions" | "details";

/** An examination for its teachers: who has started, who is done, what needs a look; marking, and releasing the results. */
export function StaffExam({ db, data, reload }: { db: Db; data: StaffQuizData; reload: () => void }) {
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
  const views: Array<[View, string]> = [...(grades ? ([["students", "Students"], ["questions", "Questions"]] as Array<[View, string]>) : []), ["details", "Examination"]];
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
  const names = (q.section_ids ?? (q.section_id ? [q.section_id] : [])).map((id) => sections.find((s) => s.id === id)?.name ?? "removed");
  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="staff-exam">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">
            <Link href={courseHref(course.id, "exams")} className="hover:text-foreground hover:underline">
              {course.code} {course.title}
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="break-words text-xl font-bold tracking-tight sm:text-2xl">{q.title}</h1>
            <StatusBadge status={shown} />
            {names.length > 0 && (
              <Badge variant="info">
                {names.length === 1 ? "Section" : "Sections"} {names.join(", ")}
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{examTypeLabel(q.exam_type)}</p>
        </div>
        {edits && (
          <div className="flex flex-wrap gap-2">
            {q.status === "draft" && (
              <Button size="sm" disabled={busy} onClick={() => void to(q.opens_at && Date.parse(q.opens_at) > Date.now() ? "scheduled" : "published", "The examination is published.")} data-testid="publish">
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
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("published", "The examination is open again.")} data-testid="reopen">
                  Open again
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("archived", "The examination is archived.")} data-testid="archive">
                  Archive
                </Button>
              </>
            )}
            {q.status === "archived" && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void to("closed", "The examination is back, closed.")}>
                Take out of the archive
              </Button>
            )}
            <ButtonLink size="sm" variant="outline" href={editExamHref(q.id)} data-testid="edit">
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
        <ExamReview key={query.attempt} db={db} data={data} id={query.attempt} back={() => go("students")} open={(id) => go("students", id)} />
      ) : (
        <>
          {views.length > 1 && (
            <nav aria-label="Examination" className="flex flex-wrap gap-1.5">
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
          {view === "students" && <Monitor db={db} data={data} open={(id) => go("students", id)} />}
          {view === "questions" && <Questions db={db} data={data} edits={edits} />}
          {view === "details" && <Details db={db} data={data} edits={edits} />}
        </>
      )}
      <ConfirmDialog open={asking === "close"} onClose={() => setAsking(null)} title={`Close ${q.title}?`} confirm="Close it" run={() => to("closed", "The examination is closed.")}>
        Nobody can start any more. Attempts that are still open are submitted now, with the answers and code saved so far.{q.release_mode === "after_close" && " The results come out straight away."}
      </ConfirmDialog>
      <ConfirmDialog
        open={asking === "delete"}
        onClose={() => setAsking(null)}
        title={`Delete ${q.title}?`}
        confirm="Delete it"
        danger
        run={async () => {
          const r = await deleteQuiz(db, q.id);
          if (r.error === null) router.push(courseHref(course.id, "exams"));
          return r.error;
        }}
      >
        This can&apos;t be undone. Questions stay in the bank, and coding tasks go with the examination. An examination that a student has started can&apos;t be deleted, only closed and archived.
      </ConfirmDialog>
    </Container>
  );
}

interface Watching {
  results: QuizResults;
  watch: Record<string, Watched>;
  now: string;
}
/** How often the list looks again while somebody is at it. */
const AGAIN = 15_000;
const CODE = { running: ["Tests running", "info"], failed: ["Tests failed to run", "danger"], done: ["Tests done", "success"], none: ["Code to read", "neutral"] } as const;

function Monitor({ db, data: { quiz: q, opened }, open }: { db: Db; data: StaffQuizData; open: (attempt: string) => void }) {
  const { notify } = useAuth();
  const [f, setF] = useState({ state: "", section: "", search: "" });
  const [page, setPage] = useState(0);
  const [asking, setAsking] = useState(false);
  const { data, error, loading, reload } = useLoad<Watching>(async (): Promise<Answer<Watching>> => {
    const [r, w] = await Promise.all([quizResults(db, q.id, f, page), examWatch(db, q.id)]);
    const bad = r.error ?? w.error;
    return bad !== null ? { data: null, error: bad } : { data: { results: r.data!, watch: w.data!.attempts, now: w.data!.now }, error: null };
  }, JSON.stringify([q.id, f, page]));
  const shown = shownQuizStatus(q, Date.now());
  const busy = shown === "open" || (data?.results.counts.in_progress ?? 0) > 0 || Object.values(data?.watch ?? {}).some((w) => w.code.running);
  const again = useRef(reload);
  again.current = reload;
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => !document.hidden && void again.current(), AGAIN);
    return () => clearInterval(t);
  }, [busy]);
  const now = useServerNow(data?.now ?? null);
  if (!data) return error ? <ErrorState title="The students couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading students…" />;
  const { results: r, watch } = data;
  const filter = (v: Partial<typeof f>) => {
    setF({ ...f, ...v });
    setPage(0);
  };
  const of = (n: number | null) => (n === null ? "–" : `${number(n)} of ${number(r.total_marks)}`);
  const out = !!r.released_at && Date.parse(r.released_at) <= Date.now();
  const odd = Object.values(watch).filter((w) => unusual(w).length > 0).length;
  const failed = Object.values(watch).reduce((n, w) => n + (w.code.failed ?? 0), 0);
  const many = opened.sections.filter((s) => !q.section_ids || q.section_ids.includes(s.id));
  return (
    <div className="space-y-6" data-testid="monitor">
      <Tiles
        rows={[
          ["Students", r.counts.all],
          ["Not started", r.counts.not_started],
          ["In progress", r.counts.in_progress],
          ["Submitted", r.counts.waiting + r.counts.marked],
          ["To mark", r.counts.waiting],
          ["Average", of(r.summary.average)],
        ]}
      />
      <p className="text-sm text-muted-foreground">
        {[busy && `Looks again every ${AGAIN / 1000} seconds.`, odd > 0 && `${count(odd, "attempt")} with something unusual.`, r.summary.passed !== null && r.summary.took_part > 0 && `${r.summary.passed} of ${r.summary.took_part} passed so far.`].filter(Boolean).join(" ")}
      </p>
      {failed > 0 && <Alert variant="warning">The automatic tests of {count(failed, "submission")} couldn&apos;t be run. That is a failure of the platform, and nobody lost marks: open the attempt and run them again, or mark the code yourself.</Alert>}
      {r.can_release && (
        <Alert variant={out ? "success" : "info"} data-testid="release">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{out ? `Results are released since ${moment(r.released_at!)}.` : r.released_at ? `Results come out by themselves ${moment(r.released_at)}.` : q.release_mode === "after_close" ? "Results come out when you close the examination." : "Results are hidden from students until you release them."}</span>
            <Button size="sm" variant={out ? "outline" : "primary"} onClick={() => setAsking(true)} data-testid="release-results">
              {out ? "Hide them again" : r.released_at ? "Release them now" : "Release results"}
            </Button>
          </div>
        </Alert>
      )}
      <Panel title="Students">
        <div className="mb-4 flex flex-wrap gap-2">
          <SearchBox label="Search by name or roll number" onSearch={(search) => filter({ search })} />
          <FilterSelect label="Status" value={f.state} onChange={(state) => filter({ state })} options={RESULT_STATES} />
          {!q.section_id && many.length > 0 && <FilterSelect label="Section" value={f.section} onChange={(section) => filter({ section })} options={many.map((x) => ({ value: x.id, label: x.name }))} />}
        </div>
        {error && <Alert variant="danger">{error}</Alert>}
        {r.rows.length === 0 ? (
          <EmptyState title={r.counts.all === 0 ? "No students yet" : "No students match"} />
        ) : (
          <div className="relative overflow-x-auto" aria-busy={loading}>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs text-muted-foreground">
                <tr>
                  {["Student", "Status", "Attempts", "Unusual", "Marks"].map((h) => (
                    <th key={h} scope="col" className="whitespace-nowrap px-2 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {r.rows.map((s) => (
                  <tr key={s.id} className="align-top" data-testid="student-row" data-state={s.state}>
                    <td className="px-2 py-2.5">
                      <span className="font-medium">{s.name ?? s.roll_number ?? "Former student"}</span>
                      <span className="block text-xs text-muted-foreground">{[s.name && s.roll_number, s.section && `Section ${s.section}`].filter(Boolean).join(", ")}</span>
                    </td>
                    <td className="px-2 py-2.5">
                      <Badge variant={STATE[s.state][1]}>{STATE[s.state][0]}</Badge>
                    </td>
                    <td className="min-w-52 px-2 py-2.5">
                      <ul className="space-y-2">
                        {s.attempts.map((a) => {
                          const w = watch[a.id];
                          const left = w ? Date.parse(w.deadline_at) - now : 0;
                          return (
                            <li key={a.id} className="space-y-1">
                              <button type="button" className="text-left text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => open(a.id)} aria-label={`Attempt ${a.number} of ${s.name ?? s.roll_number ?? "this student"}`} data-testid="open-attempt">
                                {q.max_attempts > 1 && `${a.number}: `}
                                {a.status === "submitted" ? `${a.score === null ? "–" : number(a.score)} of ${a.total === null ? "–" : number(a.total)}` : w ? `${w.answered} of ${w.questions} answered` : "in progress"}
                              </button>
                              <span className="block text-xs text-muted-foreground">
                                {a.submitted_at ? `${w?.time_up ? "time was over" : "submitted"} ${moment(a.submitted_at)}` : `${left > 0 ? `${span(left)} left` : "time is over"}${w?.saved_at ? `, saved ${moment(w.saved_at)}` : ""}`}
                              </span>
                              {w && a.status === "submitted" && (
                                <span className="flex flex-wrap gap-1">
                                  {(Object.keys(CODE) as Array<keyof typeof CODE>)
                                    .filter((k) => w.code[k])
                                    .map((k) => (
                                      <Badge key={k} variant={CODE[k][1]}>
                                        {CODE[k][0]}
                                        {w.code[k]! > 1 && ` (${w.code[k]})`}
                                      </Badge>
                                    ))}
                                </span>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </td>
                    <td className="px-2 py-2.5" data-testid="unusual">
                      <ul className="space-y-0.5 text-xs">
                        {[...new Set(s.attempts.flatMap((a) => (watch[a.id] ? unusual(watch[a.id]) : [])))].map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 tabular-nums">
                      {s.marks !== null && of(s.marks)}
                      {s.marks_source === "teacher" && <span className="block text-xs text-muted-foreground">entered by hand</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} total={r.total} onPage={setPage} />
        <p className="mt-4 text-xs text-muted-foreground">“Unusual” comes mostly from the student&apos;s own browser. It is a reason to look and to ask, not proof of anything, and an empty field isn&apos;t proof either.</p>
      </Panel>
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title={out ? "Hide the results again?" : "Release the results?"}
        confirm={out ? "Hide them" : "Release them"}
        run={async () => {
          const x = await releaseMarks(db, r.grade_item_id, !out);
          if (x.error === null) {
            notify(out ? "Students don't see the results any more." : "Students see their results now.");
            void reload();
          }
          return x.error;
        }}
      >
        {out ? (
          "Students stop seeing scores and answers of this examination. Some may have read them already."
        ) : (
          <>
            {releaseWords("manual", q.release_level, null).replace(/^.*?: /, "Students see ")}
            {r.counts.in_progress > 0 && ` ${count(r.counts.in_progress, "student")} ${r.counts.in_progress === 1 ? "is" : "are"} still working on it.`}
            {r.counts.waiting > 0 && ` ${count(r.counts.waiting, "student")} ${r.counts.waiting === 1 ? "has" : "have"} answers that wait for marks. Students see that their result isn't final.`}
          </>
        )}
      </ConfirmDialog>
    </div>
  );
}

function Details({ db, data: { quiz: q, opened }, edits }: { db: Db; data: StaffQuizData; edits: boolean }) {
  const { data, error } = useLoad(() => readExamContent(db, q.id), q.id);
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
        {error && <Alert variant="danger">{error}</Alert>}
        {!data && !error && <p className="text-sm text-muted-foreground">Loading…</p>}
        {data?.parts.length === 0 && <p className="text-sm text-muted-foreground">{edits ? "No sections yet." : "Only people who can edit this examination see its questions."}</p>}
        {data?.parts.map((p) => (
          <Panel key={p.id} title={p.title} testId="exam-part">
            <div className="space-y-3 text-sm">
              <p className="text-muted-foreground">{[MARKINGS.find((m) => m.value === p.marking)?.label, p.marks !== null && count(Number(p.marks), "mark"), p.minutes !== null && `${p.minutes} minutes of its own`].filter(Boolean).join(" · ")}</p>
              {p.instructions && <p className="whitespace-pre-wrap break-words">{p.instructions}</p>}
              <ol className="divide-y divide-border">
                {data.items
                  .filter((i) => i.part_id === p.id)
                  .map((i) => (
                    <li key={i.question_id} className="flex justify-between gap-3 py-2.5">
                      <span className="min-w-0 break-words">
                        {i.question ? (
                          <Link href={questionHref(opened.course.id, { id: i.question_id })} className="font-medium hover:underline">
                            {i.question.prompt}
                          </Link>
                        ) : (
                          "A question of a bank you can't open"
                        )}
                        {i.question && <span className="block text-muted-foreground">{kindLabel(i.question.kind)}</span>}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {count(Number(i.marks), "mark")}
                        {q.negative_marking && Number(i.negative_marks) > 0 && `, −${number(i.negative_marks)}`}
                      </span>
                    </li>
                  ))}
                {data.pools
                  .filter((i) => i.part_id === p.id)
                  .map((i, n) => (
                    <li key={`pool-${n}`} className="flex justify-between gap-3 py-2.5">
                      <span className="font-medium">{count(i.pick, "random question")}</span>
                      <span className="shrink-0 tabular-nums">{count(Number(i.marks), "mark")} each</span>
                    </li>
                  ))}
                {data.tasks
                  .filter((t) => t.part_id === p.id)
                  .map((t) => (
                    <li key={t.id} className="flex justify-between gap-3 py-2.5">
                      <span className="min-w-0 break-words">
                        <Link href={assignmentHref(t.id)} className="font-medium hover:underline">
                          {t.title}
                        </Link>
                        <span className="block text-muted-foreground">Coding task, {t.tests === "on" ? "marked by tests" : t.tests === "off" ? "its tests aren't switched on" : "you mark it"}</span>
                      </span>
                      <span className="shrink-0 tabular-nums">{count(Number(t.max_marks), "mark")}</span>
                    </li>
                  ))}
              </ol>
            </div>
          </Panel>
        ))}
      </div>
      <Panel title="Rules">
        <Facts
          rows={[
            ["Type", examTypeLabel(q.exam_type)],
            ["College", opened.institution?.name],
            ["Department", opened.department],
            ["Term", opened.term],
            ["Start", q.opens_at ? moment(q.opens_at) : "Not set"],
            ["End", q.closes_at ? moment(q.closes_at) : "Not set"],
            ["Duration", q.duration_minutes ? `${q.duration_minutes} minutes` : "Not set"],
            ["Latest start", q.late_start_minutes !== null ? `${q.late_start_minutes} minutes after the start` : "Until the end"],
            ["Attempts", q.max_attempts],
            ["To pass", q.passing_marks !== null ? number(q.passing_marks) : null],
            ["Question order", q.shuffle_questions ? "Mixed within a section" : "As written"],
            ["Answer choices", q.shuffle_options ? "Mixed" : "As written"],
            ["Negative marks", q.negative_marking ? "Yes" : "No"],
            ["Results", releaseWords(q.release_mode, q.release_level, q.release_mode === "on_date" ? q.release_at : q.closes_at, "examination")],
          ]}
        />
      </Panel>
    </div>
  );
}
