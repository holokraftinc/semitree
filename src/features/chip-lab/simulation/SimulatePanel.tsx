"use client";

/**
 * Simulate bar, test result, output and waveform for the Chip Lab editor.
 *
 * Simulate compiles the Design and Testbench tabs and runs the testbench with Icarus Verilog's vvp (WebAssembly, in
 * a Web Worker). This file only imports types and small helpers: the simulator service is imported on the first
 * Simulate, and the waveform viewer is code-split (React.lazy), so the editor's first paint pays for neither.
 *
 * The result banner says PASS only when every configured check passed (see test-result.ts); finishing the
 * simulation is never enough on its own.
 */
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { place } from "@/features/chip-lab/platform/words";
import { saveBlob } from "../platform/device";
import type { TabFile, TabKind } from "../compiler/compile-files";
import { buildRequest } from "../compiler/compile-files";
import { LICENCES_PATH, PRODUCT } from "../branding";
import { explain } from "../compiler/error-explainer";
import type { RunPhase, SimulationService } from "./simulation-service";
import { SIM_LIMITS } from "./simulation-limits";
import type { RunKeeper } from "../platform/run-keeper";
import type { RuntimeNote, SimulationResult, WaveData } from "./simulation-types";
import type { CheckResult, Verdict } from "./test-result";
import { EXAMPLE_LIST, type SimExample } from "./examples";

const WaveformViewer = lazy(() => import("./WaveformViewer"));

export interface SimulatePanelProps {
  getFiles: () => TabFile[] | null;
  top: string;
  language: "verilog" | "systemverilog" | "vhdl";
  onJump: (kind: TabKind, line: number) => void;
  /** Replace both tabs with an example (undoable). Omit to hide the examples menu. */
  onLoadExample?: (example: SimExample) => void;
  /** Keeps finished runs, where they are kept. */
  keep?: RunKeeper | null;
  /** For tests: a service to use instead of the lazily created one. */
  service?: SimulationService;
  /** Called with each finished run's result (Chip Lab Phase 7 keeps a short summary with the design). */
  onResult?: (result: SimulationResult) => void;
}

const PHASE_TEXT: Record<Exclude<RunPhase, "idle">, string> = {
  loading: "Loading the simulator…",
  preprocessing: "Preprocessing…",
  compiling: "Compiling…",
  elaborating: "Elaborating…",
  simulating: "Simulating…",
  parsing: "Reading the waveform…",
};

let sharedService: Promise<SimulationService> | null = null;
function getService(): Promise<SimulationService> {
  sharedService ??= import("./simulation-service").then((m) => new m.SimulationService());
  return sharedService;
}

interface Shown {
  result: SimulationResult;
  runId: number;
  tabs: Record<string, TabKind>;
  sources: Record<string, string>;
}

const VERDICT_STYLE: Record<Verdict, string> = {
  PASS: "border-success/40 bg-success/10 text-success",
  FAIL: "border-danger/40 bg-danger/10 text-danger",
  INCOMPLETE: "border-warning/40 bg-warning/10 text-warning",
};

export function SimulatePanel({ getFiles, top, language, onJump, onLoadExample, service, onResult, keep }: SimulatePanelProps) {
  const [phase, setPhase] = useState<RunPhase>("idle");
  const [shown, setShown] = useState<Shown | null>(null);
  const [showOutput, setShowOutput] = useState(true);
  const [showWave, setShowWave] = useState(true);
  const svcRef = useRef<SimulationService | null>(service ?? null);
  // The waveform lives in the service; this ref only points at it for rendering.
  const waveRef = useRef<WaveData | null>(null);
  const running = phase !== "idle";

  useEffect(() => () => svcRef.current?.cancel(), []);

  const simulate = useCallback(async () => {
    const files = getFiles();
    if (!files || running) return;
    const built = buildRequest(files, "testbench", top, language === "systemverilog");
    setPhase("loading");
    let svc = svcRef.current;
    if (!svc) {
      try {
        svc = await getService();
      } catch {
        sharedService = null;
        setPhase("idle");
        return;
      }
      svcRef.current = svc;
    }
    const { runId, result } = await svc.run(built.request, setPhase);
    waveRef.current = svc.wave;
    setPhase("idle");
    setShown({ result, runId, tabs: built.tabs, sources: Object.fromEntries(built.request.files.map((f) => [f.name, f.text])) });
    setShowWave(true);
    onResult?.(result);
    if (keep) void keep.simulate(built.request, result, result.vcdBytes ? ((await svc.downloadVcd())?.bytes ?? null) : null);
  }, [getFiles, running, top, language, onResult, keep]);

  const stop = () => svcRef.current?.cancel();

  const download = async () => {
    const got = await svcRef.current?.downloadVcd();
    if (!got) return;
    saveBlob(got.name.endsWith(".vcd") ? got.name : `${got.name}.vcd`, new Blob([new Uint8Array(got.bytes)], { type: "text/plain" }));
  };

  if (language === "vhdl") {
    return (
      <div className="border-t border-border px-3 py-2 text-sm text-muted-foreground" data-testid="simulate-unavailable">
        Simulation is available for Verilog and SystemVerilog designs.
      </div>
    );
  }

  const r = shown?.result;
  const wave = shown ? waveRef.current : null;
  const verdict = r?.verdict;
  const statusText = running
    ? PHASE_TEXT[phase as Exclude<RunPhase, "idle">]
    : !r
      ? `Compiles both tabs and runs the testbench on the ${PRODUCT.simulator}, ${place.runsIn}.`
      : r.outcome === "cancelled"
        ? "Simulation stopped"
        : r.outcome === "compile-failed"
          ? "Didn't compile, so nothing was simulated"
          : r.outcome === "timeout"
            ? "Stopped: took too long"
            : r.outcome === "limit"
              ? "Stopped at a limit"
              : r.outcome === "crashed"
                ? "Simulator stopped unexpectedly"
                : r.outcome === "rejected"
                  ? "Not simulated"
                  : `Simulated to ${simTimeText(r)}`;

  return (
    <section className="border-t border-border" aria-label="Simulator" data-testid="simulate-panel">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Button size="sm" onClick={() => void simulate()} disabled={running} data-testid="simulate-button" onMouseDown={(e) => e.preventDefault()}>
          {running ? "Simulating…" : "Simulate"}
        </Button>
        {running && (
          <Button size="sm" variant="danger" onClick={stop} data-testid="simulate-stop">
            Stop
          </Button>
        )}
        {onLoadExample && !running && (
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <span className="sr-only">Load an example</span>
            <select
              className="h-8 max-w-[11rem] rounded-md border border-border bg-background px-2 text-sm text-foreground"
              value=""
              onChange={(e) => {
                const ex = EXAMPLE_LIST.find((x) => x.id === e.target.value);
                if (ex) onLoadExample(ex);
              }}
              data-testid="simulate-example"
            >
              <option value="">Load an example…</option>
              {EXAMPLE_LIST.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="simulate-status" data-phase={phase} data-outcome={r?.outcome ?? ""}>
          {statusText}
        </span>
      </div>

      {r && !running && (
        <div className="space-y-2 border-t border-border px-3 py-2 text-sm" data-testid="simulate-output">
          {verdict && (
            <div className={cn("rounded-lg border px-3 py-2", VERDICT_STYLE[verdict.verdict])} data-testid="test-result" data-verdict={verdict.verdict}>
              <p className="flex flex-wrap items-baseline gap-2">
                <span className="text-base font-bold tracking-wide">{verdict.verdict}</span>
                <span className="text-sm text-foreground">{verdict.reason}</span>
              </p>
              {verdict.checks.length > 0 && <CheckList checks={verdict.checks} shown={shown!} onJump={onJump} />}
            </div>
          )}

          {r.message && (
            <p className={cn(r.outcome === "cancelled" ? "text-muted-foreground" : "text-danger")} data-testid="simulate-message">
              {r.message}
            </p>
          )}

          {r.outcome === "compile-failed" && r.compile && (
            <ul className="space-y-1" data-testid="simulate-compile-errors">
              {r.compile.diagnostics
                .filter((d) => d.severity === "error" || d.severity === "sorry")
                .slice(0, 8)
                .map((d, i) => {
                  const kind = d.file ? shown!.tabs[d.file] : undefined;
                  const ex = explain(d, d.file ? shown!.sources[d.file] : undefined, r.compile!.diagnostics);
                  return (
                    <li key={i} className="rounded border border-border px-2 py-1">
                      <button type="button" className="block w-full text-left" disabled={!kind || !d.line} onClick={() => kind && d.line && onJump(kind, d.line)}>
                        <code className="block whitespace-pre-wrap font-mono text-xs">{d.raw}</code>
                        {ex && <span className="mt-0.5 block text-xs text-muted-foreground">{ex.title}. {ex.fix}</span>}
                      </button>
                    </li>
                  );
                })}
            </ul>
          )}

          {r.notes.length > 0 && <NoteList notes={r.notes} shown={shown!} onJump={onJump} />}

          {(r.stdout || r.outcome === "completed" || r.outcome === "limit") && (
            <div>
              <button type="button" className="text-xs font-medium text-muted-foreground underline underline-offset-2" onClick={() => setShowOutput((v) => !v)} aria-expanded={showOutput} data-testid="simulate-output-toggle">
                {showOutput ? "Hide" : "Show"} simulation output
              </button>
              {showOutput && (
                <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-muted/60 p-2 font-mono text-xs" data-testid="simulate-stdout">
                  {r.stdout || "(nothing printed)"}
                  {r.stdoutCut && `\n[Semitree: only the first ${SIM_LIMITS.keptStdoutChars.toLocaleString("en")} characters are shown]`}
                </pre>
              )}
            </div>
          )}

          {wave && (
            <div>
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <button type="button" className="text-xs font-medium text-muted-foreground underline underline-offset-2" onClick={() => setShowWave((v) => !v)} aria-expanded={showWave} data-testid="simulate-wave-toggle">
                  {showWave ? "Hide" : "Show"} waveform
                </button>
                <span className="text-xs text-muted-foreground">
                  {wave.signals.length} signals · {wave.changeCount.toLocaleString("en")} changes · {r.vcdName}
                </span>
                <Button size="sm" variant="ghost" className="ml-auto h-7" onClick={() => void download()} data-testid="simulate-download-vcd">
                  Download VCD
                </Button>
              </div>
              {showWave && (
                <Suspense fallback={<p className="text-xs text-muted-foreground">Loading the waveform viewer…</p>}>
                  <WaveformViewer wave={wave} runId={shown!.runId} />
                </Suspense>
              )}
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            {PRODUCT.simulator}, {place.runsIn} · {Math.max(1, Math.round(r.durationMs))} ms · limits: {SIM_LIMITS.runTimeoutMs / 1000} s,{" "}
            {SIM_LIMITS.maxValueChanges.toLocaleString("en")} signal changes, {SIM_LIMITS.maxMemoryBytes / 1024 / 1024} MB ·{" "}
            <a className="underline underline-offset-2" href={LICENCES_PATH} target="_blank" rel="noopener">
              licences
            </a>
          </p>
        </div>
      )}
    </section>
  );
}

function simTimeText(r: SimulationResult): string {
  if (r.simTime === null || !r.precisionSeconds) return "the end";
  const s = Number(r.simTime) * r.precisionSeconds;
  for (const [u, f] of [["s", 1], ["ms", 1e-3], ["µs", 1e-6], ["ns", 1e-9], ["ps", 1e-12], ["fs", 1e-15]] as const) {
    if (s >= f || u === "fs") return `${+(s / f).toPrecision(6)} ${u}`;
  }
  return `${s} s`;
}

function where(file: string | undefined, line: number | undefined, shown: Shown): { kind?: TabKind; text?: string } {
  if (!file || !line) return {};
  const kind = shown.tabs[file];
  return { kind, text: kind ? `${kind === "design" ? "Design" : "Testbench"} · line ${line}` : `${file}:${line}` };
}

function CheckList({ checks, shown, onJump }: { checks: CheckResult[]; shown: Shown; onJump: SimulatePanelProps["onJump"] }) {
  const [all, setAll] = useState(false);
  // Failures and unevaluated checks first.
  const ordered = [...checks].sort((a, b) => rank(a) - rank(b));
  const list = all ? ordered : ordered.slice(0, 8);
  return (
    <div className="mt-2">
      <ul className="space-y-1 text-xs text-foreground" data-testid="check-list">
        {list.map((c, i) => {
          const w = where(c.file, c.line, shown);
          return (
            <li key={i} className="flex items-start gap-2" data-testid="check" data-status={c.status} data-source={c.source}>
              <span className={cn("mt-px w-12 shrink-0 rounded px-1 text-center text-[10px] font-semibold uppercase", c.status === "pass" ? "bg-success/15 text-success" : c.status === "fail" ? "bg-danger/15 text-danger" : "bg-warning/15 text-warning")}>
                {c.status === "error" ? "can't" : c.status}
              </span>
              <span className="min-w-0">
                <code className="break-words font-mono">{c.label}</code>
                {c.detail && c.detail !== c.label && <span className="block text-muted-foreground">{c.detail}</span>}
                {w.kind && (
                  <button type="button" className="text-brand underline underline-offset-2" onClick={() => onJump(w.kind!, c.line!)}>
                    {w.text}
                  </button>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {checks.length > 8 && (
        <button type="button" className="mt-1 text-xs text-muted-foreground underline" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${checks.length} checks`}
        </button>
      )}
    </div>
  );
}

const rank = (c: CheckResult) => (c.status === "fail" ? 0 : c.status === "error" ? 1 : 2);

function NoteList({ notes, shown, onJump }: { notes: RuntimeNote[]; shown: Shown; onJump: SimulatePanelProps["onJump"] }) {
  return (
    <ul className="space-y-1.5" data-testid="runtime-notes">
      {notes.map((n, i) => {
        const w = where(n.file, n.line, shown);
        return (
          <li key={i} className="rounded-lg border border-border bg-muted/30 px-2.5 py-1.5 text-xs" data-testid="runtime-note" data-level={n.level}>
            <p className={cn("font-semibold", n.level === "error" ? "text-danger" : n.level === "warning" ? "text-warning" : "text-foreground")}>{n.title}</p>
            {n.raw && <code className="mt-0.5 block whitespace-pre-wrap break-words font-mono text-foreground">{n.raw}</code>}
            <p className="mt-0.5 text-muted-foreground">{n.text}</p>
            {w.kind && (
              <button type="button" className="mt-0.5 text-brand underline underline-offset-2" onClick={() => onJump(w.kind!, n.line!)}>
                Go to {w.text}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
