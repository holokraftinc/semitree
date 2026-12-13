/**
 * Decides PASS / FAIL / INCOMPLETE for a Chip Lab simulation.
 *
 * Rules (from the Phase 4 brief):
 *  - PASS only when every configured check ran and passed, and the run ended normally.
 *  - FAIL as soon as any configured check fails (even if the run was later stopped by a limit).
 *  - INCOMPLETE when there is no conclusive check: no checks configured, a check couldn't be evaluated, or the run
 *    was stopped (limit, timeout, cancel, crash) before it could finish.
 *  - Reaching $finish is never a pass on its own: a run with no checks is INCOMPLETE however it ended.
 *
 * Checks come from three places, all written by the learner (or a lesson) in the testbench:
 *  1. Self-checking output: a $display line that starts with PASS or FAIL (e.g. `$display("FAIL: y=%b", y)`).
 *  2. Assertions and error tasks: Icarus prints ERROR: for $error and failed `assert`, FATAL: for $fatal.
 *  3. Expected values, as comments: `// @expect 15ns y == 1`, checked against the waveform after the run.
 */
import { changeIndexAt, bitsAt, bitsToString } from "./vcd-parser";
import type { WaveData } from "./simulation-types";

export type Verdict = "PASS" | "FAIL" | "INCOMPLETE";

export type CheckSource = "output" | "assertion" | "expect";

export interface CheckResult {
  source: CheckSource;
  status: "pass" | "fail" | "error";
  /** Short description, e.g. "@expect 15ns y == 1" or the displayed line. */
  label: string;
  /** Why it failed or couldn't be evaluated, e.g. "y was 0". */
  detail?: string;
  /** File and 1-based line, when known. */
  file?: string;
  line?: number;
}

export interface TestVerdict {
  verdict: Verdict;
  /** One sentence for the result banner. */
  reason: string;
  checks: CheckResult[];
  passed: number;
  failed: number;
}

// ---------------------------------------------------------------------------------------------------------------
// 1 + 2: checks in the simulation's printed output

const OUTPUT_CHECK = /^\s*(PASS|FAIL)\b(?:\s*[:\-–]\s*|\s+|$)(.*)$/;
// $error / failed assert / $fatal, as Icarus prints them: "ERROR: tb.v:12: message" then an indented "Time: …" line.
const ASSERTION = /^(ERROR|FATAL): (?:([^:\s]+):(\d+): ?)?(.*)$/;

export function checksFromOutput(stdout: string): CheckResult[] {
  const out: CheckResult[] = [];
  for (const raw of stdout.split("\n")) {
    const line = raw.replace(/\r$/, "");
    const a = ASSERTION.exec(line);
    if (a) {
      const [, kind, file, ln, msg] = a;
      out.push({
        source: "assertion",
        status: "fail",
        label: kind === "FATAL" ? `$fatal${msg ? `: ${msg}` : ""}` : msg ? `$error / assert: ${msg}` : "Assertion failed",
        detail: line,
        ...(file ? { file, line: Number(ln) } : {}),
      });
      continue;
    }
    const m = OUTPUT_CHECK.exec(line);
    if (m) out.push({ source: "output", status: m[1] === "PASS" ? "pass" : "fail", label: line.trim(), ...(m[2] ? { detail: m[2].trim() } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// 3: @expect comments

export interface ExpectSpec {
  file: string;
  line: number;
  text: string;
  /** Time in seconds. */
  seconds: number;
  timeText: string;
  signal: string;
  /** Expected value as bits (MSB first, 0/1/x/z), already sized when the literal has a size; unsized decimals are numbers. */
  expected: ExpectedValue;
  valueText: string;
}

export type ExpectedValue = { kind: "bits"; bits: string; sized: boolean } | { kind: "number"; value: bigint };

export interface ExpectParseError {
  file: string;
  line: number;
  text: string;
  error: string;
}

const UNIT: Record<string, number> = { s: 1, ms: 1e-3, us: 1e-6, ns: 1e-9, ps: 1e-12, fs: 1e-15 };
// Only a comment line of its own: "// @expect ...". (A commented-out example, "// // @expect ...", is ignored.)
const EXPECT_LINE = /^\s*\/\/\s*@expect\b(.*)$/;

/** Parses a Verilog number literal: 1, 4'b1010, 8'hFF, 'bx, 3'd5, 1'bz. */
export function parseVerilogValue(text: string): ExpectedValue | null {
  const t = text.replace(/_/g, "").trim();
  if (/^\d+$/.test(t)) return { kind: "number", value: BigInt(t) };
  if (/^[xXzZ]$/.test(t)) return { kind: "bits", bits: t.toLowerCase(), sized: false };
  const m = /^(\d+)?'(s)?([bBoOdDhH])([0-9a-fA-FxXzZ?]+)$/.exec(t);
  if (!m) return null;
  const size = m[1] ? Number(m[1]) : null;
  const base = m[3].toLowerCase();
  const digits = m[4].toLowerCase().replace(/\?/g, "z");
  let bits = "";
  if (base === "d") {
    if (/[xz]/.test(digits)) bits = digits.length === 1 ? digits : "";
    else bits = BigInt(digits).toString(2);
    if (!bits) return null;
  } else {
    const per = base === "b" ? 1 : base === "o" ? 3 : 4;
    const radix = base === "b" ? 2 : base === "o" ? 8 : 16;
    for (const d of digits) {
      if (d === "x" || d === "z") bits += d.repeat(per);
      else {
        const v = parseInt(d, radix);
        if (Number.isNaN(v)) return null;
        bits += v.toString(2).padStart(per, "0");
      }
    }
  }
  if (size !== null) {
    if (size < 1 || size > 65536) return null;
    if (bits.length > size) bits = bits.slice(bits.length - size);
    else {
      const pad = bits[0] === "x" || bits[0] === "z" ? bits[0] : "0";
      bits = pad.repeat(size - bits.length) + bits;
    }
  }
  return { kind: "bits", bits, sized: size !== null };
}

/**
 * Finds `// @expect <time><unit> <signal> [==] <value>` comments, e.g. `// @expect 25ns sum == 1`,
 * `// @expect 40ns count 4'b0100`, `// @expect 5ns y x`.
 */
export function parseExpectations(files: { name: string; text: string }[]): { specs: ExpectSpec[]; errors: ExpectParseError[] } {
  const specs: ExpectSpec[] = [];
  const errors: ExpectParseError[] = [];
  for (const f of files) {
    const lines = f.text.split("\n");
    lines.forEach((raw, i) => {
      const m = EXPECT_LINE.exec(raw);
      if (!m) return;
      const text = `@expect${m[1]}`.trim();
      const body = m[1].trim().replace(/\s*==\s*/, " ");
      const parts = body.split(/\s+/).filter(Boolean);
      const bad = (error: string) => errors.push({ file: f.name, line: i + 1, text, error });
      if (parts.length !== 3) return bad("Write it as: // @expect <time> <signal> == <value>, for example // @expect 15ns y == 1");
      const [timeText, signal, valueText] = parts;
      const tm = /^(\d+(?:\.\d+)?)(s|ms|us|ns|ps|fs)$/.exec(timeText);
      if (!tm) return bad(`"${timeText}" needs a number and a unit, such as 15ns or 2us.`);
      if (!/^[A-Za-z_][A-Za-z0-9_$.[\]]*$/.test(signal)) return bad(`"${signal}" is not a signal name.`);
      const expected = parseVerilogValue(valueText);
      if (!expected) return bad(`"${valueText}" is not a value. Use 0, 1, x, z, a number, or a literal like 4'b1010 or 8'hFF.`);
      specs.push({ file: f.name, line: i + 1, text, seconds: Number(tm[1]) * UNIT[tm[2]], timeText, signal, expected, valueText });
    });
  }
  return { specs, errors };
}

/** Finds a signal by full path, or by a unique path suffix ("y", "dut.y"). */
function findSignal(wave: WaveData, name: string): { index: number } | { error: string } {
  const exact = wave.signals.filter((s) => s.path === name);
  if (exact.length) return { index: exact[0].index };
  const matches = wave.signals.filter((s) => s.path.endsWith(`.${name}`) || s.name === name);
  if (matches.length === 0) return { error: `No signal called ${name} in the waveform. Check the name, and that $dumpvars includes it.` };
  // Prefer the shallowest match (the testbench's own signal over the same name inside the DUT).
  const depth = (p: string) => p.split(".").length;
  matches.sort((a, b) => depth(a.path) - depth(b.path));
  if (matches.length > 1 && depth(matches[0].path) === depth(matches[1].path)) {
    return { error: `More than one signal is called ${name} (${matches.slice(0, 3).map((s) => s.path).join(", ")}). Use the full name.` };
  }
  return { index: matches[0].index };
}

function compare(actual: string, expected: ExpectedValue, width: number): boolean {
  if (expected.kind === "number") {
    if (/[xz]/.test(actual)) return false;
    const mask = (1n << BigInt(width)) - 1n;
    return BigInt(`0b${actual}`) === (expected.value & mask);
  }
  let bits = expected.bits;
  if (!expected.sized && bits.length === 1 && (bits === "x" || bits === "z")) bits = bits.repeat(width);
  if (bits.length < width) bits = (bits[0] === "x" || bits[0] === "z" ? bits[0] : "0").repeat(width - bits.length) + bits;
  if (bits.length > width) {
    // Extra leading bits must be 0 to match.
    if (/[^0]/.test(bits.slice(0, bits.length - width))) return false;
    bits = bits.slice(bits.length - width);
  }
  return bits === actual;
}

const fmtTime = (seconds: number) => {
  for (const [u, f] of [["s", 1], ["ms", 1e-3], ["us", 1e-6], ["ns", 1e-9], ["ps", 1e-12], ["fs", 1e-15]] as const) {
    if (Math.abs(seconds) >= f || u === "fs") return `${+(seconds / f).toPrecision(6)}${u}`;
  }
  return `${seconds}s`;
};

/** Checks each @expect against the waveform. The value at time t is the value after every change at t. */
export function evaluateExpectations(specs: ExpectSpec[], wave: WaveData | null, simEndSeconds: number | null): CheckResult[] {
  return specs.map((s) => {
    const base = { source: "expect" as const, label: s.text, file: s.file, line: s.line };
    if (!wave) return { ...base, status: "error" as const, detail: "There is no waveform to check. Add $dumpfile(\"wave.vcd\"); and $dumpvars; at the start of an initial block." };
    const found = findSignal(wave, s.signal);
    if ("error" in found) return { ...base, status: "error" as const, detail: found.error };
    const sig = wave.signals[found.index];
    const track = wave.tracks[sig.track];
    const endSeconds = Math.max(wave.endTime * wave.tickSeconds, simEndSeconds ?? 0);
    if (s.seconds > endSeconds * (1 + 1e-9)) {
      return { ...base, status: "error" as const, detail: `The simulation ended at ${fmtTime(endSeconds)}, before ${s.timeText}.` };
    }
    // Round to the nearest tick so 15ns lands exactly on 15000 ps.
    const t = Math.round(s.seconds / wave.tickSeconds);
    const i = changeIndexAt(track.times, t);
    if (i < 0) return { ...base, status: "fail" as const, detail: `${sig.path} had no value yet at ${s.timeText}.` };
    if (track.reals) return { ...base, status: "error" as const, detail: `${sig.path} is a real number; @expect checks bit values.` };
    const actual = bitsToString(bitsAt(track, i));
    const ok = compare(actual, s.expected, track.width);
    const shown = track.width === 1 ? actual : `${track.width}'b${actual}`;
    return { ...base, status: ok ? ("pass" as const) : ("fail" as const), detail: ok ? `${sig.path} = ${shown}` : `${sig.path} was ${shown}, expected ${s.valueText}` };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Verdict

export interface VerdictInput {
  checks: CheckResult[];
  /** Did the run end on its own ($finish, $fatal or no more events)? False for limits, timeout, cancel, crash. */
  ranToEnd: boolean;
  /** Why it didn't, for the banner. */
  stoppedBecause?: string;
}

export function decideVerdict({ checks, ranToEnd, stoppedBecause }: VerdictInput): TestVerdict {
  const passed = checks.filter((c) => c.status === "pass").length;
  const failed = checks.filter((c) => c.status === "fail").length;
  const errored = checks.filter((c) => c.status === "error").length;
  const v = (verdict: Verdict, reason: string): TestVerdict => ({ verdict, reason, checks, passed, failed });
  if (failed > 0) return v("FAIL", `${failed} of ${checks.length} check${checks.length === 1 ? "" : "s"} failed.`);
  if (!ranToEnd) return v("INCOMPLETE", `${stoppedBecause ?? "The simulation was stopped before it finished"}, so the result isn't conclusive${passed ? ` (${passed} check${passed === 1 ? "" : "s"} passed before that)` : ""}.`);
  if (checks.length === 0) {
    return v("INCOMPLETE", "The simulation ran, but the testbench has no checks, so there is nothing to pass or fail. Reaching $finish isn't a pass on its own.");
  }
  if (errored > 0) return v("INCOMPLETE", `${errored} check${errored === 1 ? "" : "s"} couldn't be evaluated${passed ? `; the other ${passed} passed` : ""}.`);
  return v("PASS", `All ${passed} check${passed === 1 ? "" : "s"} passed.`);
}

/** Verdict for a run that never simulated (didn't compile, rejected, cancelled before start). */
export function noRunVerdict(reason: string): TestVerdict {
  return { verdict: "INCOMPLETE", reason, checks: [], passed: 0, failed: 0 };
}
