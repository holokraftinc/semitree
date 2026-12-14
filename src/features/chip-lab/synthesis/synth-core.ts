/**
 * Runs the synthesis flow with a given `runYosys` (the YoWASP API) and turns what Yosys printed and wrote into a
 * SynthesisResult. Shared by the Web Worker and the Node tests, which run the same real Yosys WebAssembly.
 *
 * "success" requires all of: Yosys exited normally, reported no ERROR, and wrote the netlist.
 */
import { computeStatistics, yosysCellCount } from "./statistics";
import { NetlistError, parseNetlist } from "./netlist-parser";
import { parseDiagnostics, stripAnsi } from "./synthesis-diagnostics";
import { SYNTHESIS_LIMITS } from "./synthesis-limits";
import { buildScript, displayScript, NETLIST_FILE, PRE_ABC_FILE, PRE_OPT_FILE, STAT_FILE, STEP_MARKER, validateSynthesisRequest } from "./yosys-flow";
import { YOSYS_LABEL, type SynthesisRequest, type SynthesisResult, type SynthStage, type SynthStep } from "./synthesis-types";

export type Tree = { [name: string]: Tree | string | Uint8Array };
export interface RunOptions {
  stdout?: ((bytes: Uint8Array | null) => void) | null;
  stderr?: ((bytes: Uint8Array | null) => void) | null;
  decodeASCII?: boolean;
  fetchProgress?: (e: { totalLength: number; doneLength: number }) => void;
}
export type RunYosys = (args?: string[], files?: Tree, options?: RunOptions) => Promise<Tree> | Tree | undefined;

export const SCRIPT_FILE = "semitree_synth.ys";

const STEP_STAGE: Partial<Record<SynthStep, SynthStage>> = { reading: "elaborate", elaborating: "elaborate", reporting: "report" };

class LogCapture {
  private parts: string[] = [];
  private size = 0;
  truncated = false;
  private pending = "";
  constructor(private onLine: (line: string) => void) {}
  push(text: string) {
    // Lines are scanned for step markers whether or not the log is still being kept.
    const all = this.pending + text;
    const lines = all.split("\n");
    this.pending = lines.pop() ?? "";
    for (const l of lines) this.onLine(l);
    if (this.truncated) return;
    if (this.size + text.length > SYNTHESIS_LIMITS.maxLogChars) {
      this.parts.push(text.slice(0, Math.max(0, SYNTHESIS_LIMITS.maxLogChars - this.size)));
      this.parts.push(`\n[Semitree: log cut at ${SYNTHESIS_LIMITS.maxLogChars.toLocaleString("en")} characters]\n`);
      this.truncated = true;
      return;
    }
    this.parts.push(text);
    this.size += text.length;
  }
  finish(): string {
    if (this.pending) this.onLine(this.pending);
    this.pending = "";
    return this.parts.join("");
  }
}

const textOf = (v: Tree[string] | undefined): string | null =>
  typeof v === "string" ? v : v instanceof Uint8Array ? new TextDecoder().decode(v) : null;

export interface RunFlowOptions {
  onStep?(step: SynthStep): void;
}

export async function runFlow(runYosys: RunYosys, req: SynthesisRequest, opts: RunFlowOptions = {}): Promise<SynthesisResult> {
  const started = Date.now();
  const script = displayScript(req);
  const base: Omit<SynthesisResult, "outcome" | "stage"> = { exitCode: null, log: "", logTruncated: false, diagnostics: [], netlistJson: null, preAbcNetlistJson: null, preOptNetlistJson: null, statistics: null, script, durationMs: 0, loadMs: 0, assetSource: null, tool: YOSYS_LABEL };
  const refused = validateSynthesisRequest(req);
  if (refused) return { ...base, outcome: "rejected", stage: "validate", message: refused };

  let stage: SynthStage = "elaborate";
  const cap = new LogCapture((rawLine) => {
    const line = stripAnsi(rawLine);
    const i = line.indexOf(STEP_MARKER);
    if (i < 0) return;
    const step = line.slice(i + STEP_MARKER.length).trim() as SynthStep;
    stage = STEP_STAGE[step] ?? "synthesize";
    opts.onStep?.(step);
  });
  const outDec = new TextDecoder();
  const errDec = new TextDecoder();
  const files: Tree = { [SCRIPT_FILE]: buildScript(req) };
  for (const f of req.files) files[f.name] = f.text;

  let exitCode = 0;
  let outFiles: Tree | undefined;
  let crash: string | null = null;
  try {
    outFiles = (await runYosys(["-s", SCRIPT_FILE], files, {
      stdout: (b) => b && cap.push(outDec.decode(b, { stream: true })),
      stderr: (b) => b && cap.push(errDec.decode(b, { stream: true })),
    })) as Tree | undefined;
  } catch (e) {
    const err = e as { code?: unknown; files?: Tree };
    if (typeof err?.code === "number") {
      exitCode = err.code;
      outFiles = err.files;
    } else {
      crash = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    }
  }
  // The progress markers (and the echo of their `log` commands) are ours, not Yosys's: drop them from the log shown.
  const log = stripAnsi(cap.finish())
    .split("\n")
    .filter((l) => !l.includes(STEP_MARKER))
    .join("\n");
  const diagnostics = parseDiagnostics(log);
  const durationMs = Date.now() - started;
  const common = { ...base, exitCode: crash ? null : exitCode, log, logTruncated: cap.truncated, diagnostics, durationMs };

  if (crash) {
    return {
      ...common,
      outcome: "crashed",
      stage,
      message: "Synthesis stopped unexpectedly (it may have run out of memory). The design was not synthesized. Try again, or try a smaller design.",
      log: log + (log.endsWith("\n") || !log ? "" : "\n") + `[Semitree: ${crash}]\n`,
    };
  }
  const netlistJson = outFiles ? textOf(outFiles[NETLIST_FILE]) : null;
  const hasError = diagnostics.some((d) => d.severity === "error");
  if (exitCode !== 0 || hasError || !netlistJson) {
    return {
      ...common,
      outcome: "failed",
      stage,
      message: hasError ? undefined : exitCode !== 0 ? `Synthesis stopped with exit code ${exitCode}. See the log for details.` : "Synthesis finished but didn't write a netlist. See the log for details.",
    };
  }
  if (netlistJson.length > SYNTHESIS_LIMITS.maxNetlistChars) {
    return {
      ...common,
      outcome: "rejected",
      stage: "report",
      message: `Synthesis worked, but the netlist is too large to show here (${(netlistJson.length / 1e6).toFixed(1)} MB, limit ${SYNTHESIS_LIMITS.maxNetlistChars / 1e6} MB). Try a smaller design.`,
    };
  }
  try {
    const parsed = parseNetlist(netlistJson, req.top);
    const statistics = computeStatistics(parsed, yosysCellCount(outFiles ? textOf(outFiles[STAT_FILE]) : null, parsed.top));
    // Only for tracing gates back to source lines in the diagram; left out (tracing off) when too large.
    const snapshot = (name: string) => {
      const t = outFiles ? textOf(outFiles[name]) : null;
      return t && t.length <= SYNTHESIS_LIMITS.maxNetlistChars ? t : null;
    };
    return { ...common, outcome: "success", stage: "report", netlistJson, preAbcNetlistJson: snapshot(PRE_ABC_FILE), preOptNetlistJson: snapshot(PRE_OPT_FILE), statistics };
  } catch (e) {
    return { ...common, outcome: "failed", stage: "report", message: e instanceof NetlistError ? e.message : "The netlist couldn't be read." };
  }
}
