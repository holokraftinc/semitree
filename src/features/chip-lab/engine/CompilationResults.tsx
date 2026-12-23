"use client";

/**
 * The results of one compile: whether it compiled, whether the design could be put together, every message with its
 * place in the code, what the compiler printed, and the exact settings used. The analysis is a separate tab with its
 * own button, because its findings are not compiler errors.
 *
 * A result describes the files it was made from. When the code has changed since, a banner says so and it stays that
 * way until the next compile.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils/cn";
import { LICENCES_PATH, PRODUCT } from "../branding";
import type { CompileRequest } from "../compiler/compiler-types";
import { explain } from "../compiler/error-explainer";
import type { Freshness } from "../results/freshness";
import { COMPILE_CLASS_TEXT } from "../workspace/project-build";
import { ANALYSIS_RULES, OMITTED_CHECKS, ruleTitle, type RuleId } from "./analysis/analysis-rules";
import type { AnalysisFinding, AnalysisResult } from "./analysis/analysis-types";
import { STAGE_LABEL, type CompilationResult, type EngineDiagnostic, type StageStatus } from "./engine-types";

export interface CompilationShown {
  result: CompilationResult;
  request: CompileRequest;
  at: Date;
  /** How this compile stands against the project as it is now. */
  freshness: Freshness;
}

export interface AnalysisShown {
  result: AnalysisResult | null;
  at: Date | null;
  top: string | null;
  stale: boolean;
  /** What is happening now, while it runs. */
  phase: string | null;
  /** Why it can't be started now, or null. */
  blocked: string | null;
}

export interface CompilationResultsProps {
  shown: CompilationShown | null;
  analysis: AnalysisShown;
  rulesOff: string[];
  onRule: (id: RuleId, on: boolean) => void;
  onAnalyse: () => void;
  onStopAnalysis: () => void;
  onJump: (path: string, line: number) => void;
}

type Tab = "summary" | "errors" | "warnings" | "analysis" | "files" | "output" | "configuration";

const small = "rounded border border-border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-40";
const pre = "max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-2 font-mono text-xs leading-relaxed";
const muted = "text-xs text-muted-foreground";
const stageCls: Record<StageStatus, string> = { succeeded: "text-success", failed: "text-danger", unsupported: "text-danger", "not-run": "text-muted-foreground" };
const isError = (d: EngineDiagnostic) => d.severity === "error" || d.severity === "sorry";
const SEVERITY: Record<EngineDiagnostic["severity"], { text: string; cls: string }> = {
  error: { text: "Error", cls: "text-danger" },
  sorry: { text: "Not supported", cls: "text-danger" },
  warning: { text: "Warning", cls: "text-warning" },
  info: { text: "Note", cls: "text-muted-foreground" },
};
const languageName = (g: string) => (g === "2012" ? "SystemVerilog (IEEE 1800-2012)" : "Verilog (IEEE 1364-2005)");
const time = (d: Date | string) => new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function groupBy<T>(items: T[], key: (t: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const i of items) m.set(key(i), [...(m.get(key(i)) ?? []), i]);
  return [...m];
}

const NO_PLACE = "No file named";

export function CompilationResults(p: CompilationResultsProps) {
  const [tab, setTab] = useState<Tab>("summary");
  const r = p.shown?.result ?? null;
  const errors = useMemo(() => r?.diagnostics.filter(isError) ?? [], [r]);
  const others = useMemo(() => r?.diagnostics.filter((d) => !isError(d)) ?? [], [r]);
  const findings = useMemo(() => p.analysis.result?.findings.filter((f) => !p.rulesOff.includes(f.rule)) ?? [], [p.analysis.result, p.rulesOff]);
  const n = (count: number) => (count ? ` (${count})` : "");
  const tabs: { id: Tab; label: string }[] = [
    { id: "summary", label: "Summary" },
    { id: "errors", label: `Errors${n(errors.length)}` },
    { id: "warnings", label: `Warnings${n(others.length)}` },
    { id: "analysis", label: `Analysis${n(findings.length)}` },
    { id: "files", label: "Files" },
    { id: "output", label: "Compiler output" },
    { id: "configuration", label: "Configuration" },
  ];
  const none = <p className={muted}>Press Compile to check the whole project.</p>;

  return (
    <div className="space-y-2" data-testid="ws-compile-output">
      {r && p.shown && (
        <p className="text-sm">
          <span className={cn("font-semibold", r.outcome === "success" ? "text-success" : r.outcome === "cancelled" ? "text-muted-foreground" : "text-danger")} data-testid="ws-compile-class" data-class={r.outcome}>
            {COMPILE_CLASS_TEXT[r.outcome]}
          </span>
          <span className={muted}>
            {" "}
            · {plural(r.errorCount, "error")} · {plural(r.warningCount, "warning")} · {r.durationMs} ms · {time(p.shown.at)}
          </span>
        </p>
      )}
      {p.shown && p.shown.freshness.state !== "current" && (
        <p className="rounded-md bg-warning/10 px-2 py-1 text-xs text-warning" role="status" data-testid="cr-stale">
          {p.shown.freshness.changes.map((c) => c.text).join(" ")} Compile again to check what you have now.
        </p>
      )}
      <div className="flex flex-wrap gap-1 border-b border-border" role="tablist" aria-label="Compilation results">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={cn("px-2 py-1 text-xs", tab === t.id ? "border-b-2 border-brand font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
            onClick={() => setTab(t.id)}
            data-testid={`cr-tab-${t.id}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={tabs.find((t) => t.id === tab)?.label}>
        {tab === "summary" && (r ? <Summary r={r} onTab={setTab} /> : none)}
        {tab === "errors" && (r ? <Diagnostics key={r.jobId} list={errors} request={p.shown!.request} empty={r.compilation === "not-run" ? "The compiler didn't finish, so it reported nothing." : "No errors."} onJump={p.onJump} /> : none)}
        {tab === "warnings" && (r ? <Diagnostics key={r.jobId} list={others} request={p.shown!.request} empty={r.compilation === "not-run" ? "The compiler didn't finish, so it reported nothing." : "No warnings."} onJump={p.onJump} /> : none)}
        {tab === "analysis" && <Analysis {...p} findings={findings} />}
        {tab === "files" && (r ? <Files r={r} onJump={p.onJump} /> : none)}
        {tab === "configuration" && (r ? <Configuration r={r} /> : none)}
        {/* Kept in the page while another tab is open, so "find in page" and copying see the whole output. */}
        <div hidden={tab !== "output"}>{r ? <Output r={r} /> : none}</div>
      </div>
    </div>
  );
}

function Facts({ rows, testId }: { rows: [string, React.ReactNode, string?][]; testId?: string }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-xs" data-testid={testId}>
      {rows.map(([k, v, id]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-words" data-testid={id}>
            {v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Summary({ r, onTab }: { r: CompilationResult; onTab: (t: Tab) => void }) {
  return (
    <div className="space-y-2" data-testid="cr-summary">
      {r.message && <p className="text-xs">{r.message}</p>}
      <p className={cn("text-xs font-medium", r.readyForSimulation ? "text-success" : "text-warning")} data-testid="cr-ready" data-ready={r.readyForSimulation}>
        {r.readyForSimulation ? "Ready for simulation." : `Not ready for simulation. ${r.notReadyReason}`}
      </p>
      <Facts
        testId="cr-facts"
        rows={[
          ["Compilation", <span key="c" className={stageCls[r.compilation]}>{STAGE_LABEL[r.compilation]}</span>, "cr-compilation"],
          ["Elaboration", <span key="e" className={stageCls[r.elaboration]}>{STAGE_LABEL[r.elaboration]}</span>, "cr-elaboration"],
          ["Top module", <span key="t" className="font-mono">{r.top ?? "none"}</span>, "cr-top"],
          ["Language", languageName(r.language)],
          ["Files compiled", `${plural(r.sourceFiles.length, "source file")}${r.headerFiles.length ? ` and ${plural(r.headerFiles.length, "include file")}` : ""}`, "cr-file-count"],
          ["Compiler", `${r.compiler.label}, version ${r.compiler.version}`],
          ["Time taken", `${r.durationMs} ms`],
          [
            "Messages",
            <span key="m">
              <button type="button" className="underline" onClick={() => onTab("errors")}>
                {plural(r.errorCount, "error")}
              </button>
              {", "}
              <button type="button" className="underline" onClick={() => onTab("warnings")}>
                {plural(r.warningCount, "warning")}
                {r.infoCount ? `, ${plural(r.infoCount, "note")}` : ""}
              </button>
            </span>,
          ],
        ]}
      />
      <p className={muted}>Compilation checks that each file is valid code. Elaboration puts the design together from its top module: instances, ports, parameters and widths. Neither one runs the design, so use Run testbench to see what it does.</p>
    </div>
  );
}

function Place({ file, line, column, onJump }: { file: string | null; line: number | null; column: number | null; onJump: (p: string, l: number) => void }) {
  if (!file) return null;
  const text = `${file}${line ? `:${line}` : ""}${line && column ? `:${column}` : ""}`;
  if (!line) return <span className="font-mono">{text}</span>;
  return (
    <button type="button" className="break-all text-left font-mono text-brand hover:underline" onClick={() => onJump(file, line)} data-testid="cr-open">
      {text}
    </button>
  );
}

/** Previous / next, opening the file at each message in turn. */
function Stepper({ places, onJump, onAt }: { places: { path: string; line: number; index: number }[]; onJump: (p: string, l: number) => void; onAt: (index: number) => void }) {
  const [at, setAt] = useState(-1);
  const go = (d: 1 | -1) => {
    const i = at < 0 ? (d > 0 ? 0 : places.length - 1) : (at + d + places.length) % places.length;
    setAt(i);
    onAt(places[i].index);
    onJump(places[i].path, places[i].line);
  };
  return (
    <span className="flex items-center gap-1">
      <button type="button" className={small} disabled={!places.length} onClick={() => go(-1)} data-testid="cr-previous">
        Previous
      </button>
      <button type="button" className={small} disabled={!places.length} onClick={() => go(1)} data-testid="cr-next">
        Next
      </button>
      {at >= 0 && at < places.length && (
        <span className={muted} data-testid="cr-position">
          {at + 1} of {places.length}
        </span>
      )}
    </span>
  );
}

function Diagnostics({ list, request, empty, onJump }: { list: EngineDiagnostic[]; request: CompileRequest; empty: string; onJump: (p: string, l: number) => void }) {
  const [file, setFile] = useState("");
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState(-1);
  const text = useMemo(() => new Map([...request.files, ...(request.headers ?? [])].map((f) => [f.name, f.text])), [request]);
  const paths = useMemo(() => [...new Set(list.map((d) => d.path ?? NO_PLACE))], [list]);
  if (!list.length)
    return (
      <p className={muted} data-testid="cr-empty">
        {empty}
      </p>
    );
  const q = query.trim().toLowerCase();
  const shown = list.map((d, index) => ({ d, index })).filter(({ d }) => (!file || (d.path ?? NO_PLACE) === file) && (!q || `${d.message} ${d.path ?? ""}`.toLowerCase().includes(q)));
  const groups = groupBy(shown, ({ d }) => d.path ?? NO_PLACE);
  const places = groups.flatMap(([, g]) => g).flatMap(({ d, index }) => (d.path && d.line ? [{ path: d.path, line: d.line, index }] : []));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <select className="max-w-56 rounded border border-border bg-background px-1.5 py-0.5" aria-label="Show messages of" value={file} onChange={(e) => setFile(e.target.value)} data-testid="cr-filter-file">
          <option value="">All files</option>
          {paths.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <input type="search" className="w-40 rounded border border-border bg-background px-1.5 py-0.5" placeholder="Filter messages" aria-label="Filter messages" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="cr-filter-text" />
        <Stepper key={`${file}\n${q}`} places={places} onJump={onJump} onAt={setCurrent} />
        <span className={muted}>
          {shown.length} of {list.length} shown
        </span>
      </div>
      {groups.map(([path, items]) => (
        <section key={path} aria-label={path} data-testid="cr-group" data-path={path}>
          <h3 className="text-xs font-semibold">
            <span className="break-all font-mono">{path}</span> <span className="font-normal text-muted-foreground">({items.length})</span>
          </h3>
          <ul className="mt-1 space-y-2">
            {items.map(({ d, index }) => {
              const ex = d.source === "compiler" ? explain(d, d.path ? text.get(d.path) : undefined, list) : null;
              return (
                <li key={index} className={cn("rounded border-l-2 pl-2 text-xs", isError(d) ? "border-danger" : d.severity === "warning" ? "border-warning" : "border-border", current === index && "bg-muted/60")} data-testid="cr-diagnostic" data-severity={d.severity} data-path={d.path ?? ""} data-line={d.line ?? ""}>
                  <p>
                    <span className={cn("font-semibold", SEVERITY[d.severity].cls)}>{SEVERITY[d.severity].text}</span>
                    {d.code && <span className="ml-1 font-mono text-muted-foreground">{d.code}</span>} <Place file={d.path} line={d.line} column={d.column} onJump={onJump} />
                  </p>
                  <p className={d.source === "compiler" ? "break-words font-mono" : undefined}>{d.message}</p>
                  {d.context?.trim() && (
                    <pre className="mt-0.5 overflow-x-auto rounded bg-muted/40 px-2 py-0.5 font-mono" data-testid="cr-context">
                      <span className="select-none text-muted-foreground">{d.line} │ </span>
                      {d.context}
                    </pre>
                  )}
                  {d.notes.map((note, i) => (
                    <p key={i} className="font-mono text-muted-foreground">
                      {note}
                    </p>
                  ))}
                  {ex && (
                    <p className="mt-0.5 text-muted-foreground">
                      <span className="font-medium">What it means:</span> {ex.text} <span className="font-medium">Try:</span> {ex.fix}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Analysis({ analysis: a, findings, rulesOff, onRule, onAnalyse, onStopAnalysis, onJump }: CompilationResultsProps & { findings: AnalysisFinding[] }) {
  const r = a.result;
  const hidden = (r?.findings.length ?? 0) - findings.length;
  const done = r?.outcome === "completed" || r?.outcome === "incomplete";
  const groups = groupBy(findings, (f) => f.rule);
  return (
    <div className="space-y-2" data-testid="cr-analysis" data-outcome={r?.outcome ?? ""}>
      <div className="flex flex-wrap items-center gap-2">
        {a.phase ? (
          <button type="button" className={small} onClick={onStopAnalysis} data-testid="cr-analysis-stop">
            Stop analysis
          </button>
        ) : (
          <button type="button" className={small} disabled={!!a.blocked} onClick={onAnalyse} data-testid="cr-analyse">
            {r ? "Analyse again" : "Analyse design"}
          </button>
        )}
        <span className={muted} role="status" data-testid="cr-analysis-status">
          {a.phase ?? a.blocked ?? (r && a.at ? `${done ? plural(findings.length, "finding") : "No result"} · top ${a.top} · ${Math.round(r.durationMs)} ms · ${time(a.at)}` : "Looks for code that is legal but often a mistake. The first use downloads about 16 MB.")}
        </span>
      </div>
      {r && a.stale && (
        <p className="rounded-md bg-warning/10 px-2 py-1 text-xs text-warning" data-testid="cr-analysis-stale">
          The project has changed since this analysis, so these findings are about the older code.
        </p>
      )}
      {r?.outcome === "incomplete" && <p className="text-xs text-warning">The design couldn&apos;t be built, so the checks didn&apos;t all run. Only what was found on the way is listed. Fix the compile errors first.</p>}
      {r?.message && <p className="text-xs">{r.message}</p>}
      {r && done && !r.unusedChecked && r.outcome === "completed" && <p className={muted}>The design is too big to look for unused signals here. The other checks ran.</p>}
      {r?.outcome === "completed" && !r.findings.length && <p className="text-xs">Nothing found by these checks. That doesn&apos;t prove the design is right: test it with a testbench.</p>}
      {hidden > 0 && <p className={muted}>{plural(hidden, "finding")} hidden by the checks turned off below.</p>}
      {(r?.notListed ?? 0) > 0 && <p className={muted}>{r!.notListed} more findings aren&apos;t listed.</p>}
      {groups.map(([rule, items]) => (
        <section key={rule} aria-label={ruleTitle(rule as RuleId)}>
          <h3 className="text-xs font-semibold">
            {ruleTitle(rule as RuleId)} <span className="font-normal text-muted-foreground">({items.length})</span>
          </h3>
          <p className={muted}>{ANALYSIS_RULES.find((x) => x.id === rule)?.help}</p>
          <ul className="mt-1 space-y-1">
            {items.map((f, i) => (
              <li key={i} className={cn("border-l-2 pl-2 text-xs", f.severity === "error" ? "border-danger" : "border-warning")} data-testid="cr-finding" data-rule={f.rule} data-file={f.file ?? ""} data-line={f.line ?? ""}>
                <Place file={f.file} line={f.line} column={f.column} onJump={onJump} /> <span>{f.message}</span>
                {f.code && <span className="ml-1 font-mono text-muted-foreground">[{f.code}]</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <details className="text-xs">
        <summary className="cursor-pointer font-medium" data-testid="cr-rules">
          Checks ({ANALYSIS_RULES.length - rulesOff.length} of {ANALYSIS_RULES.length} on)
        </summary>
        <ul className="mt-1 grid gap-1 sm:grid-cols-2">
          {ANALYSIS_RULES.map((x) => (
            <li key={x.id}>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={!rulesOff.includes(x.id)} onChange={(e) => onRule(x.id, e.target.checked)} data-testid={`cr-rule-${x.id}`} />
                {x.title}
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-2 font-medium">Not checked, and why</p>
        <ul className="list-disc pl-4 text-muted-foreground">
          {OMITTED_CHECKS.map((o) => (
            <li key={o.check}>
              {o.check}: {o.reason}
            </li>
          ))}
        </ul>
      </details>
      {r?.log.trim() && (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">Analysis output</summary>
          <pre className={cn(pre, "mt-1")}>{r.log}</pre>
        </details>
      )}
      <p className={muted}>These checks read the design without running it. They are not a simulation and not a formal proof, and a finding can be intended.</p>
    </div>
  );
}

function Files({ r, onJump }: { r: CompilationResult; onJump: (p: string, l: number) => void }) {
  const d = r.dependencies;
  const why = new Map(d.reasons.map((x) => [x.file, x]));
  return (
    <div className="space-y-2 text-xs" data-testid="cr-files">
      {d.missingIncludes.map((m, i) => (
        <p key={i} className="text-danger">
          <Place file={m.file} line={m.line} column={null} onJump={onJump} /> includes <span className="font-mono">{m.name}</span>, which isn&apos;t in the project or its include folders.
        </p>
      ))}
      {d.duplicates.map((x) => (
        <p key={x.name} className="text-danger">
          The {x.kind} <span className="font-mono">{x.name}</span> is declared more than once: {x.places.map((y) => `${y.file}:${y.line}`).join(", ")}
        </p>
      ))}
      {d.cycle.length > 0 && <p className="text-warning">These files need each other, so no order suits them all: {d.cycle.join(", ")}</p>}
      <table className="w-full text-left">
        <caption className="pb-1 text-left text-muted-foreground">The files in the order they were compiled, then the include files they use. Found by reading the text; the compiler has the last word.</caption>
        <thead className="text-muted-foreground">
          <tr>
            <th className="py-1 pr-2 font-medium">File</th>
            <th className="py-1 pr-2 font-medium">Declares</th>
            <th className="py-1 font-medium">Needs</th>
          </tr>
        </thead>
        <tbody>
          {d.files.map((f, i) => (
            <tr key={f.path} className="border-t border-border align-top" data-testid="cr-file" data-path={f.path}>
              <td className="py-1 pr-2">
                {i < d.order.length ? `${i + 1}. ` : ""}
                <span className="break-all font-mono">{f.path}</span>
                {why.has(f.path) && (
                  <span className="block text-muted-foreground">
                    after {why.get(f.path)!.after} ({why.get(f.path)!.because})
                  </span>
                )}
              </td>
              <td className="py-1 pr-2">{f.declares.map((x) => `${x.kind} ${x.name}`).join(", ") || "–"}</td>
              <td className="py-1">{[...f.uses.map((u) => `${u.name} (${u.path})`), ...f.includes.map((x) => `${x.name} (${x.path ? "include file" : "missing"})`)].join(", ") || "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {d.unusedHeaders.length > 0 && <p className="text-muted-foreground">Include files nothing uses: {d.unusedHeaders.join(", ")}</p>}
    </div>
  );
}

function Output({ r }: { r: CompilationResult }) {
  return (
    <div className="space-y-2">
      <p className={muted}>
        Stage reached: {r.raw.stage} · exit code {r.raw.exitCode ?? "–"}
      </p>
      <h3 className="text-xs font-semibold">Compiler messages (stderr)</h3>
      <pre className={pre} data-testid="ws-compile-stderr">
        {r.raw.stderr.trim() || "(none)"}
      </pre>
      <h3 className="text-xs font-semibold">Standard output (stdout)</h3>
      <pre className={pre} data-testid="cr-stdout">
        {r.raw.stdout.trim() || "(none)"}
      </pre>
    </div>
  );
}

const list = (m: Record<string, string> | undefined) =>
  Object.entries(m ?? {})
    .map(([k, v]) => (v ? `${k}=${v}` : k))
    .join(", ") || "none";

function Configuration({ r }: { r: CompilationResult }) {
  const c = r.configuration;
  return (
    <div className="space-y-2" data-testid="cr-configuration">
      <Facts
        rows={[
          ["Top module", r.top ?? "none"],
          ["Language", languageName(r.language)],
          ["Source files, in order", <span key="f" className="font-mono">{r.sourceFiles.join(", ") || "none"}</span>],
          ["Include files", <span key="h" className="font-mono">{r.headerFiles.join(", ") || "none"}</span>],
          ["Include folders", c.includeDirs?.join(", ") || "none"],
          ["Macros", list(c.defines)],
          ["Parameters", list(c.parameters)],
          ["Compiler profile", c.warnings ?? "standard"],
          ["Source fingerprint (SHA-256)", <span key="s" className="break-all font-mono">{r.sourceHash}</span>, "cr-hash"],
          ["Started", time(r.startedAt)],
          ["Ended", time(r.endedAt)],
          ["Compiler", `${PRODUCT.compiler}, version ${r.compiler.version}`],
          ["Compiled program", r.artifacts.length ? `${r.artifacts[0].bytes.toLocaleString()} bytes, not kept after the compile` : "none"],
          ["Job", <span key="j" className="font-mono">{r.jobId}</span>],
        ]}
      />
      <p className={muted}>
        The fingerprint changes when any compiled file changes. The software this compiler is built from is named on the{" "}
        <Link href={LICENCES_PATH} className="underline">
          licences page
        </Link>
        .
      </p>
    </div>
  );
}
