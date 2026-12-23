"use client";

import { useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { ConfirmDialog } from "../projects/DesignDialogs";
import { Dialog } from "../projects/Dialog";
import { designHref } from "../projects/DesignList";
import type { Freshness } from "../results/freshness";
import { readRunLog } from "../workspace/run-history";
import { createReport, deleteReport, keepRun, readReport, JUDGEMENT_LABEL, type Judgement, type ProjectData, type ProjectRun, type ReportRow } from "./project-data";
import { fileBase, saveBytes, tableBytes, tableLines, verificationReport, simulationReport, compilationReport, coverageReport, type ExportFormat, type ReportTable } from "./exports";
import { designVersionFor } from "./traceability";
import { Card, Field, inputClass, when } from "./ui";

type Client = SupabaseClient<Database>;
type Msg = { ok: boolean; text: string } | null;

const pct = (c: number, t: number) => (t > 0 ? `${((100 * c) / t).toFixed(1)}%` : "n/a");

function resultBadge(r: ProjectRun) {
  if (r.kind === "compile") return <Badge variant={r.status === "success" ? "success" : "danger"}>{r.status}</Badge>;
  const v = r.verdict ?? r.status;
  return <Badge variant={r.verdict === "PASS" ? "success" : r.verdict === "FAIL" || r.status !== "completed" ? "danger" : "warning"}>{r.status === "completed" ? v : `${r.status}${r.verdict ? ` · ${r.verdict}` : ""}`}</Badge>;
}

export function sourceLabel(r: ProjectRun, versions: ProjectData["versions"]) {
  const v = designVersionFor(versions, r.design_revision);
  return `revision ${r.design_revision}${v ? ` (v${v})` : ""}${r.git_commit ? ` · ${r.git_commit.slice(0, 7)}${r.git_dirty ? " + uncommitted changes" : ""}` : ""}`;
}

export function FormatButtons({ table, base, testId }: { table: () => ReportTable; base: string; testId: string }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {(["pdf", "csv", "json", "txt"] as ExportFormat[]).map((f) => (
        <Button
          key={f}
          size="sm"
          variant="ghost"
          data-testid={`${testId}-${f}`}
          onClick={() => {
            const b = tableBytes(table(), f);
            saveBytes(b.bytes, `${base}.${b.ext}`, b.mime);
          }}
        >
          {f.toUpperCase()}
        </Button>
      ))}
    </span>
  );
}

function ReportView({ rep }: { rep: ReportRow }) {
  const lines = tableLines(verificationReport(rep));
  return (
    <div className="space-y-1 text-sm" data-testid="report-view">
      {lines.map((l, i) =>
        l.style === "title" ? null : l.style === "heading" ? (
          <p key={i} className="pt-2 font-semibold">
            {l.text}
          </p>
        ) : l.style === "mono" ? (
          <p key={i} className="font-mono text-xs">
            {l.text}
          </p>
        ) : (
          <p key={i} className={l.style === "small" ? "text-xs text-muted-foreground" : ""}>
            {l.text || "\u00a0"}
          </p>
        ),
      )}
    </div>
  );
}

export function ResultsSection({ db, data, freshness, readOnly, reload }: { db: Client; data: ProjectData; freshness: ReadonlyMap<string, Freshness>; readOnly: boolean; reload: () => Promise<void> }) {
  const [kind, setKind] = useState<"all" | "compile" | "simulate">("all");
  const [tb, setTb] = useState("");
  const [rev, setRev] = useState("");
  const [commit, setCommit] = useState("");
  const [keptOnly, setKeptOnly] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [msg, setMsg] = useState<Msg>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [viewing, setViewing] = useState<ReportRow | null>(null);
  const [deletingReport, setDeletingReport] = useState<string | null>(null);

  const testbenches = useMemo(() => [...new Set(data.runs.map((r) => r.testbench).filter((x): x is string => !!x))].sort(), [data.runs]);
  const revisions = useMemo(() => [...new Set(data.runs.map((r) => r.design_revision))].sort((a, b) => b - a), [data.runs]);
  const commits = useMemo(() => [...new Set(data.runs.map((r) => r.git_commit).filter((x): x is string => !!x))], [data.runs]);
  const shown = data.runs.filter(
    (r) => (kind === "all" || r.kind === kind) && (!tb || r.testbench === tb) && (!rev || String(r.design_revision) === rev) && (!commit || r.git_commit === commit) && (!keptOnly || r.kept),
  );
  const pick = (id: string, on: boolean) => setPicked((p) => (on ? [...p.filter((x) => x !== id), id] : p.filter((x) => x !== id)));
  const compareRuns = picked.length === 2 ? picked.map((id) => data.runs.find((r) => r.id === id)!).filter(Boolean) : [];
  const base = fileBase(data.design.name);

  return (
    <div className="space-y-4">
      {msg && (
        <Alert variant={msg.ok ? "success" : "danger"} data-testid="results-message">
          {msg.text}
        </Alert>
      )}
      <Card
        title="Run history"
        testId="results-runs"
        actions={
          !readOnly && (
            <Button size="sm" disabled={picked.length === 0} onClick={() => setReportOpen(true)} data-testid="results-make-report">
              Make a verification report ({picked.length})
            </Button>
          )
        }
      >
        <div className="mb-3 grid gap-2 sm:grid-cols-5">
          <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Kind" data-testid="results-filter-kind">
            <option value="all">All runs</option>
            <option value="compile">Compilations</option>
            <option value="simulate">Simulations</option>
          </select>
          <select className={inputClass} value={tb} onChange={(e) => setTb(e.target.value)} aria-label="Testbench" data-testid="results-filter-testbench">
            <option value="">Any testbench</option>
            {testbenches.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <select className={inputClass} value={rev} onChange={(e) => setRev(e.target.value)} aria-label="Design revision" data-testid="results-filter-revision">
            <option value="">Any revision</option>
            {revisions.map((r) => (
              <option key={r} value={String(r)}>
                Revision {r}
                {designVersionFor(data.versions, r) ? ` (v${designVersionFor(data.versions, r)})` : ""}
              </option>
            ))}
          </select>
          <select className={inputClass} value={commit} onChange={(e) => setCommit(e.target.value)} aria-label="Git commit" data-testid="results-filter-commit">
            <option value="">Any Git commit</option>
            {commits.map((c) => (
              <option key={c} value={c}>
                {c.slice(0, 12)}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={keptOnly} onChange={(e) => setKeptOnly(e.target.checked)} data-testid="results-filter-kept" /> Kept as evidence
          </label>
        </div>
        <p className="mb-2 text-xs text-muted-foreground">Tick runs to compare two of them or to cite them in a verification report. The newest 100 runs are kept; runs kept as evidence are never removed by that clean-up (up to 20).</p>
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="results-empty">
            No runs match. Compile or simulate in the editor and the results appear here.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((r) => {
              const a = data.assertions[r.id];
              const cov = data.coverage.filter((c) => c.run_id === r.id);
              return (
                <li key={r.id} className="flex flex-wrap items-start gap-3 py-2.5 text-sm" data-testid="result-row" data-run-id={r.id}>
                  <input type="checkbox" className="mt-1" aria-label="Select run" checked={picked.includes(r.id)} onChange={(e) => pick(r.id, e.target.checked)} data-testid="result-pick" />
                  <div className="min-w-0 flex-1">
                    <p>
                      <span className="font-medium">{r.kind === "compile" ? "Compile" : "Simulate"}</span> {r.testbench && <span className="font-mono text-xs">{r.testbench}</span>} {resultBadge(r)} {r.kept && <Badge variant="info">kept as evidence</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground" data-testid="result-source">
                      {when(r.created_at)} · {sourceLabel(r, data.versions)}
                      {r.files_sha256 ? ` · files ${r.files_sha256.slice(0, 10)}` : ""}
                    </p>
                    {freshness.get(r.id) && freshness.get(r.id)!.state !== "current" && (
                      <p className="text-xs text-warning" data-testid="result-older" data-changes={freshness.get(r.id)!.changes.map((c) => c.kind).join(" ")}>
                        {freshness.get(r.id)!.changes.map((c) => c.text).join(" ")}
                      </p>
                    )}
                    {a && a.sites > 0 && (
                      <p className="text-xs" data-testid="result-assertions">
                        Assertions: {a.passed} passed, {a.failed} failed, {a.not_executed} not reached{a.other ? `, ${a.other} other` : ""}
                      </p>
                    )}
                    {cov.length > 0 && (
                      <p className="text-xs" data-testid="result-coverage">
                        Coverage: {cov.map((c) => `${c.metric} ${c.covered}/${c.total} (${pct(c.covered, c.total)})`).join(" · ")}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {r.wave_path && (
                      <ButtonLink href={`${designHref(data.design.id)}&run=${r.id}`} size="sm" variant="ghost" data-testid="result-open-wave">
                        Open waveform
                      </ButtonLink>
                    )}
                    {r.log_path && (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-testid="result-download-log"
                        onClick={async () => {
                          const t = await readRunLog(db, r.log_path!);
                          if (t === null) return setMsg({ ok: false, text: "The log couldn't be downloaded." });
                          saveBytes(t, `${base}-${r.kind}-${r.created_at.slice(0, 10)}.log`, "text/plain");
                        }}
                      >
                        Log
                      </Button>
                    )}
                    <FormatButtons
                      testId="result-report"
                      base={`${base}-run-${r.id.slice(0, 8)}`}
                      table={() => {
                        const t = r.kind === "compile" ? compilationReport(data.design, [r], data.versions) : simulationReport(data.design, [r], data.assertions, data.versions);
                        if (r.kind === "simulate") {
                          const c = coverageReport(data.design, [r], data.coverage);
                          return { ...t, notes: [...t.notes, ...c.rows.map((x) => `Coverage ${x[2]}/${x[3]}: ${x[4]} of ${x[5]} (${x[6]}), ${x[7]}`)] };
                        }
                        return t;
                      }}
                    />
                    {!readOnly && (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-testid="result-keep"
                        onClick={async () => {
                          const er = await keepRun(db, r.id, !r.kept);
                          setMsg(er ? { ok: false, text: er } : { ok: true, text: r.kept ? "No longer kept as evidence." : "Kept as evidence." });
                          await reload();
                        }}
                      >
                        {r.kept ? "Stop keeping" : "Keep"}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {compareRuns.length === 2 && <CompareRuns runs={compareRuns as [ProjectRun, ProjectRun]} data={data} />}
      {picked.length > 2 && <p className="text-xs text-muted-foreground">Tick exactly two runs to compare them.</p>}

      <Card title="Verification reports" testId="results-reports">
        <p className="mb-2 text-xs text-muted-foreground">
          A report freezes the evidence (specification versions, source revision, runs, assertion and coverage numbers) together with your judgement. It stays even if the project is deleted. It never states that a specification is verified on its own.
        </p>
        {data.reports.length === 0 ? (
          <p className="text-sm text-muted-foreground">No reports yet. Tick runs above and choose Make a verification report.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {data.reports.map((rep) => (
              <li key={rep.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="report-row" data-report-id={rep.id}>
                <span>
                  <span className="font-medium">{rep.title}</span> <span className="text-muted-foreground">· {when(rep.created_at)}</span>
                </span>
                <span className="flex flex-wrap gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    data-testid="report-open"
                    onClick={async () => {
                      const { data: full } = await readReport(db, rep.id);
                      if (full) setViewing(full);
                      else setMsg({ ok: false, text: "The report couldn't be loaded." });
                    }}
                  >
                    Open
                  </Button>
                  <ReportDownloads db={db} id={rep.id} base={`${base}-verification-${rep.created_at.slice(0, 10)}`} onError={(t) => setMsg({ ok: false, text: t })} />
                  {!readOnly && (
                    <Button size="sm" variant="ghost" onClick={() => setDeletingReport(rep.id)} data-testid="report-delete">
                      Delete
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <MakeReportDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        data={data}
        runIds={picked}
        onCreate={async (title, specIds, review) => {
          const r = await createReport(db, data.design.id, title, picked, specIds, review);
          if (r.error) return r.error;
          setReportOpen(false);
          setPicked([]);
          setMsg({ ok: true, text: `Made the verification report "${title}". Its runs are now kept as evidence.` });
          await reload();
          return null;
        }}
      />
      <Dialog open={!!viewing} onClose={() => setViewing(null)} title={viewing ? `Verification report: ${viewing.title}` : ""} wide testId="report-dialog">
        {viewing && <ReportView rep={viewing} />}
      </Dialog>
      <ConfirmDialog
        open={!!deletingReport}
        title="Delete this verification report?"
        body={<>The report is a record of evidence. Deleting it can&apos;t be undone. The runs it cited stay kept as evidence until you stop keeping them.</>}
        confirmLabel="Delete report"
        danger
        testId="report-delete-dialog"
        onClose={() => setDeletingReport(null)}
        onConfirm={async () => {
          const er = deletingReport ? await deleteReport(db, deletingReport) : null;
          setDeletingReport(null);
          setMsg(er ? { ok: false, text: er } : { ok: true, text: "Report deleted." });
          await reload();
        }}
      />
    </div>
  );
}

export function ReportDownloads({ db, id, base, onError }: { db: Client; id: string; base: string; onError: (t: string) => void }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {(["pdf", "json", "csv", "txt"] as ExportFormat[]).map((f) => (
        <Button
          key={f}
          size="sm"
          variant="ghost"
          data-testid={`report-download-${f}`}
          onClick={async () => {
            const { data: full } = await readReport(db, id);
            if (!full) return onError("The report couldn't be loaded.");
            if (f === "json") {
              saveBytes(`${JSON.stringify({ format: "semitree.chip-lab.verification-report", title: full.title, project: full.project_name, created_at: full.created_at, review: full.review, snapshot: full.snapshot }, null, 2)}\n`, `${base}.json`, "application/json");
              return;
            }
            const b = tableBytes(verificationReport(full), f);
            saveBytes(b.bytes, `${base}.${b.ext}`, b.mime);
          }}
        >
          {f.toUpperCase()}
        </Button>
      ))}
    </span>
  );
}

function CompareRuns({ runs: [a, b], data }: { runs: [ProjectRun, ProjectRun]; data: ProjectData }) {
  const [x, y] = a.created_at <= b.created_at ? [a, b] : [b, a];
  const ca = data.assertions[x.id];
  const cb = data.assertions[y.id];
  const metrics = [...new Set(data.coverage.filter((c) => c.run_id === x.id || c.run_id === y.id).map((c) => c.metric))];
  const cov = (r: ProjectRun, m: string) => {
    const c = data.coverage.find((k) => k.run_id === r.id && k.metric === m);
    return c ? `${c.covered}/${c.total} (${pct(c.covered, c.total)})` : "not measured";
  };
  const rows: [string, string, string][] = [
    ["When", when(x.created_at), when(y.created_at)],
    ["Kind", x.kind, y.kind],
    ["Testbench", x.testbench ?? "—", y.testbench ?? "—"],
    ["Result", `${x.status}${x.verdict ? ` · ${x.verdict}` : ""}`, `${y.status}${y.verdict ? ` · ${y.verdict}` : ""}`],
    ["Source revision", sourceLabel(x, data.versions), sourceLabel(y, data.versions)],
    ["Same source text", x.files_sha256 && x.files_sha256 === y.files_sha256 ? "yes" : "no", x.files_sha256 && x.files_sha256 === y.files_sha256 ? "yes" : "no"],
    ["Errors / warnings", `${x.errors} / ${x.warnings}`, `${y.errors} / ${y.warnings}`],
    ["Assertions", ca ? `${ca.passed} passed, ${ca.failed} failed, ${ca.not_executed} not reached` : "none recorded", cb ? `${cb.passed} passed, ${cb.failed} failed, ${cb.not_executed} not reached` : "none recorded"],
    ...metrics.map((m) => [`Coverage: ${m}`, cov(x, m), cov(y, m)] as [string, string, string]),
    ["Engine", `${x.engine_version}`, `${y.engine_version}`],
  ];
  return (
    <Card title="Compare two runs" testId="results-compare">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1" />
              <th className="py-1">Older</th>
              <th className="py-1">Newer</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([k, l, r]) => (
              <tr key={k} className={`border-t border-border ${l !== r ? "bg-warning/5" : ""}`}>
                <td className="py-1.5 pr-3 text-xs text-muted-foreground">{k}</td>
                <td className="py-1.5 pr-3">{l}</td>
                <td className="py-1.5">{r}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Rows that differ are highlighted. Coverage is compared metric by metric.</p>
    </Card>
  );
}

function MakeReportDialog({
  open,
  onClose,
  data,
  runIds,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  data: ProjectData;
  runIds: string[];
  onCreate: (title: string, specIds: string[], review: { spec_id: string; judgement: Judgement; note: string }[]) => Promise<string | null>;
}) {
  const [title, setTitle] = useState("");
  const [review, setReview] = useState<Record<string, { on: boolean; judgement: Judgement; note: string }>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const runs = runIds.map((id) => data.runs.find((r) => r.id === id)).filter((r): r is ProjectRun => !!r);
  const entry = (id: string) => review[id] ?? { on: false, judgement: "not-reviewed" as Judgement, note: "" };
  return (
    <Dialog open={open} onClose={onClose} title="Make a verification report" wide testId="report-make-dialog">
      <div className="space-y-4">
        <Field label="Title">
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Sprint 3 regression" data-testid="report-title" />
        </Field>
        <div>
          <p className="text-sm font-medium">Evidence ({runs.length} run{runs.length === 1 ? "" : "s"})</p>
          <ul className="text-xs text-muted-foreground">
            {runs.map((r) => (
              <li key={r.id}>
                {when(r.created_at)} · {r.kind} {r.testbench ?? ""} · {r.status}
                {r.verdict ? ` · ${r.verdict}` : ""} · {sourceLabel(r, data.versions)}
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-sm font-medium">Specifications and your judgement</p>
          <p className="mb-2 text-xs text-muted-foreground">The judgement is yours, recorded as such. Passing runs never set it.</p>
          {data.specs.length === 0 && <p className="text-xs text-muted-foreground">This project has no specifications.</p>}
          {data.specs.map((s) => {
            const e = entry(s.id);
            return (
              <div key={s.id} className="mb-2 rounded-md border border-border p-2" data-testid="report-spec" data-spec-id={s.id}>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={e.on} onChange={(ev) => setReview({ ...review, [s.id]: { ...e, on: ev.target.checked } })} data-testid="report-spec-include" />
                  {s.title} <span className="text-xs text-muted-foreground">(version {s.current_version})</span>
                </label>
                {e.on && (
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <select className={inputClass} value={e.judgement} onChange={(ev) => setReview({ ...review, [s.id]: { ...e, judgement: ev.target.value as Judgement } })} data-testid="report-spec-judgement">
                      {Object.entries(JUDGEMENT_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <input className={inputClass} placeholder="Note (what is and isn't covered)" value={e.note} onChange={(ev) => setReview({ ...review, [s.id]: { ...e, note: ev.target.value } })} maxLength={1000} data-testid="report-spec-note" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {err && (
          <Alert variant="danger" data-testid="report-make-error">
            {err}
          </Alert>
        )}
        <Button
          disabled={busy}
          data-testid="report-create"
          onClick={async () => {
            if (!title.trim()) return setErr("Give the report a title.");
            setBusy(true);
            const specs = Object.entries(review).filter(([, v]) => v.on);
            const e = await onCreate(
              title.trim(),
              specs.map(([id]) => id),
              specs.map(([id, v]) => ({ spec_id: id, judgement: v.judgement, note: v.note })),
            );
            setBusy(false);
            if (e) setErr(e);
            else {
              setTitle("");
              setReview({});
              setErr(null);
            }
          }}
        >
          {busy ? "Making the report…" : "Make report"}
        </Button>
      </div>
    </Dialog>
  );
}
