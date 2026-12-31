"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { EditorLanguage } from "@/components/chip-lab/editor/editor-types";
import { designZip, downloadName, saveToDevice, zipBaseName } from "@/features/chip-lab/projects/DesignStorage";
import { ReadOnlyCode } from "@/features/chip-lab/sharing/ReadOnlyCode";
import { asCases, asFiles, asPorts, DIFFICULTIES, FORMATS, lateRule, moduleHeader, stateLabel, type Assignment, type Files, type PracticeRun, type TestCase } from "@/lib/college/assignments";
import { moment } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { Panel } from "../ui";

const lang = (path: string): EditorLanguage => (/\.svh?$/i.test(path) ? "systemverilog" : /\.vhdl?$/i.test(path) ? "vhdl" : "verilog");

/** Files to read, with the Chip Lab's own colours and line numbers. */
export function FileViewer({ files, name, testId, short = false }: { files: Files; name: string; testId?: string; short?: boolean }) {
  const paths = Object.keys(files).sort((a, b) => Number(a === "chiplab.project.json") - Number(b === "chiplab.project.json") || a.localeCompare(b));
  const [picked, setPicked] = useState<string | null>(null);
  const path = picked && picked in files ? picked : paths[0];
  if (!path) return <p className="text-sm text-muted-foreground">No files.</p>;
  return (
    <div className="space-y-2" data-testid={testId}>
      <div className="overflow-hidden rounded-lg border border-border">
        <div role="tablist" aria-label={`Files: ${name}`} className="flex gap-1 overflow-x-auto border-b border-border px-2">
          {paths.map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={p === path}
              onClick={() => setPicked(p)}
              className={cn("-mb-px shrink-0 border-b-2 px-2.5 py-2 font-mono text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring", p === path ? "border-brand" : "border-transparent text-muted-foreground hover:text-foreground")}
            >
              {p === "chiplab.project.json" ? "Project settings" : p}
            </button>
          ))}
        </div>
        <div className={short ? "h-64" : "h-[28rem] max-h-[70dvh]"}>
          <ReadOnlyCode key={path} text={files[path]} language={lang(path)} label={`${path} (read-only)`} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => saveToDevice(downloadName(path, "design.v"), files[path])} data-testid="download-one">
          Download this file
        </Button>
        {paths.length > 1 && (
          <Button size="sm" variant="outline" onClick={() => saveToDevice(`${zipBaseName(name)}.zip`, designZip({ name, top: null, language: "Verilog", files }), "application/zip")} data-testid="download-zip">
            Download all as a ZIP
          </Button>
        )}
      </div>
    </div>
  );
}

export function Facts({ rows }: { rows: Array<[string, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {rows
        .filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false)
        .map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 break-words">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

export function StateBadge({ state, late }: { state: string; late?: boolean | null }) {
  const s = stateLabel(state);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5" data-testid="state" data-state={state}>
      <Badge variant={s.tone}>{s.label}</Badge>
      {late && <Badge variant="warning">Late</Badge>}
    </span>
  );
}

const Text = ({ children }: { children: string }) => <p className="whitespace-pre-wrap break-words text-sm">{children}</p>;

export function Cases({ cases, testId }: { cases: TestCase[]; testId?: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-left text-sm" data-testid={testId}>
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            {["Name", "Input or steps", "Expected"].map((h) => (
              <th key={h} scope="col" className="px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {cases.map((c, i) => (
            <tr key={i} className="align-top">
              <td className="px-3 py-2">
                {c.name}
                {c.note && <span className="block whitespace-pre-line text-xs text-muted-foreground">{c.note}</span>}
              </td>
              <td className="whitespace-pre-wrap px-3 py-2 font-mono text-xs">{c.input}</td>
              <td className="whitespace-pre-wrap px-3 py-2 font-mono text-xs">{c.expected}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The task itself: the same words for the student and for the teacher who checks how it looks. Only the public part. */
export function Brief({ a }: { a: Pick<Assignment, "title" | "description" | "instructions" | "learning_objective" | "top_module" | "ports" | "expected_behaviour" | "timing_requirements" | "design_constraints" | "sample_tests" | "starter_files"> }) {
  const ports = asPorts(a.ports);
  const cases = asCases(a.sample_tests);
  const starter = asFiles(a.starter_files);
  const parts: Array<[string, string]> = [
    ["Expected behaviour", a.expected_behaviour],
    ["Timing", a.timing_requirements],
    ["Constraints", a.design_constraints],
  ];
  return (
    <div className="space-y-6" data-testid="brief">
      <Panel title="The problem">
        <div className="space-y-4">
          {a.description && <p className="whitespace-pre-line break-words text-sm text-muted-foreground">{a.description}</p>}
          <Text>{a.instructions || "No problem statement yet."}</Text>
          {a.learning_objective && (
            <div className="rounded-lg bg-muted/50 px-3 py-2">
              <h3 className="text-sm font-semibold">What you learn</h3>
              <Text>{a.learning_objective}</Text>
            </div>
          )}
        </div>
      </Panel>
      {(a.top_module || ports.length > 0 || parts.some(([, t]) => t)) && (
        <Panel title="Specification" testId="specification">
          <div className="space-y-4">
            {(a.top_module || ports.length > 0) && (
              <pre className="overflow-x-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed" tabIndex={0} aria-label="Module header">
                {moduleHeader(a.top_module ?? "", ports)}
              </pre>
            )}
            {ports.some((p) => p.description) && (
              <Facts rows={ports.filter((p) => p.description).map((p) => [p.name, p.description])} />
            )}
            {parts
              .filter(([, t]) => t)
              .map(([h, t]) => (
                <div key={h}>
                  <h3 className="mb-1 text-sm font-semibold">{h}</h3>
                  <Text>{t}</Text>
                </div>
              ))}
          </div>
        </Panel>
      )}
      {cases.length > 0 && (
        <Panel title="Examples" testId="examples">
          <Cases cases={cases} />
        </Panel>
      )}
      {Object.keys(starter).length > 0 && (
        <Panel title="Starter files" testId="starter-files">
          <FileViewer files={starter} name={`${a.title} starter files`} short />
        </Panel>
      )}
    </div>
  );
}

/** The rules of handing in, as facts. */
export function rules(a: Pick<Assignment, "max_marks" | "due_at" | "late_until" | "late_penalty" | "max_versions" | "submission_format" | "submission_files" | "difficulty">, allowed = a.max_versions): Array<[string, ReactNode]> {
  return [
    ["Marks", Number(a.max_marks)],
    ["Due", a.due_at ? moment(a.due_at) : "No due date"],
    ["Late work", a.due_at ? lateRule(a, moment) : null],
    ["Attempts", allowed],
    ["Hand in", FORMATS.find((f) => f.value === a.submission_format)?.label],
    ["Files", a.submission_format !== "text" && (a.submission_files.length ? <span className="font-mono text-xs">{a.submission_files.join(", ")}</span> : "The whole project")],
    ["Difficulty", DIFFICULTIES.find((d) => d.value === a.difficulty)?.label],
  ];
}

export function Practice({ run }: { run: PracticeRun }) {
  const checks = (run.passed ?? 0) + (run.failed ?? 0);
  return (
    <p className="text-sm" data-testid="practice-run">
      <Badge variant={run.verdict === "PASS" ? "success" : run.verdict === "FAIL" ? "danger" : "neutral"}>{run.verdict ?? run.status}</Badge>{" "}
      {checks > 0 && `${run.passed} of ${checks} checks passed, `}
      {run.testbench && `${run.testbench}, `}
      {moment(run.at)}
      {!run.same_version && ", on an earlier state of the code"}
    </p>
  );
}

/** The time by the database's clock, from the answer of a call: a wrong clock on the reader's computer doesn't matter. */
export function useServerNow(serverNow: string | null): number {
  const [now, setNow] = useState(() => (serverNow ? Date.parse(serverNow) : Date.now()));
  useEffect(() => {
    const ahead = serverNow ? Date.parse(serverNow) - Date.now() : 0;
    const tick = () => setNow(Date.now() + ahead);
    tick();
    const t = setInterval(tick, 5000);
    return () => clearInterval(t);
  }, [serverNow]);
  return now;
}
