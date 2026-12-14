/**
 * Finds Yosys's errors and warnings in its log. Each diagnostic keeps Yosys's own line in `raw`; the explanation
 * (synthesis-explainer.ts) is shown separately and labelled as Semitree's.
 */
import type { SynthDiagnostic } from "./synthesis-types";

// "design.v:2: ERROR: syntax error…", "ERROR: Module …", "design.v:1: ERROR:System task…", "Warning: Latch…"
const LINE = /^(?:([A-Za-z0-9_][A-Za-z0-9_.-]*):(\d+)(?:\.\d+(?:-\d+\.\d+)?)?:\s*)?(ERROR|Warning):\s?(.*)$/;

export const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

export function parseDiagnostics(log: string): SynthDiagnostic[] {
  const out: SynthDiagnostic[] = [];
  const seen = new Set<string>();
  const lines = stripAnsi(log).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("ABC:")) continue; // ABC's internal notes ("The network is combinational"), not about the RTL
    const m = line.match(LINE);
    if (!m) continue;
    // Continuation lines (indented) belong to the message, e.g. the drivers listed after "multiple conflicting drivers".
    const extra: string[] = [];
    while (extra.length < 8 && i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1]) && !LINE.test(lines[i + 1].trim())) extra.push(lines[++i]);
    const raw = [line, ...extra].join("\n");
    if (seen.has(raw)) continue; // `check` runs twice and repeats its warnings
    seen.add(raw);
    out.push({
      severity: m[3] === "ERROR" ? "error" : "warning",
      file: m[1] ?? null,
      line: m[2] ? Number(m[2]) : null,
      message: m[4].trim(),
      raw,
    });
  }
  return out;
}

export const countDiagnostics = (d: SynthDiagnostic[]) => ({
  errors: d.filter((x) => x.severity === "error").length,
  warnings: d.filter((x) => x.severity === "warning").length,
});
