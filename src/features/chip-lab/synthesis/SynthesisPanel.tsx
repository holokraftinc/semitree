"use client";

/**
 * Synthesize bar and results for the Chip Lab editor.
 *
 * Synthesis (Yosys as WebAssembly, in its own Web Worker) is loaded the first time Synthesize is pressed: this file
 * imports only types and small helpers, so the editor never downloads Yosys unless asked.
 *
 * Synthesis is not simulation: it reads only the Design tab and builds a generic gate-level netlist. The counts
 * shown are of Yosys's technology-independent cells, and the panel says so; they are not Sky130 (or any real
 * library) cells, and not fabricated-silicon counts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { place } from "@/features/chip-lab/platform/words";
import type { TabFile, TabKind } from "../compiler/compile-files";
import { moduleNames } from "../compiler/compile-files";
import type { SynthPhase, YosysService } from "./yosys-service";
import { SYNTHESIS_LIMITS } from "./synthesis-limits";
import { countDiagnostics } from "./synthesis-diagnostics";
import { explainSynth } from "./synthesis-explainer";
import { buildSynthesisRequest } from "./synthesis-files";
import { flowSteps } from "./yosys-flow";
import type { EditorProbe } from "../diagram/editor-crossprobe";
import type { RunKeeper, SynthesisShown } from "../platform/run-keeper";
import type { RunListRow } from "../workspace/run-history";
import { LICENCES_PATH, PRODUCT } from "../branding";
import { type CellClass, type SynthDiagnostic, type SynthStep } from "./synthesis-types";

export interface SynthesisPanelProps {
  getFiles: () => TabFile[] | null;
  top: string;
  language: "verilog" | "systemverilog" | "vhdl";
  onJump: (kind: TabKind, line: number) => void;
  /** For tests: a service to use instead of the lazily created one. */
  service?: YosysService;
  /** Editor hooks for source <-> gate cross-probing in the gate diagram. */
  probe?: EditorProbe;
  /** Keeps results and opens earlier ones, where they are kept. */
  keep?: RunKeeper | null;
}

/** The gate diagram (and the worker with ELK it creates) loads only when the learner opens it. */
const GateDiagram = dynamic(() => import("../diagram/GateDiagram"), {
  ssr: false,
  loading: () => (
    <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground" data-testid="gd-loading-module">
      Loading the diagram…
    </p>
  ),
});

const STEP_TEXT: Record<SynthStep, string> = {
  loading: `Loading the ${PRODUCT.synthesis}…`,
  reading: "Reading the Verilog…",
  elaborating: "Elaborating from the top module…",
  processes: "Lowering always blocks…",
  flattening: "Flattening…",
  checking: "Checking the design…",
  optimizing: "Optimising…",
  fsm: "Looking for state machines…",
  arithmetic: "Optimising arithmetic…",
  memories: "Mapping memories…",
  techmap: "Mapping to generic cells…",
  gates: "Optimising gates (ABC)…",
  cleanup: "Cleaning up…",
  reporting: "Counting cells…",
};

const CLASS_LABEL: Record<CellClass, string> = { combinational: "Combinational", sequential: "Sequential", other: "Other" };
const CLASS_TONE: Record<CellClass, string> = {
  combinational: "bg-brand/10 text-brand",
  sequential: "bg-warning/15 text-warning",
  other: "bg-muted text-muted-foreground",
};

let sharedService: Promise<YosysService> | null = null;
function getService(): Promise<YosysService> {
  sharedService ??= import("./yosys-service").then((m) => new m.YosysService());
  return sharedService;
}

const when = (at: string) => new Date(at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

type Shown = SynthesisShown & {
  /** When an earlier result was made, if this is one. */
  from?: string;
};

export function SynthesisPanel({ getFiles, top, language, onJump, service, probe, keep }: SynthesisPanelProps) {
  const [diagramOpen, setDiagramOpen] = useState(false);
  const [phase, setPhase] = useState<SynthPhase>({ step: "idle" });
  const [shown, setShown] = useState<Shown | null>(null);
  const [chosenTop, setChosenTop] = useState<string>("");
  const [view, setView] = useState<"none" | "log" | "script" | "cells">("none");
  const svcRef = useRef<YosysService | null>(service ?? null);
  const running = phase.step !== "idle";
  const [modules, setModules] = useState<string[]>([]);
  /** Modules declared in the Design tab, re-read when the learner comes to this panel (not on every keystroke). */
  const refreshModules = useCallback(() => {
    const files = getFiles();
    if (!files) return;
    const next = files.filter((f) => f.kind === "design").flatMap((f) => moduleNames(f.text));
    setModules((prev) => (prev.join(",") === next.join(",") ? prev : next));
  }, [getFiles]);
  useEffect(() => refreshModules(), [refreshModules]);
  const topModule = chosenTop && modules.includes(chosenTop) ? chosenTop : modules.includes(top) ? top : modules[0] ?? top;

  useEffect(() => () => svcRef.current?.cancel(), []);

  const [earlier, setEarlier] = useState<RunListRow[]>([]);
  const [earlierNote, setEarlierNote] = useState<string | null>(null);
  const listEarlier = useCallback(() => void keep?.listSynthesis().then(setEarlier), [keep]);
  useEffect(() => listEarlier(), [listEarlier]);
  const openEarlier = async (run: RunListRow) => {
    const got = await keep?.openSynthesis(run);
    setEarlierNote(got ? null : "That result can't be read any more.");
    if (!got) return;
    setView("none");
    setShown({ ...got, from: run.created_at });
  };

  const synthesize = useCallback(async () => {
    const files = getFiles();
    if (!files || running) return;
    const built = buildSynthesisRequest(files, topModule, language === "systemverilog");
    const designText = files.filter((f) => f.kind === "design").map((f) => f.text).join("\n");
    const designFile = built.request.files[0]?.name ?? "";
    setModules(built.modules);
    setView("none");
    setPhase({ step: "loading" });
    let svc = svcRef.current;
    if (!svc) {
      try {
        svc = await getService();
      } catch {
        sharedService = null;
        setPhase({ step: "idle" });
        setShown({
          result: { outcome: "crashed", stage: "load", exitCode: null, log: "", logTruncated: false, diagnostics: [], netlistJson: null, statistics: null, script: "", message: `Couldn't load synthesis. ${place.check}`, durationMs: 0, loadMs: 0, assetSource: null, tool: PRODUCT.synthesis },
          tabs: built.tabs,
          top: built.request.top,
          designText,
          designFile,
        });
        return;
      }
      svcRef.current = svc;
    }
    const result = await svc.synthesize(built.request, { onPhase: setPhase });
    setPhase({ step: "idle" });
    const now = { result, tabs: built.tabs, top: built.request.top, designText, designFile };
    setShown(now);
    void keep?.synthesis(built.request, now).then(listEarlier);
    if (result.outcome === "failed" && result.diagnostics.length === 0) setView("log");
  }, [getFiles, running, topModule, language, keep, listEarlier]);

  const cancel = () => svcRef.current?.cancel();

  const netlistUrl = useMemo(() => (shown?.result.netlistJson ? URL.createObjectURL(new Blob([shown.result.netlistJson], { type: "application/json" })) : null), [shown]);
  useEffect(() => () => void (netlistUrl && URL.revokeObjectURL(netlistUrl)), [netlistUrl]);

  if (language === "vhdl") {
    return (
      <div className="border-t border-border px-3 py-2 text-sm text-muted-foreground" data-testid="synth-unavailable">
        Synthesis is available for Verilog and SystemVerilog designs.
      </div>
    );
  }

  const r = shown?.result;
  const s = r?.statistics;
  const counts = r ? countDiagnostics(r.diagnostics) : { errors: 0, warnings: 0 };
  const headline = !r
    ? null
    : r.outcome === "success"
      ? `Synthesized ${shown!.top}${counts.warnings ? ` with ${counts.warnings} warning${counts.warnings === 1 ? "" : "s"}` : ""}`
      : r.outcome === "failed"
        ? `Synthesis failed${counts.errors ? `: ${counts.errors} error${counts.errors === 1 ? "" : "s"}` : ""}`
        : r.outcome === "cancelled"
          ? "Synthesis cancelled"
          : r.outcome === "timeout"
            ? "Synthesis stopped: took too long"
            : r.outcome === "rejected"
              ? "Not synthesized"
              : "Synthesis stopped unexpectedly";
  const tone = !r ? "" : r.outcome === "success" ? (counts.warnings ? "text-warning" : "text-success") : r.outcome === "cancelled" ? "text-muted-foreground" : "text-danger";
  const load = phase.step === "loading" ? phase.load : undefined;
  const status = running
    ? load && load.totalBytes
      ? `${STEP_TEXT.loading.replace("…", "")}: ${mb(load.loadedBytes)} of ${mb(load.totalBytes)}`
      : STEP_TEXT[phase.step as SynthStep]
    : null;

  return (
    <section className="border-t border-border" aria-label="Synthesis" data-testid="synth-panel" onPointerEnter={refreshModules} onFocusCapture={refreshModules}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <Button size="sm" variant="outline" onClick={() => void synthesize()} disabled={running} data-testid="synth-button" onMouseDown={(e) => e.preventDefault()}>
          {running ? "Synthesizing…" : "Synthesize"}
        </Button>
        {running && (
          <Button size="sm" variant="ghost" onClick={cancel} data-testid="synth-cancel">
            Cancel
          </Button>
        )}
        {modules.length > 1 && (
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <span className="sr-only sm:not-sr-only">Top module</span>
            <select className="h-8 rounded-md border border-border bg-background px-2 text-sm text-foreground" value={topModule} disabled={running} onChange={(e) => setChosenTop(e.target.value)} data-testid="synth-top">
              {modules.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="synth-status" data-step={phase.step} data-outcome={r?.outcome ?? ""}>
          {running ? status : headline ? <span className={cn("font-medium", tone)}>{headline}</span> : `Builds a generic gate-level netlist of the Design tab with the ${PRODUCT.synthesis}, ${place.runsIn}.`}
        </span>
        {running && load && load.totalBytes > 0 && (
          <span className="h-1.5 w-24 overflow-hidden rounded bg-muted" aria-hidden>
            <span className="block h-full bg-brand transition-[width]" style={{ width: `${Math.min(100, (100 * load.loadedBytes) / load.totalBytes)}%` }} />
          </span>
        )}
        {r && !running && (
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setShown(null)} data-testid="synth-clear">
            Clear
          </Button>
        )}
      </div>

      {r && !running && (
        <div className="max-h-[50vh] overflow-y-auto border-t border-border px-3 py-2 text-sm" data-testid="synth-output">
          {shown!.from && (
            <p className="mb-2 text-xs text-muted-foreground" data-testid="synth-from">
              An earlier result, from {when(shown!.from)}. The code may have changed since.
            </p>
          )}
          {r.message && (
            <p className={cn("mb-2", r.outcome === "cancelled" ? "text-muted-foreground" : "text-danger")} data-testid="synth-message">
              {r.message}
            </p>
          )}

          {s && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="synth-summary">
                <Stat label="Logic gates" value={s.gates} testid="synth-gates" />
                <Stat label="Flip-flops" value={s.flipFlops} testid="synth-ffs" />
                {s.latches > 0 ? <Stat label="Latches" value={s.latches} testid="synth-latches" warn /> : <Stat label="Total cells" value={s.totalCells} testid="synth-total" />}
                <Stat label="Ports (in / out bits)" value={`${s.inputBits} / ${s.outputBits}`} testid="synth-portbits" />
              </div>
              <p className="mt-2 rounded-md bg-muted/50 px-2 py-1.5 text-xs text-muted-foreground" data-testid="synth-disclaimer">
                Technology-independent netlist: these are generic gates and flip-flops, not cells of a real foundry standard-cell library, and not a count of cells on a fabricated chip. A real flow maps to a library&apos;s own cells, sizes them and adds buffers and clock trees.
              </p>

              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Cells by type</h4>
                  <table className="mt-1 w-full text-xs" data-testid="synth-cell-table">
                    <tbody>
                      {s.byType.map((t) => (
                        <tr key={t.type} className="border-b border-border/60 last:border-0" data-testid="synth-cell-row" data-type={t.type} data-class={t.cls} data-count={t.count}>
                          <td className="py-1 pr-2">
                            <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase", CLASS_TONE[t.cls])}>{CLASS_LABEL[t.cls]}</span>
                          </td>
                          <td className="py-1 pr-2 text-foreground">
                            {t.label} <code className="text-muted-foreground">{t.type}</code>
                          </td>
                          <td className="py-1 text-right font-mono tabular-nums text-foreground">{t.count}</td>
                        </tr>
                      ))}
                      {s.byType.length === 0 && (
                        <tr>
                          <td className="py-1 text-muted-foreground">No cells: the design has no logic (outputs are constants or wired straight to inputs).</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  <p className="mt-1 text-[11px] text-muted-foreground" data-testid="synth-class-totals">
                    {s.combinational} combinational · {s.sequential} sequential · {s.other} other · {s.wires} wires ({s.wireBits} bits)
                    {s.yosysCellCount !== null && s.yosysCellCount !== s.totalCells ? ` · the engine counted ${s.yosysCellCount}` : ""}
                  </p>
                </div>
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Ports of {s.top}</h4>
                  <table className="mt-1 w-full text-xs" data-testid="synth-ports">
                    <tbody>
                      {s.ports.map((p) => (
                        <tr key={p.name} className="border-b border-border/60 last:border-0" data-testid="synth-port" data-name={p.name} data-direction={p.direction} data-width={p.width}>
                          <td className="py-1 pr-2 text-muted-foreground">{p.direction}</td>
                          <td className="py-1 pr-2 font-mono text-foreground">{p.name}</td>
                          <td className="py-1 text-right text-muted-foreground">{p.width === 1 ? "1 bit" : `${p.width} bits`}</td>
                        </tr>
                      ))}
                      {s.ports.length === 0 && (
                        <tr>
                          <td className="py-1 text-muted-foreground">No ports. A module without ports is usually a testbench; synthesize the design module instead.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {r.diagnostics.length > 0 && (
            <ul className="mt-3 space-y-2" data-testid="synth-diagnostics">
              {r.diagnostics.map((d, i) => (
                <SynthDiagnosticItem key={i} d={d} tabs={shown!.tabs} onJump={onJump} />
              ))}
            </ul>
          )}

          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs">
            {r.log && (
              <button type="button" className="text-muted-foreground underline underline-offset-2" onClick={() => setView((v) => (v === "log" ? "none" : "log"))} aria-expanded={view === "log"} data-testid="synth-log-toggle">
                {view === "log" ? "Hide" : "Show"} synthesis log
              </button>
            )}
            {r.script && (
              <button type="button" className="text-muted-foreground underline underline-offset-2" onClick={() => setView((v) => (v === "script" ? "none" : "script"))} aria-expanded={view === "script"} data-testid="synth-script-toggle">
                {view === "script" ? "Hide" : "Show"} the synthesis flow
              </button>
            )}
            {s && s.cells.length > 0 && (
              <button type="button" className="text-muted-foreground underline underline-offset-2" onClick={() => setView((v) => (v === "cells" ? "none" : "cells"))} aria-expanded={view === "cells"} data-testid="synth-cells-toggle">
                {view === "cells" ? "Hide" : "Show"} every cell
              </button>
            )}
            {netlistUrl && (
              <a className="text-muted-foreground underline underline-offset-2" href={netlistUrl} download={`${shown!.top}.netlist.json`} data-testid="synth-netlist-download">
                Download JSON netlist
              </a>
            )}
          </div>
          {view === "log" && (
            <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-muted/60 p-2 font-mono text-xs" data-testid="synth-log">
              {r.log}
            </pre>
          )}
          {view === "script" && <FlowView top={shown!.top} files={Object.keys(shown!.tabs)} systemVerilog={language === "systemverilog"} />}
          {view === "cells" && s && (
            <div className="mt-1 max-h-72 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-xs" data-testid="synth-cells">
              {s.cells.map((c) => (
                <div key={c.name} className="flex gap-2">
                  <span className="text-foreground">{c.type}</span>
                  <span className="truncate text-muted-foreground">{c.src ?? c.name}</span>
                </div>
              ))}
              {s.cellsTruncated && <p className="mt-1 text-muted-foreground">Showing the first {SYNTHESIS_LIMITS.maxCellsListed.toLocaleString("en")} cells; the counts above include all of them.</p>}
            </div>
          )}

          <p className="mt-2 text-xs text-muted-foreground" data-testid="synth-footer" data-asset-source={r.assetSource ?? ""} data-load-ms={r.loadMs} data-duration-ms={r.durationMs}>
            {PRODUCT.synthesis}, {place.runsIn} · {Math.max(1, Math.round(r.durationMs))} ms
            {r.loadMs > 0 ? ` (+ ${(r.loadMs / 1000).toFixed(1)} s loading${place.offline ? "" : r.assetSource === "cache" ? " from this browser's cache" : r.assetSource === "network" ? ", downloaded" : ""})` : ""} · limit {SYNTHESIS_LIMITS.synthTimeoutMs / 1000} s ·{" "}
            <a className="underline underline-offset-2" href={LICENCES_PATH} target="_blank" rel="noopener">
              licences
            </a>
          </p>
        </div>
      )}

      {keep && earlier.length > 0 && !running && (
        <details className="border-t border-border px-3 py-1.5 text-xs" data-testid="synth-earlier">
          <summary className="cursor-pointer text-muted-foreground">Kept results ({earlier.length})</summary>
          {earlierNote && <p className="mt-1 text-danger">{earlierNote}</p>}
          <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
            {earlier.map((e) => {
              const n = (e.summary ?? {}) as { gates?: number; flipFlops?: number };
              return (
                <li key={e.id} className="flex flex-wrap items-center gap-x-3" data-testid="synth-earlier-run">
                  <span className="text-foreground">{when(e.created_at)}</span>
                  <span className="font-mono">{e.top_module}</span>
                  <span className="text-muted-foreground">{e.status === "success" ? `${n.gates} gates, ${n.flipFlops} flip-flops` : `not synthesized (${e.status})`}</span>
                  <button type="button" className="ml-auto text-brand underline underline-offset-2" onClick={() => void openEarlier(e)} data-testid="synth-earlier-open">
                    Open
                  </button>
                  <button type="button" className="text-muted-foreground underline underline-offset-2" onClick={() => void keep.remove(e).then((bad) => (setEarlierNote(bad), listEarlier()))} data-testid="synth-earlier-delete">
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {/* Phase 6: the gate diagram, drawn from this netlist. Another view of the result, never the only one. */}
      {r && !running && r.outcome === "success" && r.netlistJson && s && (
        <div data-testid="gd-toggle-bar">
          {!diagramOpen ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
              <Button size="sm" variant="outline" onClick={() => setDiagramOpen(true)} data-testid="gd-open">
                Show gate diagram
              </Button>
              <span className="text-xs text-muted-foreground">See the netlist as gates and flip-flops, and link them to your code.</span>
            </div>
          ) : (
            <>
              <GateDiagram
                netlistJson={r.netlistJson}
                preAbcNetlistJson={r.preAbcNetlistJson ?? null}
                preOptNetlistJson={r.preOptNetlistJson ?? null}
                top={shown!.top}
                designFile={shown!.designFile}
                synthesizedText={shown!.designText}
                statistics={s}
                probe={probe}
              />
              <div className="border-t border-border px-3 py-1.5">
                <button type="button" className="text-xs text-muted-foreground underline underline-offset-2" onClick={() => setDiagramOpen(false)} data-testid="gd-close">
                  Hide gate diagram
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, testid, warn }: { label: string; value: number | string; testid: string; warn?: boolean }) {
  return (
    <div className={cn("rounded-lg border border-border px-2.5 py-1.5", warn && "border-warning/50")}>
      <div className={cn("font-mono text-lg font-semibold tabular-nums", warn ? "text-warning" : "text-foreground")} data-testid={testid}>
        {value}
      </div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
    </div>
  );
}

function FlowView({ top, files, systemVerilog }: { top: string; files: string[]; systemVerilog: boolean }) {
  const steps = flowSteps({ files: files.map((name) => ({ name, text: "" })), top, systemVerilog });
  return (
    <ol className="mt-1 max-h-72 list-decimal space-y-1.5 overflow-auto rounded-md bg-muted/40 p-2 pl-6 text-xs" data-testid="synth-script">
      {steps.map((st) => (
        <li key={st.step}>
          <span className="font-medium text-foreground">{st.title}.</span> <span className="text-muted-foreground">{st.explain}</span>
          <code className="mt-0.5 block whitespace-pre-wrap font-mono text-[11px] text-foreground">{st.commands.join("\n")}</code>
        </li>
      ))}
    </ol>
  );
}

function SynthDiagnosticItem({ d, tabs, onJump }: { d: SynthDiagnostic; tabs: Record<string, TabKind>; onJump: SynthesisPanelProps["onJump"] }) {
  const kind = d.file ? tabs[d.file] : undefined;
  const canJump = !!kind && !!d.line;
  const ex = explainSynth(d);
  return (
    <li className="rounded-lg border border-border" data-testid="synth-diagnostic" data-severity={d.severity} data-line={d.line ?? ""}>
      <button
        type="button"
        disabled={!canJump}
        onClick={() => canJump && onJump(kind!, d.line!)}
        className={cn("block w-full rounded-t-lg px-2.5 py-2 text-left", canJump && "hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
        title={canJump ? "Go to this line" : undefined}
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded px-1.5 py-0.5 text-xs font-semibold uppercase", d.severity === "warning" ? "bg-warning/15 text-warning" : "bg-danger/15 text-danger")}>{d.severity}</span>
          {canJump && <span className="text-xs font-medium text-foreground">Design · line {d.line}</span>}
        </span>
        <code className="mt-1 block whitespace-pre-wrap break-words font-mono text-xs text-foreground" data-testid="synth-diagnostic-raw">
          {d.raw}
        </code>
      </button>
      {ex && (
        <div className="border-t border-border bg-muted/30 px-2.5 py-2 text-xs" data-testid="synth-diagnostic-explanation" data-kind={ex.kind}>
          <p className="font-semibold text-foreground">{ex.title}</p>
          <p className="mt-0.5 text-muted-foreground">{ex.text}</p>
          <p className="mt-0.5 text-muted-foreground">
            <span className="font-medium text-foreground">Try: </span>
            {ex.fix}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground/80">Explanation by Semitree; the message above is the {PRODUCT.synthesis}&apos;s own.</p>
        </div>
      )}
    </li>
  );
}
