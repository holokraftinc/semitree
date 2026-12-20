"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { makeZip } from "../projects/zip";
import type { ProjectData } from "./project-data";
import { compilationReport, coverageReport, fileBase, projectMetadata, saveBytes, simulationReport, traceReport } from "./exports";
import { FormatButtons } from "./ResultsSection";
import type { TraceRow } from "./traceability";
import { Card } from "./ui";

export function ExportsSection({ data, trace, owner, files }: { data: ProjectData; trace: TraceRow[]; owner: string; files: Record<string, string> }) {
  const base = fileBase(data.design.name);
  const paths = Object.keys(files).sort();
  const [picked, setPicked] = useState<Set<string>>(new Set(paths));
  const items: { title: string; what: string; testId: string; table: () => ReturnType<typeof compilationReport> }[] = [
    { title: "Compilation report", what: "Every recorded compilation: result, errors, warnings, source revision and commit.", testId: "export-compile", table: () => compilationReport(data.design, data.runs, data.versions) },
    { title: "Simulation report", what: "Every recorded simulation: testbench, verdict, checks, assertions, source revision.", testId: "export-sim", table: () => simulationReport(data.design, data.runs, data.assertions, data.versions) },
    { title: "Coverage report", what: "One row per run and metric, each category on its own.", testId: "export-coverage", table: () => coverageReport(data.design, data.runs, data.coverage) },
    { title: "Traceability report", what: "Each specification's chain from design files to verification reports.", testId: "export-trace", table: () => traceReport(data.design, trace) },
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {items.map((it) => (
        <Card key={it.testId} title={it.title} testId={it.testId}>
          <p className="mb-2 text-sm text-muted-foreground">{it.what}</p>
          <FormatButtons testId={it.testId} base={`${base}-${it.testId.replace("export-", "")}`} table={it.table} />
        </Card>
      ))}
      <Card title="Verification reports" testId="export-verification">
        <p className="text-sm text-muted-foreground">Each stored report downloads as PDF, JSON, CSV or text from Results → Verification reports.</p>
      </Card>
      <Card title="Project metadata" testId="export-metadata">
        <p className="mb-2 text-sm text-muted-foreground">Project details, repository, files, versions, specifications with their links, and documents, as JSON.</p>
        <Button
          size="sm"
          variant="outline"
          data-testid="export-metadata-json"
          onClick={() =>
            saveBytes(
              projectMetadata({ design: data.design, owner, versions: data.versions, specs: data.specs, specVersions: data.specVersions, links: data.links, artifacts: data.artifacts, repo: data.repo, files }),
              `${base}-metadata.json`,
              "application/json",
            )
          }
        >
          JSON
        </Button>
      </Card>
      <Card title="Selected design files" testId="export-files">
        <div className="mb-2 max-h-48 overflow-auto">
          {paths.map((p) => (
            <label key={p} className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={picked.has(p)}
                onChange={(e) => {
                  const s = new Set(picked);
                  if (e.target.checked) s.add(p);
                  else s.delete(p);
                  setPicked(s);
                }}
                data-testid="export-file-pick"
                data-path={p}
              />
              <span className="font-mono">{p}</span>
            </label>
          ))}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={picked.size === 0}
          data-testid="export-files-zip"
          onClick={() => saveBytes(makeZip(paths.filter((p) => picked.has(p)).map((p) => ({ name: p, text: files[p] }))), `${base}-files.zip`, "application/zip")}
        >
          Download {picked.size} file{picked.size === 1 ? "" : "s"} (.zip)
        </Button>
      </Card>
    </div>
  );
}
