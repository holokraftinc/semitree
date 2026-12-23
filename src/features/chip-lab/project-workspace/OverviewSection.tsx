"use client";

import { Badge } from "@/components/ui/Badge";
import type { Freshness } from "../results/freshness";
import { FreshnessNote } from "../results/LatestResults";
import type { ProjectData, ProjectRun } from "./project-data";
import { designVersionFor } from "./traceability";
import { Card, Fact, when } from "./ui";
import { CHIP_LAB_GIT_ENABLED } from "@/lib/features";

const pct = (c: number, t: number) => (t > 0 ? `${((100 * c) / t).toFixed(1)}%` : "n/a");

function runLine(r: ProjectRun | undefined, versions: ProjectData["versions"]) {
  if (!r) return <span className="text-muted-foreground">None yet</span>;
  const v = designVersionFor(versions, r.design_revision);
  const ok = r.kind === "compile" ? r.status === "success" : r.verdict === "PASS";
  const bad = r.kind === "compile" ? r.status !== "success" : r.verdict === "FAIL" || r.status !== "completed";
  return (
    <span>
      <Badge variant={ok ? "success" : bad ? "danger" : "warning"}>{r.kind === "compile" ? r.status : `${r.status}${r.verdict ? ` · ${r.verdict}` : ""}`}</Badge>{" "}
      {r.testbench ? <span className="font-mono text-xs">{r.testbench}</span> : null} · {when(r.created_at)} · revision {r.design_revision}
      {v ? ` (v${v})` : ""}
      {r.git_commit ? <span className="font-mono text-xs"> · {r.git_commit.slice(0, 7)}{r.git_dirty ? "+changes" : ""}</span> : null}
    </span>
  );
}

export function OverviewSection({ data, freshness, owner, files }: { data: ProjectData; freshness: ReadonlyMap<string, Freshness>; owner: string; files: Record<string, string> }) {
  const d = data.design;
  const latestCompile = data.runs.find((r) => r.kind === "compile");
  const latestSim = data.runs.find((r) => r.kind === "simulate");
  const latestReport = data.reports[0];
  const latestVersion = data.versions[0];
  const cov = latestSim ? data.coverage.filter((c) => c.run_id === latestSim.id) : [];
  const a = latestSim ? data.assertions[latestSim.id] : undefined;
  const fileCount = Object.keys(files).filter((p) => p !== "chiplab.project.json").length;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card title="Project" testId="overview-project">
          <dl className="grid gap-4 sm:grid-cols-2">
            <Fact label="Name" testId="overview-name">{d.name}</Fact>
            <Fact label="Owner" testId="overview-owner">{owner}</Fact>
            <Fact label="Description">{d.description || <span className="text-muted-foreground">No description</span>}</Fact>
            <Fact label="Language">{d.language === "systemverilog" ? "SystemVerilog" : d.language === "verilog" ? "Verilog" : d.language}</Fact>
            <Fact label="Created" testId="overview-created">{when(d.created_at)}</Fact>
            <Fact label="Last modified" testId="overview-modified">{when(d.updated_at)}</Fact>
            <Fact label="Git repository" testId="overview-repo">
              {data.repo ? (
                <>
                  <span className="font-mono text-xs">{data.repo.repo_full_name}</span> {data.repo.private ? <Badge>private</Badge> : null}
                  {data.repo.status !== "active" ? <Badge variant="warning">{data.repo.status}</Badge> : null}
                </>
              ) : (
                <span className="text-muted-foreground">{CHIP_LAB_GIT_ENABLED ? "Not linked" : "Not linked (Git connection isn't switched on yet)"}</span>
              )}
            </Fact>
            <Fact label="Active branch" testId="overview-branch">
              {data.repo ? (
                <>
                  <span className="font-mono text-xs">{data.repo.branch}</span>
                  {data.repo.base_commit ? <span className="text-muted-foreground"> · in step with {data.repo.base_commit.slice(0, 7)}</span> : <span className="text-muted-foreground"> · not synced yet</span>}
                </>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </Fact>
            <Fact label="Latest design revision" testId="overview-revision">
              Revision {d.revision} · saved version {d.version_number}
              {latestVersion ? <span className="text-muted-foreground"> ({when(latestVersion.created_at)})</span> : null}
            </Fact>
            <Fact label="Contents">
              {fileCount} design file{fileCount === 1 ? "" : "s"} · {data.specs.length} specification{data.specs.length === 1 ? "" : "s"} · {data.artifacts.length} document{data.artifacts.length === 1 ? "" : "s"} · {data.runs.length} recorded run
              {data.runs.length === 1 ? "" : "s"}
            </Fact>
          </dl>
        </Card>

        <Card title="Latest results" testId="overview-results">
          <dl className="grid gap-4">
            <Fact label="Compilation" testId="overview-compile">
              {runLine(latestCompile, data.versions)}
              <FreshnessNote freshness={latestCompile && freshness.get(latestCompile.id)} testId="overview-compile-older" className="mt-1" />
            </Fact>
            <Fact label="Simulation" testId="overview-sim">
              {runLine(latestSim, data.versions)}
              <FreshnessNote freshness={latestSim && freshness.get(latestSim.id)} testId="overview-sim-older" className="mt-1" />
              {a && a.sites > 0 ? (
                <span className="block text-xs text-muted-foreground">
                  Assertions: {a.passed} passed, {a.failed} failed, {a.not_executed} not reached{a.other ? `, ${a.other} other` : ""}
                </span>
              ) : null}
            </Fact>
            <Fact label="Verification" testId="overview-verification">
              {latestReport ? (
                <span>
                  Report &ldquo;{latestReport.title}&rdquo; · {when(latestReport.created_at)} <span className="text-muted-foreground">(the reviewer&apos;s judgement is in the report; a passing run alone isn&apos;t verification)</span>
                </span>
              ) : (
                <span className="text-muted-foreground">No verification report yet</span>
              )}
            </Fact>
            <Fact label="Coverage (latest simulation)" testId="overview-coverage">
              {cov.length ? (
                <ul className="space-y-0.5">
                  {cov.map((c) => (
                    <li key={c.metric}>
                      <span className="capitalize">{c.category}</span> · {c.metric}: {c.covered} of {c.total} ({pct(c.covered, c.total)})
                    </li>
                  ))}
                  <li className="text-xs text-muted-foreground">Each metric on its own; other metrics weren&apos;t measured for this run.</li>
                </ul>
              ) : (
                <span className="text-muted-foreground">{latestSim ? "Not measured for the latest simulation" : "No simulation yet"}</span>
              )}
            </Fact>
          </dl>
        </Card>
      </div>
      <Card title="Recent activity" testId="overview-activity">
        {data.activity.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing yet.</p>
        ) : (
          <ol className="space-y-2 text-sm">
            {data.activity.map((e, i) => (
              <li key={`${e.kind}-${e.ref}-${i}`} data-testid="activity-item">
                <span className="font-medium">{e.title}</span>
                {e.detail ? <span className="text-muted-foreground"> · {e.detail}</span> : null}
                <span className="block text-xs text-muted-foreground">{when(e.happened_at)}</span>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
