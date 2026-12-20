"use client";

import { Badge } from "@/components/ui/Badge";
import type { ProjectData } from "./project-data";
import { JUDGEMENT_LABEL } from "./project-data";
import { fileBase, traceReport } from "./exports";
import { FormatButtons } from "./ResultsSection";
import { STATE_LABEL, type EvidenceState, type TraceRow } from "./traceability";
import { Card, when } from "./ui";

const pct = (c: number, t: number) => (t > 0 ? `${((100 * c) / t).toFixed(1)}%` : "n/a");
const STATE_VARIANT: Record<EvidenceState, "neutral" | "danger" | "warning" | "info" | "success"> = {
  "no-testbench": "neutral",
  "no-runs": "neutral",
  failing: "danger",
  incomplete: "warning",
  "passing-unreviewed": "info",
  reviewed: "success",
};

function Step({ n, label, children }: { n: number; label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-md border border-border p-2">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {n}. {label}
      </p>
      <div className="mt-1 text-xs">{children}</div>
    </div>
  );
}

const none = <span className="text-muted-foreground">—</span>;

export function TraceSection({ data, trace }: { data: ProjectData; trace: TraceRow[] }) {
  return (
    <div className="space-y-4">
      <Card title="Traceability" testId="trace" actions={<FormatButtons testId="trace-export" base={`${fileBase(data.design.name)}-traceability`} table={() => traceReport(data.design, trace)} />}>
        <p className="text-sm text-muted-foreground">
          Specification → design files → source revision → testbench → simulation → assertions → coverage → verification report. Built from what is recorded. Nothing is marked verified automatically: a passing run is evidence for the checks that ran, and only a person&apos;s judgement in a report is shown as a review.
        </p>
      </Card>
      {trace.length === 0 && <p className="text-sm text-muted-foreground">Add a specification and link it to design files and testbenches to see its trace.</p>}
      {trace.map((t) => (
        <section key={t.spec.id} className="rounded-xl border border-border bg-card p-4" data-testid="trace-row" data-spec-id={t.spec.id} data-state={t.state}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{t.spec.title}</h3>
            <Badge variant={STATE_VARIANT[t.state]}>{STATE_LABEL[t.state]}</Badge>
          </div>
          <p className="mb-3 text-sm" data-testid="trace-state">
            {t.stateText}
          </p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Step n={1} label="Specification">
              {t.version ? `Version ${t.version.version_number} · ${when(t.version.created_at)}` : none}
            </Step>
            <Step n={2} label="Design files">
              {t.designFiles.length
                ? t.designFiles.map((f) => (
                    <span key={f.path} className={`block font-mono ${f.exists ? "" : "text-danger line-through"}`}>
                      {f.path}
                    </span>
                  ))
                : none}
            </Step>
            <Step n={3} label="Source revision">
              {t.revisions.length
                ? t.revisions.map((r) => (
                    <span key={r.runId} className="block">
                      rev {r.designRevision}
                      {r.designVersion ? ` (v${r.designVersion})` : ""}
                      {r.gitCommit ? <span className="font-mono"> @{r.gitCommit.slice(0, 7)}{r.gitDirty ? "+changes" : ""}</span> : null}
                    </span>
                  ))
                : none}
            </Step>
            <Step n={4} label="Testbenches">
              {t.testbenches.length
                ? t.testbenches.map((x) => (
                    <span key={x.path} className={`block font-mono ${x.exists ? "" : "text-danger line-through"}`}>
                      {x.path} <span className="font-sans text-muted-foreground">({x.runs} run{x.runs === 1 ? "" : "s"})</span>
                    </span>
                  ))
                : none}
            </Step>
            <Step n={5} label="Latest simulations">
              {t.testbenches.some((x) => x.latest)
                ? t.testbenches.map((x) =>
                    x.latest ? (
                      <span key={x.path} className="block">
                        {x.latest.status}
                        {x.latest.verdict ? ` · ${x.latest.verdict}` : ""} · {when(x.latest.created_at)}
                      </span>
                    ) : (
                      <span key={x.path} className="block text-muted-foreground">
                        {x.path}: not run
                      </span>
                    ),
                  )
                : none}
            </Step>
            <Step n={6} label="Assertions">
              {t.assertions.sites ? `${t.assertions.passed} passed, ${t.assertions.failed} failed, ${t.assertions.not_executed} not reached${t.assertions.other ? `, ${t.assertions.other} other` : ""}` : none}
            </Step>
            <Step n={7} label="Coverage">
              {t.coverage.length
                ? t.coverage.map((c) => (
                    <span key={`${c.run_id}-${c.metric}`} className="block">
                      {c.metric}: {c.covered}/{c.total} ({pct(c.covered, c.total)})
                    </span>
                  ))
                : none}
            </Step>
            <Step n={8} label="Verification report">
              {t.reports.length
                ? t.reports.slice(0, 3).map((r) => (
                    <span key={r.id} className="block">
                      {r.title}: {JUDGEMENT_LABEL[r.judgement]}
                    </span>
                  ))
                : none}
            </Step>
          </div>
          {t.cautions.length > 0 && (
            <ul className="mt-3 list-disc pl-5 text-xs text-warning" data-testid="trace-cautions">
              {t.cautions.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
