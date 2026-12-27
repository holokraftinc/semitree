/**
 * The simulation pipeline, without worker plumbing, so it can be tested in Node with the same WebAssembly modules.
 *
 *   1. Compile with the Phase 3 pipeline (ivlpp + ivl), keeping the vvp program.
 *   2. Add the simulated-time watchdog to the program (simulation-limits.ts).
 *   3. Run vvp on an in-memory filesystem with output, waveform and memory hooks that stop it at a limit.
 *   4. Parse the VCD it wrote into typed arrays (vcd-parser.ts).
 *   5. Evaluate the checks and decide PASS / FAIL / INCOMPLETE (test-result.ts).
 *
 * The wall-clock limit and Cancel are the page's job (it terminates the worker); see simulation-service.ts.
 */
import { compileWith, validateRequest, type EmscriptenModule, type ModuleOptions, type Toolchain } from "../compiler/compile-core";
import type { CompileResult } from "../compiler/compiler-types";
import { runtimeNotes } from "./runtime-notes";
import { LimitHit, SIM_LIMITS, TIME_LIMIT_MARKER, addWatchdog, capMemory, programPrecision, type LimitKind } from "./simulation-limits";
import type { EndReason, SimPhase, SimulationRequest, SimulationResult, WaveData } from "./simulation-types";
import { checksFromOutput, decideVerdict, evaluateExpectations, noRunVerdict, parseExpectations, type CheckResult } from "./test-result";
import { parseVcd } from "./vcd-parser";

export type VvpFactory = (options: ModuleOptions, adjustImports?: (imports: WebAssembly.Imports) => void) => Promise<EmscriptenModule>;

export interface SimToolchain extends Toolchain {
  vvp: VvpFactory;
}

export interface SimLimits {
  maxSimSteps: bigint;
  maxChosenSimSteps: bigint;
  maxValueChanges: number;
  maxVcdBytes: number;
  maxStdoutChars: number;
  keptStdoutChars: number;
  maxMemoryBytes: number;
  maxSignals: number;
}

export interface SimulateHooks {
  onProgress?(phase: SimPhase): void;
  /** Each line the simulation prints, at once (it runs synchronously, so nothing else can be read until it ends). */
  onOutput?(stream: "stdout" | "stderr", line: string): void;
  now?(): number;
  /** Override limits (tests). */
  limits?: Partial<SimLimits>;
}

export interface SimulateOutput {
  result: SimulationResult;
  wave: WaveData | null;
  vcd: { name: string; bytes: Uint8Array } | null;
}

const WORK = "/work";
const PROGRAM = "/.semitree/program.vvp";

/** The part of Emscripten's FS that the hooks touch. */
interface HookableFS {
  write(stream: { path?: string }, buffer: Uint8Array, offset: number, length: number, position?: number, canOwn?: boolean): number;
  readFile(path: string): Uint8Array;
  analyzePath(path: string): { exists: boolean };
  mkdirTree(path: string): void;
  writeFile(path: string, data: string | Uint8Array): void;
  chdir(path: string): void;
}

const UNIT_SECONDS: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 };

function exitStatus(e: unknown): number | null {
  const status = (e as { status?: unknown })?.status;
  return typeof status === "number" && Number.isInteger(status) ? status : null;
}

/** Lines that decide or explain a result; they are read even when the output is too long to keep in full. */
const RESULT_LINE = /^\s*(PASS|FAIL)\b|^(ERROR|FATAL): /;
const FINISH_LINE = /: \$(finish|stop)(?:\(\d+\))? called at (\d+) \((\d+)(s|ms|us|ns|ps|fs)\)/;

/** How long the first run may take for endsByItself() to be worth asking. */
const PROBE_BUDGET_MS = 1_000;

/**
 * Did the program run out of things to do before the simulated-time limit? The watchdog is itself an event, so a
 * testbench without $finish always reaches the limit, whether a clock is still running or the last initial block
 * ended long ago. The simulator counts the time steps and events it handled: if the counts are the same however far
 * away the limit is, nothing but the watchdog was left. It must be the watchdog that ended each run: a single long delay
 * before the last check gives the same counts, but there the testbench's own $finish comes first when the limit is far.
 */
async function endsByItself(tools: SimToolchain, program: string, steps: bigint, args: string[], maxMemoryBytes: number): Promise<boolean> {
  const counts = async (limit: bigint): Promise<string | null> => {
    let tail = "";
    const keep = (t: string) => {
      tail = `${tail}${t}\n`.slice(-4_000);
    };
    const vvp = await tools.vvp({ print: keep, printErr: keep }, (imports) => {
      capMemory(imports, maxMemoryBytes, () => {});
    });
    const fs = vvp.FS as unknown as HookableFS;
    fs.mkdirTree(WORK);
    fs.mkdirTree("/.semitree");
    fs.writeFile(PROGRAM, addWatchdog(program, limit));
    fs.chdir(WORK);
    try {
      vvp.callMain(["-v", "-n", PROGRAM, ...args]);
    } catch (e) {
      if (exitStatus(e) === null) return null;
    }
    const m = /(\d+) time steps[\s\S]*?(\d+) thread schedule events[\s\S]*?(\d+) assign events[\s\S]*?(\d+) other events/.exec(tail);
    return m && tail.includes(TIME_LIMIT_MARKER) ? m.slice(1).join("/") : null;
  };
  // Quiet in the second half first: only then is it cheap to look much further ahead.
  const full = await counts(steps);
  if (full === null || full !== (await counts(steps / 2n > 0n ? steps / 2n : 1n))) return false;
  return full === (await counts(steps * 1000n));
}

const SAFE_PLUSARG = /^\+[A-Za-z_][A-Za-z0-9_]{0,63}(=[A-Za-z0-9_.,:+\-/]{0,100})?$/;

/** Checks a simulation request (the compile part, then plusargs and the time limit); returns why it is refused, or null. */
export function validateSimRequest(req: SimulationRequest): string | null {
  const refused = validateRequest(req);
  if (refused) return refused;
  const plus = req.plusargs ?? [];
  if (!Array.isArray(plus) || plus.length > 32) return "At most 32 plusargs.";
  for (const p of plus) if (typeof p !== "string" || !SAFE_PLUSARG.test(p)) return `"${String(p)}" is not a plusarg the simulator accepts (like +SEED=5 or +VERBOSE).`;
  if (req.maxSimSeconds !== undefined && !(typeof req.maxSimSeconds === "number" && Number.isFinite(req.maxSimSeconds) && req.maxSimSeconds > 0 && req.maxSimSeconds <= 1000))
    return "The simulated-time limit must be a positive time of at most 1000 s.";
  return null;
}

/** Runs compile + simulation. Never throws for bad Verilog; throws only if the WebAssembly runtime fails to load. */
export async function simulateWith(tools: SimToolchain, req: SimulationRequest, hooks: SimulateHooks = {}): Promise<SimulateOutput> {
  const L: SimLimits = { ...SIM_LIMITS, ...hooks.limits };
  const now = hooks.now ?? (() => Date.now());
  const started = now();
  const base = (outcome: SimulationResult["outcome"], compile: CompileResult | null, rest: Partial<SimulationResult>): SimulationResult => ({
    outcome,
    compile,
    stdout: "",
    stdoutCut: false,
    exitCode: null,
    endReason: null,
    limit: null,
    simTime: null,
    precisionSeconds: null,
    verdict: noRunVerdict("The simulation didn't run."),
    notes: [],
    durationMs: now() - started,
    vcdBytes: 0,
    vcdName: null,
    ...rest,
  });

  const refused = validateSimRequest(req);
  if (refused) return { result: base("rejected", null, { message: refused, verdict: noRunVerdict("The simulation didn't run.") }), wave: null, vcd: null };

  // 1. Compile.
  const compiled = await compileWith(tools, req, {
    keepProgram: true,
    now,
    onProgress: (p) => hooks.onProgress?.(p),
  });
  const program = compiled.program;
  const compile: CompileResult = { ...compiled };
  delete compile.program;
  if (compiled.outcome !== "success" || !program) {
    const outcome = compiled.outcome === "rejected" ? "rejected" : compiled.outcome === "crashed" ? "crashed" : "compile-failed";
    return {
      result: base(outcome, compile, {
        message: compiled.message ?? (outcome === "compile-failed" ? "The code didn't compile, so it wasn't simulated. Fix the errors below and run again." : undefined),
        verdict: noRunVerdict(outcome === "compile-failed" ? "The code didn't compile, so nothing was tested." : "The simulation didn't run."),
      }),
      wave: null,
      vcd: null,
    };
  }

  // 2. Watchdog.
  const programText = new TextDecoder().decode(program);
  const precision = programPrecision(programText);
  const precisionSeconds = precision === null ? null : 10 ** precision;
  // The simulated-time limit chosen for this run (HDL workspace run settings), in the design's own steps.
  let maxSteps = L.maxSimSteps;
  if (req.maxSimSeconds && req.maxSimSeconds > 0 && precisionSeconds) {
    const wanted = BigInt(Math.max(1, Math.min(Number.MAX_SAFE_INTEGER, Math.ceil(req.maxSimSeconds / precisionSeconds))));
    maxSteps = wanted < L.maxChosenSimSteps ? wanted : L.maxChosenSimSteps;
  }
  const guarded = addWatchdog(programText, maxSteps);

  // 3. Run vvp with hooks.
  hooks.onProgress?.("simulating");
  let limit: LimitKind | null = null;
  let memoryHit = false;
  const kept: string[] = [];
  let keptSize = 0;
  let printed = 0;
  let cut = false;
  // Set by `capture`; thrown by the FS.write hook below. (Emscripten's terminal driver turns any exception thrown
  // from print() into an I/O error that vvp ignores, so the stop has to be thrown from outside it.)
  let pendingLimit: LimitKind | null = null;
  // Seen as they are printed, because the text kept for display can end before the run does.
  let sawTimeLimit = false;
  let sawFatal = false;
  let finishLine: RegExpExecArray | null = null;
  const lateResults: string[] = [];
  const streamParts = { stdout: [] as string[], stderr: [] as string[] };
  const streamSize = { stdout: 0, stderr: 0 };
  const keepStream = (which: "stdout" | "stderr", line: string) => {
    if (streamSize[which] + line.length <= L.keptStdoutChars) {
      streamParts[which].push(line);
      streamSize[which] += line.length;
    }
  };
  const capture = (text: string, which: "stdout" | "stderr" = "stdout") => {
    const line = `${text}\n`;
    if (text === TIME_LIMIT_MARKER) sawTimeLimit = true;
    else if (text.startsWith("FATAL: ")) sawFatal = true;
    else if (!sawTimeLimit) finishLine = FINISH_LINE.exec(text) ?? finishLine;
    keepStream(which, line);
    if (text !== TIME_LIMIT_MARKER && !sawTimeLimit) hooks.onOutput?.(which, text);
    printed += line.length;
    if (keptSize + line.length <= L.keptStdoutChars) {
      kept.push(line);
      keptSize += line.length;
    } else {
      cut = true;
      if (RESULT_LINE.test(text)) lateResults.push(line);
    }
    if (printed > L.maxStdoutChars) pendingLimit ??= "output";
  };
  const vvp = await tools.vvp({ print: (t) => capture(t, "stdout"), printErr: (t) => capture(t, "stderr") }, (imports) => {
    capMemory(imports, L.maxMemoryBytes, () => {
      memoryHit = true;
    });
  });
  const fs = vvp.FS as unknown as HookableFS;
  fs.mkdirTree(WORK);
  fs.mkdirTree("/.semitree");
  fs.writeFile(PROGRAM, guarded);
  fs.chdir(WORK);

  // Count what the program writes to files (the VCD): bytes, and value-change lines after $enddefinitions.
  const written = new Map<string, number>();
  let vcdPath: string | null = null;
  let inBody = false;
  let atLineStart = true;
  let changes = 0;
  const tail: number[] = []; // last bytes, to spot "$enddefinitions" across chunk boundaries
  const END_DEFS = Array.from("$enddefinitions", (c) => c.charCodeAt(0));
  const originalWrite = fs.write.bind(fs);
  fs.write = (stream, buffer, offset, length, position, canOwn) => {
    const path = stream?.path ?? "";
    if (path && !path.startsWith("/dev/")) {
      const total = (written.get(path) ?? 0) + length;
      written.set(path, total);
      // The waveform is the file that starts the way $dumpfile's writer starts it, not a log the testbench opened.
      if (!vcdPath && total === length && length >= 5 && String.fromCharCode(...buffer.subarray(offset, offset + 5)) === "$date") vcdPath = path;
      if (total > L.maxVcdBytes) throw new LimitHit("vcd-size");
      if (path === vcdPath) {
        for (let i = offset; i < offset + length; i++) {
          const c = buffer[i];
          if (!inBody) {
            tail.push(c);
            if (tail.length > END_DEFS.length) tail.shift();
            if (tail.length === END_DEFS.length && tail.every((b, k) => b === END_DEFS[k])) inBody = true;
          } else if (atLineStart && c !== 35 /* # */ && c !== 36 /* $ */ && c !== 10 && c !== 13) {
            if (++changes > L.maxValueChanges) throw new LimitHit("events");
          }
          atLineStart = c === 10;
        }
      }
    }
    const n = originalWrite(stream, buffer, offset, length, position, canOwn);
    if (pendingLimit) throw new LimitHit(pendingLimit);
    return n;
  };

  // "-none" is the simulator's own switch for "write no waveform file".
  const programArgs = [...(req.waveform === false ? ["-none"] : []), ...(req.plusargs ?? [])];
  const ranFrom = Date.now();
  let exitCode: number | null = null;
  let crash: string | null = null;
  try {
    exitCode = vvp.callMain(["-n", PROGRAM, ...programArgs]) ?? 0;
  } catch (e) {
    if (e instanceof LimitHit) limit = e.limit;
    else if (exitStatus(e) !== null) exitCode = exitStatus(e);
    else if (memoryHit) limit = "memory";
    else crash = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  if (!limit && memoryHit && exitCode !== 0 && exitCode !== null) limit = "memory";

  // Output: drop the watchdog's marker (and its $finish line), and notice how the run ended.
  let raw = kept.join("");
  // vvp refuses to start a program that calls a system task it doesn't provide (e.g. $assertoff); it exits 0
  // after "Program not runnable". That is not a completed run.
  if (!limit && !crash && /Program not runnable, \d+ errors?\./.test(raw))
    crash = "The simulator couldn't start the compiled program: it calls a system task or function this engine doesn't provide (see the messages above).";
  let endReason: EndReason | null = null;
  let simTime: string | null = null;
  let simEndSeconds: number | null = null;
  let ranDry = false;
  if (sawTimeLimit) {
    const markerAt = raw.indexOf(`${TIME_LIMIT_MARKER}\n`);
    if (markerAt >= 0) raw = raw.slice(0, markerAt) + raw.slice(markerAt + TIME_LIMIT_MARKER.length + 1).replace(/^N\/A:0: \$finish called at \d+ \([^)]*\)\n/, "");
    ranDry = !limit && !crash && Date.now() - ranFrom < PROBE_BUDGET_MS && (await endsByItself(tools, programText, maxSteps, programArgs, L.maxMemoryBytes));
    if (precisionSeconds) simEndSeconds = Number(maxSteps) * precisionSeconds;
    if (!ranDry) {
      limit ??= "sim-time";
      simTime = maxSteps.toString();
    }
  }
  if (!limit && !crash) {
    const fin = finishLine as RegExpExecArray | null; // assigned inside capture
    if (sawFatal) endReason = "fatal";
    else if (ranDry) endReason = "no-more-events";
    // $finish(0) ends the run without printing a line; nothing else can end it before the watchdog.
    else endReason = fin?.[1] === "stop" ? "stop" : "finish";
    if (fin) {
      simEndSeconds = Number(fin[2]) * Number(fin[3]) * UNIT_SECONDS[fin[4]];
      if (precisionSeconds) simTime = String(Math.round(simEndSeconds / precisionSeconds));
    }
  }

  // 4. Waveform.
  let wave: WaveData | null = null;
  let vcd: SimulateOutput["vcd"] = null;
  let waveError: string | null = null;
  const dumped = vcdPath as string | null; // assigned inside the write hook
  if (dumped && fs.analyzePath(dumped).exists) {
    hooks.onProgress?.("parsing");
    const bytes = fs.readFile(dumped);
    vcd = { name: dumped.split("/").pop() || "wave.vcd", bytes };
    try {
      wave = parseVcd(bytes, { maxSignals: L.maxSignals, cutShort: limit !== null || crash !== null });
      if (ranDry) wave.endTime = wave.tracks.reduce((t, tr) => Math.max(t, tr.times.length ? tr.times[tr.times.length - 1] : 0), 0);
      else if (simEndSeconds && wave.tickSeconds) wave.endTime = Math.max(wave.endTime, Math.round(simEndSeconds / wave.tickSeconds));
    } catch (e) {
      waveError = e instanceof Error ? e.message : String(e);
    }
    if (!simTime && wave && precisionSeconds) {
      const waveEnd = wave.endTime * wave.tickSeconds;
      simEndSeconds ??= waveEnd;
      simTime = String(Math.round(waveEnd / precisionSeconds));
    }
  }

  // 5. Checks and verdict.
  const { specs, errors } = parseExpectations(req.files);
  const checks: CheckResult[] = [
    ...checksFromOutput(lateResults.length ? `${raw}\n${lateResults.join("")}` : raw),
    ...evaluateExpectations(specs, wave, simEndSeconds),
    ...errors.map((e) => ({ source: "expect" as const, status: "error" as const, label: e.text, detail: e.error, file: e.file, line: e.line })),
  ];
  const ranToEnd = !limit && !crash;
  const stoppedBecause = crash
    ? "The simulator stopped unexpectedly"
    : limit === "sim-time"
      ? "The simulation hit the simulated-time limit without calling $finish"
      : limit
        ? "A simulation limit stopped the run"
        : undefined;
  const verdict = decideVerdict({ checks, ranToEnd, stoppedBecause });
  const notes = runtimeNotes({ stdout: raw, endReason, hadVcd: !!wave || req.waveform === false, hadChecks: checks.length > 0, limit });
  if (waveError) notes.push({ level: "warning", title: "Waveform couldn't be read", text: waveError });

  const outcome: SimulationResult["outcome"] = crash ? "crashed" : limit ? "limit" : "completed";
  return {
    result: base(outcome, compile, {
      stdout: raw,
      stdoutCut: cut,
      exitCode,
      endReason,
      limit,
      simTime,
      precisionSeconds,
      verdict,
      notes,
      message: crash ? "The simulator stopped unexpectedly. Your design may be too large, or this is a simulator bug." : undefined,
      vcdBytes: vcd?.bytes.length ?? 0,
      vcdName: vcd?.name ?? null,
      ...(crash ? { stdout: `${raw}${crash}\n` } : {}),
      streams: {
        stdout: streamParts.stdout.join("").replace(`${TIME_LIMIT_MARKER}\n`, "").replace(/^N\/A:0: \$finish called at \d+ \([^)]*\)\n/m, ""),
        stderr: `${streamParts.stderr.join("")}${crash ? `${crash}\n` : ""}`,
      },
    }),
    wave,
    vcd,
  };
}
