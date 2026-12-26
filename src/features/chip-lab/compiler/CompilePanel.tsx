"use client";

/**
 * Compile bar and output panel for the Chip Lab editor.
 *
 * The compiler (a Web Worker running Icarus Verilog as WebAssembly) is loaded the first time Compile is pressed:
 * this file only imports types from it, so the editor's first paint downloads none of it.
 *
 * Every compiler message is shown as the compiler wrote it. A plain-language explanation, when there is one, is
 * shown underneath and labelled as such. "Compiled" is shown only when the compiler succeeded.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import type { CompilePhase, CompilerService } from "./compiler-service";
import { LICENCES_PATH, PRODUCT } from "../branding";
import { COMPILE_LIMITS, type CompileResult, type Diagnostic } from "./compiler-types";
import { buildRequest, type CompileTarget, type TabFile, type TabKind } from "./compile-files";
import type { RunKeeper } from "../platform/run-keeper";
import { place } from "../platform/words";
import { countBySeverity } from "./diagnostic-parser";
import { explain } from "./error-explainer";
import type { LineMark } from "./editor-diagnostics";

export interface CompilePanelProps {
  /** Current text of both tabs. */
  getFiles: () => TabFile[] | null;
  top: string;
  language: "verilog" | "systemverilog" | "vhdl";
  /** Move the editor to a line of a tab and highlight it. */
  onJump: (kind: TabKind, line: number) => void;
  /** Marks for each tab after a compile (empty arrays clear them). */
  onMarks: (marks: Record<TabKind, LineMark[]>) => void;
  /** Keeps finished runs, where they are kept. */
  keep?: RunKeeper | null;
  /** For tests: a service to use instead of the lazily created one. */
  service?: CompilerService;
}

const TAB_LABEL: Record<TabKind, string> = { design: "Design", testbench: "Testbench" };
const PHASE_TEXT: Record<Exclude<CompilePhase, "idle">, string> = {
  loading: "Loading the compiler…",
  preprocessing: "Preprocessing…",
  compiling: "Compiling…",
  elaborating: "Elaborating…",
};

let sharedService: Promise<CompilerService> | null = null;
/** One worker per page, created on first use. */
function getService(): Promise<CompilerService> {
  sharedService ??= import("./compiler-service").then((m) => new m.CompilerService());
  return sharedService;
}

interface ShownResult {
  result: CompileResult;
  tabs: Record<string, TabKind>;
  sources: Record<string, string>;
  target: CompileTarget;
  top?: string;
}

const NO_MARKS: Record<TabKind, LineMark[]> = { design: [], testbench: [] };

export function CompilePanel({ getFiles, top, language, onJump, onMarks, keep, service }: CompilePanelProps) {
  const [target, setTarget] = useState<CompileTarget>("design");
  const [phase, setPhase] = useState<CompilePhase>("idle");
  const [shown, setShown] = useState<ShownResult | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const svcRef = useRef<CompilerService | null>(service ?? null);
  const running = phase !== "idle";

  useEffect(() => () => svcRef.current?.cancel(), []);

  const compile = useCallback(async () => {
    const files = getFiles();
    if (!files || running) return;
    const built = buildRequest(files, target, top, language === "systemverilog");
    setShowRaw(false);
    setPhase("loading");
    onMarks(NO_MARKS);
    let svc = svcRef.current;
    if (!svc) {
      try {
        svc = await getService();
      } catch {
        sharedService = null;
        setPhase("idle");
        setShown({
          result: { outcome: "crashed", stage: "load", exitCode: null, stdout: "", stderr: "", diagnostics: [], message: `Couldn't load the compiler. ${place.check}`, durationMs: 0, compiler: PRODUCT.compiler },
          tabs: built.tabs,
          sources: {},
          target,
        });
        return;
      }
      svcRef.current = svc;
    }
    const result = await svc.compile(built.request, { onPhase: setPhase });
    setPhase("idle");
    const sources = Object.fromEntries(built.request.files.map((f) => [f.name, f.text]));
    setShown({ result, tabs: built.tabs, sources, target, top: built.request.top });
    if (result.outcome === "failed" && result.diagnostics.length === 0) setShowRaw(true);
    const marks: Record<TabKind, LineMark[]> = { design: [], testbench: [] };
    for (const d of result.diagnostics) {
      const kind = d.file ? built.tabs[d.file] : undefined;
      if (kind && d.line && (d.severity === "error" || d.severity === "sorry" || d.severity === "warning")) {
        marks[kind].push({ line: d.line, severity: d.severity === "warning" ? "warning" : "error" });
      }
    }
    onMarks(marks);
    void keep?.compile(built.request, result);
  }, [getFiles, running, target, top, language, onMarks, keep]);

  const cancel = () => svcRef.current?.cancel();
  const clear = () => {
    setShown(null);
    onMarks(NO_MARKS);
  };

  if (language === "vhdl") {
    return (
      <div className="border-t border-border px-3 py-2 text-sm text-muted-foreground" data-testid="compile-unavailable">
        Compiling is available for Verilog and SystemVerilog designs. VHDL designs can be edited and saved, but not compiled yet.
      </div>
    );
  }

  const r = shown?.result;
  const counts = r ? countBySeverity(r.diagnostics) : { errors: 0, warnings: 0 };
  const headline = !r
    ? null
    : r.outcome === "success"
      ? counts.warnings
        ? `Compiled with ${counts.warnings} warning${counts.warnings === 1 ? "" : "s"}`
        : "Compiled successfully"
      : r.outcome === "failed"
        ? counts.errors
          ? `Compile failed: ${counts.errors} error${counts.errors === 1 ? "" : "s"}${counts.warnings ? `, ${counts.warnings} warning${counts.warnings === 1 ? "" : "s"}` : ""}`
          : "Compile failed"
        : r.outcome === "cancelled"
          ? "Compile cancelled"
          : r.outcome === "timeout"
            ? "Compile stopped: took too long"
            : r.outcome === "rejected"
              ? "Not compiled"
              : "Compiler stopped unexpectedly";
  const tone = !r ? "" : r.outcome === "success" ? (counts.warnings ? "text-warning" : "text-success") : r.outcome === "cancelled" ? "text-muted-foreground" : "text-danger";

  return (
    <section className="border-t border-border" aria-label="Compiler" data-testid="compile-panel">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Button size="sm" onClick={() => void compile()} disabled={running} data-testid="compile-button" onMouseDown={(e) => e.preventDefault()}>
          {running ? "Compiling…" : "Compile"}
        </Button>
        {running && (
          <Button size="sm" variant="outline" onClick={cancel} data-testid="compile-cancel">
            Cancel
          </Button>
        )}
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <span className="sr-only sm:not-sr-only">What to compile</span>
          <select
            className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground"
            value={target}
            disabled={running}
            onChange={(e) => setTarget(e.target.value as CompileTarget)}
            data-testid="compile-target"
          >
            <option value="design">Design only (top: {top})</option>
            <option value="testbench">Design + testbench</option>
          </select>
        </label>
        <span className="text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="compile-status" data-phase={phase} data-outcome={r?.outcome ?? ""}>
          {running ? PHASE_TEXT[phase as Exclude<CompilePhase, "idle">] : headline ? <span className={cn("font-medium", tone)}>{headline}</span> : `Runs the ${PRODUCT.compiler} ${place.runsIn}. Nothing is sent to a server.`}
        </span>
        {r && !running && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={clear} data-testid="compile-clear">
            Clear
          </Button>
        )}
      </div>

      {r && !running && (
        <div className="max-h-[40vh] overflow-y-auto border-t border-border px-3 py-2 text-sm" data-testid="compile-output">
          {r.message && (
            <p className={cn("mb-2", r.outcome === "cancelled" ? "text-muted-foreground" : "text-danger")} data-testid="compile-message">
              {r.message}
            </p>
          )}
          {r.outcome === "success" && r.diagnostics.length === 0 && (
            <p className="text-muted-foreground">
              The {PRODUCT.compiler} found no errors{shown?.top ? ` starting from module ${shown.top}` : ""}. Compiling checks the code; it doesn&apos;t run the testbench.
            </p>
          )}
          {r.diagnostics.length > 0 && (
            <ul className="space-y-2" data-testid="diagnostics">
              {r.diagnostics.map((d, i) => (
                <DiagnosticItem key={i} d={d} all={r.diagnostics} shown={shown!} onJump={onJump} />
              ))}
            </ul>
          )}
          {(r.stdout || r.stderr) && (
            <div className="mt-2">
              <button type="button" className="text-xs text-muted-foreground underline underline-offset-2" onClick={() => setShowRaw((v) => !v)} aria-expanded={showRaw} data-testid="compile-raw-toggle">
                {showRaw ? "Hide" : "Show"} full compiler output
              </button>
              {showRaw && (
                <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-muted/60 p-2 font-mono text-xs" data-testid="compile-raw">
                  {r.stderr}
                  {r.stdout}
                </pre>
              )}
            </div>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            {PRODUCT.compiler}, {place.runsIn} · {Math.max(1, Math.round(r.durationMs))} ms · limit {COMPILE_LIMITS.compileTimeoutMs / 1000} s and {COMPILE_LIMITS.maxFileChars.toLocaleString("en")} characters per file ·{" "}
            <a className="underline underline-offset-2" href={LICENCES_PATH} target="_blank" rel="noopener">
              licences
            </a>
          </p>
        </div>
      )}
    </section>
  );
}

function DiagnosticItem({ d, all, shown, onJump }: { d: Diagnostic; all: Diagnostic[]; shown: ShownResult; onJump: CompilePanelProps["onJump"] }) {
  const kind = d.file ? shown.tabs[d.file] : undefined;
  const source = d.file ? shown.sources[d.file] : undefined;
  const ex = explain(d, source, all);
  const canJump = !!kind && !!d.line;
  const sevLabel = d.severity === "sorry" ? "unsupported" : d.severity;
  const sevTone = d.severity === "warning" ? "bg-warning/15 text-warning" : d.severity === "info" ? "bg-muted text-muted-foreground" : "bg-danger/15 text-danger";
  const where = kind && d.line ? `${TAB_LABEL[kind]} · line ${d.line}${d.column ? `, column ${d.column}` : ""}` : d.file ? `${d.file}${d.line ? ` · line ${d.line}` : ""}` : null;
  return (
    <li className="rounded-lg border border-border" data-testid="diagnostic" data-severity={d.severity} data-file={d.file ?? ""} data-line={d.line ?? ""}>
      <button
        type="button"
        disabled={!canJump}
        onClick={() => canJump && onJump(kind!, d.line!)}
        className={cn("block w-full rounded-t-lg px-2.5 py-2 text-left", canJump && "hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
        title={canJump ? "Go to this line" : undefined}
        data-testid="diagnostic-jump"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded px-1.5 py-0.5 text-xs font-semibold uppercase", sevTone)}>{sevLabel}</span>
          {where && <span className="text-xs font-medium text-foreground">{where}</span>}
        </span>
        <code className="mt-1 block whitespace-pre-wrap break-words font-mono text-xs text-foreground" data-testid="diagnostic-raw">
          {d.raw}
        </code>
      </button>
      {ex && (
        <div className="border-t border-border bg-muted/30 px-2.5 py-2 text-xs" data-testid="diagnostic-explanation" data-kind={ex.kind}>
          <p className="font-semibold text-foreground">{ex.title}</p>
          <p className="mt-0.5 text-muted-foreground">{ex.text}</p>
          <p className="mt-0.5 text-muted-foreground">
            <span className="font-medium text-foreground">Try: </span>
            {ex.fix}
          </p>
          {ex.likelyLine && kind && ex.likelyLine !== d.line && (
            <button type="button" className="mt-1 text-xs font-medium text-brand underline underline-offset-2" onClick={() => onJump(kind, ex.likelyLine!)} data-testid="diagnostic-likely-line">
              Go to line {ex.likelyLine}
            </button>
          )}
          <p className="mt-1 text-[11px] text-muted-foreground/80">Explanation by Semitree; the message above is the compiler&apos;s own.</p>
        </div>
      )}
    </li>
  );
}
