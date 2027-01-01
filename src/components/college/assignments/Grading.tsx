"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { ErrorState } from "@/components/ui/ErrorState";
import { fieldBase, Input } from "@/components/ui/Input";
import { LoadingState } from "@/components/ui/Loading";
import { useAuth } from "@/components/auth/context";
import { wrote, type Db } from "@/lib/college/api";
import { asCases, readMaterials } from "@/lib/college/assignments";
import {
  checkSolution,
  evaluate,
  evaluationList,
  listEvaluations,
  NO_SETTINGS,
  outcomeLabel,
  readGrading,
  saveGrading,
  testStatus,
  withPrinted,
  type Evaluation,
  type EvaluationList,
  type Grading,
  type GradingSettings,
  type TestResult,
} from "@/lib/college/evaluation";
import { editAssignmentHref } from "@/lib/college/routes";
import { moment } from "@/lib/college/text";
import type { Json } from "@/lib/supabase/database.types";
import { cn } from "@/lib/utils/cn";
import { Panel, useLoad } from "../ui";
import { Check, count } from "../courses/shared";
import type { StaffData } from "./AssignmentPage";
import { useLookAgain } from "./MyEvaluations";
import { Facts } from "./shared";

// ------------------------------------------------------------------ settings
/** Everything about automatic grading of one assignment: whether it can run, trying the tests with the solution, and the rules. */
export function GradingPanel({ db, data: { assignment: a }, edits }: { db: Db; data: StaffData; edits: boolean }) {
  const { notify } = useAuth();
  const { data: g, error, reload } = useLoad(() => readGrading(db, a.id), a.id);
  const [now, setNow] = useState<Grading | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setNow(g), [g]);
  const trying = now?.check?.status === "queued" || now?.check?.status === "running";
  useLookAgain(trying, a.id, reload);
  if (!now) return error ? <ErrorState title="The settings couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading automatic grading…" />;
  const run = async (what: () => Promise<{ data: Grading | null; error: string | null }>, said?: string) => {
    setBusy(true);
    setProblem(null);
    const r = await what();
    setBusy(false);
    if (r.error !== null) return setProblem(r.error);
    setNow(r.data);
    if (said) notify(said);
  };
  const on = !!now.settings?.enabled;
  const passed = !!now.config?.passed_at;
  const ev = now.check?.same_tests ? now.check.evaluation : null;
  const printed = ev?.outcome === "graded" ? ev.results.filter((r) => r.mode === "compare" && (r.status === "failed" || r.status === "partial") && r.output.trim() && r.output.length < 20000) : [];
  const takeOver = async () => {
    setBusy(true);
    setProblem(null);
    const m = await readMaterials(db, a.id);
    const next = m.data && withPrinted(asCases(m.data.test_cases), printed);
    const saved = m.error ?? (next ? (await wrote(db.from("assignment_materials").update({ test_cases: next.cases as unknown as Json }).eq("assignment_id", a.id).select("assignment_id"))).error : null);
    setBusy(false);
    if (saved !== null) return setProblem(saved);
    await run(() => checkSolution(db, a.id));
  };
  return (
    <div className="space-y-6" data-testid="grading-view">
      <WorkerState w={now.worker} queue={now.queue} />
      {problem && <Alert variant="danger" data-testid="grading-error">{problem}</Alert>}
      {on && !passed && <Alert variant="warning">The tests have changed since your solution passed them. New work waits until you try them again; earlier results stay as they are.</Alert>}
      <Panel title="1. The tests" testId="grading-tests">
        {now.problems.length > 0 ? (
          <div className="space-y-3 text-sm">
            <ul className="list-disc space-y-1 pl-5" data-testid="grading-problems">
              {now.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
            {edits && <ButtonLink size="sm" variant="outline" href={editAssignmentHref(a.id)}>{a.exam_id ? "Edit the coding task" : "Edit the assignment"}</ButtonLink>}
          </div>
        ) : (
          now.config && (
            <p className="text-sm">
              {count(now.config.tests, "automatic test")}, for up to {Number(now.config.auto_marks)} of {Number(now.config.max_marks)} marks. Tests version {now.config.testbench_version}, marking rules version {now.config.scoring_version}.
            </p>
          )
        )}
      </Panel>
      <Panel title="2. Try them with your solution" testId="grading-check" intro="Students are marked only with tests that your own solution has passed, so a mistake in a test doesn't cost them marks.">
        <div className="space-y-4">
          {passed && <Alert variant="success" data-testid="solution-passed">Your solution passed these tests, {moment(now.config!.passed_at!)}.</Alert>}
          {trying && <p className="text-sm" role="status">{now.check!.status === "queued" ? "Waiting for the worker…" : "Running your solution…"}{now.check!.error && ` The last try failed: ${now.check!.error}`}</p>}
          {!trying && ev && !(passed && ev.outcome === "graded" && ev.marks === ev.auto_marks) && <Result e={ev} solution />}
          {edits && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant={passed ? "outline" : "primary"} disabled={busy || trying || !now.can_check || !now.has_solution} onClick={() => void run(() => checkSolution(db, a.id))} data-testid="check-solution">
                {passed ? "Try again" : "Try with my solution"}
              </Button>
              {!trying && printed.length > 0 && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void takeOver()} data-testid="take-printed">
                  Use what it printed as the expected output
                </Button>
              )}
            </div>
          )}
          {!now.has_solution && <p className="text-sm text-muted-foreground">Add your solution to the private part of the {a.exam_id ? "coding task" : "assignment"} first.</p>}
        </div>
      </Panel>
      <Rules exam={a.exam_id !== null} key={JSON.stringify(now.settings)} s={now.settings ?? NO_SETTINGS} max={Number(a.max_marks)} edits={edits} busy={busy} ready={passed && now.problems.length === 0} save={(v, said) => void run(() => saveGrading(db, a.id, v), said)} />
      {on && passed && (
        <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          Work handed in before you turned it on, or tested with older rules, isn&apos;t tested again by itself.
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            data-testid="evaluate-everybody"
            onClick={async () => {
              const r = await evaluate(db, a.id);
              setProblem(r.error);
              if (r.error === null) notify(r.data > 0 ? `${count(r.data, "submission")} added to the queue.` : "Nothing to add: nobody has handed in, or everything is in the queue already.");
              void reload();
            }}
          >
            Test everybody&apos;s latest version
          </Button>
        </p>
      )}
    </div>
  );
}

function WorkerState({ w, queue }: { w: Grading["worker"]; queue: Grading["queue"] }) {
  const waiting = queue.queued + queue.running > 0 ? ` ${queue.queued} waiting, ${queue.running} running.` : "";
  if (w.online) return <p className="text-sm text-muted-foreground" data-testid="worker-state" data-state="online">The evaluation worker is running.{waiting}</p>;
  return (
    <Alert variant="warning" data-testid="worker-state" data-state={w.known ? "offline" : "none"}>
      {w.known ? `The evaluation worker isn't answering${w.last_seen ? ` since ${moment(w.last_seen)}` : ""}. Work that is handed in waits for it, and nobody loses marks.` : "No evaluation worker is set up for this site yet, so nothing can be run automatically. Whoever runs the site has to install one."}
      {waiting}
    </Alert>
  );
}

function Rules({ exam, s, max, edits, busy, ready, save }: { /** A coding task: the examination says when students see results, and its sections who marks. */ exam: boolean; s: GradingSettings; max: number; edits: boolean; busy: boolean; ready: boolean; save: (v: Partial<GradingSettings>, said: string) => void }) {
  const [v, setV] = useState({ ...s, compile_marks: String(Number(s.compile_marks)) });
  const set = (x: Partial<typeof v>) => setV((o) => ({ ...o, ...x }));
  const values = (): Partial<GradingSettings> => ({ method: v.method, compile_marks: Number(v.compile_marks) || 0, record: v.record, show_compile: v.show_compile, show_results: v.show_results });
  const select = cn(fieldBase, "mt-1 h-10 w-full py-1");
  return (
    <Panel
      title="3. Marking rules"
      testId="grading-rules"
      action={<Badge variant={s.enabled ? "success" : "neutral"}>{s.enabled ? "Automatic grading is on" : "Automatic grading is off"}</Badge>}
    >
      <fieldset disabled={!edits || busy} className="space-y-5 text-sm">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="font-medium">
            Marks
            <select value={v.method} onChange={(e) => set({ method: e.target.value as GradingSettings["method"] })} className={select} data-testid="method">
              <option value="marks">Each test gives its own marks</option>
              <option value="weighted">The tests share all {max} marks, by weight</option>
            </select>
          </label>
          <Input label={v.method === "weighted" ? "Weight for compiling" : "Marks for compiling"} type="number" min={0} step="any" value={v.compile_marks} onChange={(e) => set({ compile_marks: e.target.value })} />
          {!exam && (
          <label className="font-medium">
            The result
            <select value={v.record} onChange={(e) => set({ record: e.target.value as GradingSettings["record"] })} className={select} data-testid="record">
              <option value="suggest">is a suggestion: I enter the marks</option>
              <option value="record">goes into the gradebook until I enter marks</option>
            </select>
          </label>
          )}
          {!exam && (
          <label className="font-medium">
            Students see score and shown tests
            <select value={v.show_results} onChange={(e) => set({ show_results: e.target.value as GradingSettings["show_results"] })} className={select} data-testid="show-results">
              <option value="released">when I release the marks</option>
              <option value="at_once">as soon as the tests have run</option>
            </select>
          </label>
          )}
        </div>
        <Check label={exam ? "With the results, students also see whether their code compiled, and the compiler's messages about their own files" : "Students see at once whether their code compiled, with the compiler's messages about their own files"} checked={v.show_compile} onChange={(e) => set({ show_compile: e.target.checked })} />
        <p className="text-muted-foreground">Code that doesn&apos;t compile gets 0. If the worker or the simulator fails, no marks are given and it is tried again. Marks you enter are never replaced.</p>
        {edits && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={s.enabled ? "primary" : "outline"} onClick={() => save(values(), "Saved.")} data-testid="save-rules">
              Save the rules
            </Button>
            {s.enabled ? (
              <Button size="sm" variant="outline" onClick={() => save({ enabled: false }, "Automatic grading is off.")} data-testid="grading-off">
                Turn off
              </Button>
            ) : (
              <Button size="sm" disabled={!ready} title={ready ? undefined : "Your solution has to pass the tests first."} onClick={() => save({ ...values(), enabled: true }, "Automatic grading is on. Work handed in from now on is tested.")} data-testid="grading-on">
                Save and turn on
              </Button>
            )}
          </div>
        )}
      </fieldset>
    </Panel>
  );
}

// ------------------------------------------------------------------ results
const Code = ({ children, label }: { children: string; label: string }) => (
  <div className="min-w-0">
    <p className="mb-1 text-xs font-medium text-muted-foreground">{label}</p>
    <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-2 font-mono text-xs" tabIndex={0} aria-label={label}>
      {children || "(nothing)"}
    </pre>
  </div>
);

function TestRow({ t }: { t: TestResult }) {
  const s = testStatus(t.status);
  return (
    <li className="py-2" data-testid="test-result" data-status={t.status}>
      <details>
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 break-words font-medium">{t.name}</span>
          <span className="flex items-center gap-2 tabular-nums">
            <Badge variant={s.tone}>{s.label}</Badge>
            {Number(t.marks)} of {Number(t.max)}
            <span className="text-xs font-medium text-brand">Details</span>
          </span>
        </summary>
        <div className="mt-2 space-y-2">
          {t.detail && <p className="whitespace-pre-wrap break-words">{t.detail}</p>}
          <p className="text-xs text-muted-foreground">
            {t.good + t.bad > 0 && `${t.good} of ${t.good + t.bad} ${t.mode === "compare" ? "lines" : "checks"} right. `}
            {(t.ms / 1000).toFixed(1)} s.
          </p>
          <div className={cn("grid gap-3", t.expected !== null && "sm:grid-cols-2")}>
            {t.expected !== null && <Code label="Expected">{t.expected}</Code>}
            <Code label="Printed">{t.output}</Code>
          </div>
        </div>
      </details>
    </li>
  );
}

function Result({ e, solution = false }: { e: Evaluation; solution?: boolean }) {
  const o = outcomeLabel(e);
  return (
    <div className="space-y-3 text-sm" data-testid="evaluation" data-outcome={e.outcome}>
      <p className="flex flex-wrap items-center gap-2">
        <Badge variant={o.tone}>{o.label}</Badge>
        <span className="text-muted-foreground">{moment(e.completed_at)}</span>
      </p>
      {e.outcome === "platform_failure" && <p>This is a failure of the evaluation service, not of {solution ? "the solution" : "the student"}: {e.failure} No marks were given.</p>}
      {e.outcome === "setup_error" && <p>{e.failure} Compare the names, directions and widths of the ports in the testbench with the specification.</p>}
      {e.compiler_output && (
        <details open={e.outcome !== "graded"}>
          <summary className="cursor-pointer font-medium">What the compiler says</summary>
          <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-3 font-mono text-xs" tabIndex={0} aria-label="Compiler output" data-testid="compiler-output">
            {e.compiler_output}
          </pre>
        </details>
      )}
      {e.results.length > 0 && (
        <ul className="divide-y divide-border">
          {e.results.map((t) => (
            <TestRow key={t.n} t={t} />
          ))}
        </ul>
      )}
    </div>
  );
}

const REASON: Record<string, string> = { hand_in: "handed in", rerun: "run again by a teacher" };
/** On the page of one student's work: the newest result for the version shown, running it again, and everything before. */
export function EvaluationPanel({ db, assignment, submission, version, onSuggest, onChange }: { db: Db; assignment: string; submission: string; version: string; onSuggest: (v: { marks: number; of: number } | null) => void; onChange: () => void }) {
  const { notify } = useAuth();
  const { data, error, loading, reload } = useLoad(() => listEvaluations(db, submission), submission);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = data?.evaluations.filter((e) => e.submission_version_id === version) ?? [];
  const e = mine[0];
  const job = data?.open.find((j) => j.version_id === version);
  useLookAgain(!!job, `${submission}:${version}`, reload);
  const marks = e && e.marks !== null ? Number(e.marks) : null;
  const of = e ? Number(e.auto_marks) : 0;
  useEffect(() => onSuggest(marks === null ? null : { marks, of }), [marks, of, onSuggest]);
  // The gradebook may have changed with a result that arrived while the page was open.
  const [seen, setSeen] = useState<string | null>(null);
  useEffect(() => {
    if (!e) return;
    if (seen !== null && seen !== e.id) onChange();
    setSeen(e.id);
  }, [e, seen, onChange]);
  return (
    <Panel
      title="Automatic tests"
      testId="evaluations"
      action={
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !!job || !data}
          data-testid="run-tests"
          onClick={async () => {
            setBusy(true);
            const r = await evaluate(db, assignment, version);
            setBusy(false);
            setProblem(r.error);
            if (r.error === null) notify("It is in the queue.");
            void reload();
          }}
        >
          {e ? "Run again" : "Run the tests"}
        </Button>
      }
    >
      <div className="space-y-4">
        {(problem ?? error) && <Alert variant="danger">{problem ?? error}</Alert>}
        {job && (
          <p className="text-sm" role="status" data-testid="open-job">
            {job.status === "queued" ? "In the queue" : "Running"}
            {job.attempts > 0 && job.error ? `. Try ${job.attempts} failed: ${job.error}` : "…"}
          </p>
        )}
        {e ? <Result e={e} /> : !job && <p className="text-sm text-muted-foreground">{loading ? "Loading…" : "The automatic tests haven't run on this version."}</p>}
        {data && data.evaluations.length > 0 && (
          <details data-testid="evaluation-history">
            <summary className="cursor-pointer text-sm font-medium">History, {count(data.evaluations.length, "evaluation")}</summary>
            <ul className="mt-2 divide-y divide-border text-sm">
              {data.evaluations.map((x) => (
                <li key={x.id} className="py-2">
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2">
                      <Badge variant={outcomeLabel(x).tone}>{outcomeLabel(x).label}</Badge>
                      Version {x.version_number}, {moment(x.completed_at)}
                      {x.reason && <span className="text-muted-foreground">{REASON[x.reason] ?? x.reason}</span>}
                    </summary>
                    <div className="mt-2 space-y-3">
                      <Facts
                        rows={[
                          ["Tests", `version ${x.testbench_version}, marking rules version ${x.scoring_version}`],
                          ["Engine version", x.compiler?.split(" ").pop()],
                          ["Run by", [x.worker, x.sandbox].filter(Boolean).join(", ")],
                          ["Took", x.duration_ms !== null && `${(x.duration_ms / 1000).toFixed(1)} s`],
                          ["Tries", x.attempts],
                          ["Evaluation job", <span key="j" className="break-all font-mono text-xs">{x.job_id}</span>],
                        ]}
                      />
                      {x.log?.some((l) => l.event === "retry" || l.event === "lost") && (
                        <ul className="list-disc pl-5 text-xs text-muted-foreground">
                          {x.log.map((l, i) => (
                            <li key={i}>
                              {moment(l.at)}: {l.event}
                              {l.detail ? `, ${l.detail}` : ""}
                            </li>
                          ))}
                        </ul>
                      )}
                      {x.id !== e?.id && <Result e={x} />}
                    </div>
                  </details>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Panel>
  );
}

// ------------------------------------------------------------------ in the list of submissions
export function useEvaluationList(db: Db, assignment: string): { on: boolean; list: EvaluationList; reload: () => Promise<void> } {
  const { data, reload } = useLoad(() => evaluationList(db, assignment), assignment);
  const list = data ?? {};
  const all = Object.values(list);
  useLookAgain(all.some((e) => e.state === "queued" || e.state === "running"), assignment, reload);
  return { on: all.some((e) => e.state !== "none"), list, reload };
}

export function EvaluationState({ e }: { e?: EvaluationList[string] }) {
  if (!e || e.state === "none") return null;
  const s = e.state === "queued" ? { label: "In the queue", tone: "neutral" as const } : e.state === "running" ? { label: "Running", tone: "info" as const } : outcomeLabel(e);
  return <span data-testid="auto-state"><Badge variant={s.tone}>{s.label}</Badge></span>;
}

export function EvaluateAll({ db, assignment, list, reload }: { db: Db; assignment: string; list: EvaluationList; reload: () => void }) {
  const { notify } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const failed = Object.values(list).filter((e) => e.state === "failed").length;
  const open = Object.values(list).filter((e) => e.state === "queued" || e.state === "running").length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm" data-testid="evaluate-all">
      <span className="text-muted-foreground">
        {open > 0 ? `Automatic tests: ${open} still to run.` : "Automatic tests have run."}
        {failed > 0 && ` ${failed} couldn't be evaluated; that isn't the students' fault.`}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const r = await evaluate(db, assignment);
          setBusy(false);
          setError(r.error);
          if (r.error === null) notify(r.data > 0 ? `${count(r.data, "submission")} added to the queue.` : "Everything is in the queue already.");
          reload();
        }}
      >
        Run the tests again for everybody
      </Button>
      {error && <Alert variant="danger" className="w-full">{error}</Alert>}
    </div>
  );
}
