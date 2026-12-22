/**
 * Parses Icarus Verilog's output into structured diagnostics.
 *
 * Icarus writes one message per line:
 *
 *   and_gate.v:3: syntax error
 *   and_gate.v:3: error: Invalid module item.
 *   top.v:6: warning: Port 1 (a) of w expects 4 bits, got 8.
 *   top.v:6:        : Pruning 4 high bits of the expression.      <- continuation of the line before
 *   error: Unable to find the root module "x" in the Verilog source.
 *        : Perhaps ``-s x'' is incorrect?                          <- continuation, no file
 *   2 error(s) during elaboration.                                 <- summary, kept only in the raw output
 *
 * The parser never rewrites a message: every Diagnostic keeps the compiler's own text in `raw` and `message`, and
 * the full stdout/stderr are kept beside the diagnostics, so nothing the compiler said is ever hidden. This is not a
 * Verilog checker: it only reads what the real compiler printed.
 */
import type { Diagnostic, Severity } from "./compiler-types";

// file:line: rest  or  file:line:col: rest. The file part has no colon-space, so "error: x" is not taken as a file.
const LOCATED = /^([^:\s][^:]*?):(\d+):(?:(\d+):)?(.*)$/;
// A continuation line: "     : more detail" (after the optional file:line: prefix).
const CONTINUATION = /^\s*:\s?(.*)$/;
const SEVERITY = /^\s*(error|warning|sorry|internal error|fatal error)\s*:\s*(.*)$/i;
// Unlocated messages Icarus prints with a severity word, such as the root-module error.
const UNLOCATED = /^\s*(error|warning|sorry|internal error|fatal error)\s*:\s*(.*)$/i;
// Summary and progress lines: kept in the raw output, not turned into diagnostics.
const SUMMARY = [/^\d+ error\(s\) during elaboration\.?$/, /^I give up\.?$/, /^Elaboration failed\.?$/, /^\*\*\*/, /^\s+\S+ referenced \d+ times\.?$/];

function severityOf(word: string): Severity {
  const w = word.toLowerCase();
  if (w === "warning") return "warning";
  if (w === "sorry") return "sorry";
  return "error";
}

/**
 * Turns compiler output into diagnostics, in the order the compiler printed them.
 * `failed` says whether the stage exited non-zero: a located line with no severity word (such as
 * "x.v:2: Include file y not found") is then an error, otherwise information.
 */
export function parseDiagnostics(output: string, failed: boolean): Diagnostic[] {
  const out: Diagnostic[] = [];
  const lines = output.replace(/\r\n?/g, "\n").split("\n");
  for (const line of lines) {
    if (!line.trim()) continue;
    const prev = out[out.length - 1];
    // ":0: error: parameter `X` not found": the message is about a setting, not a place in the code.
    const nowhere = /^:0:\s*(.*)$/.exec(line);
    const loc = nowhere ? null : LOCATED.exec(line);
    if (nowhere) {
      const sev = SEVERITY.exec(nowhere[1]);
      out.push({ severity: sev ? severityOf(sev[1]) : failed ? "error" : "info", file: null, line: null, column: null, message: (sev ? sev[2] : nowhere[1]).trim(), raw: line, notes: [] });
      continue;
    }
    if (loc) {
      const [, file, lineNo, col, rest] = loc;
      const cont = CONTINUATION.exec(rest);
      if (cont && prev && prev.file === file) {
        prev.notes.push(cont[1].trim());
        prev.raw += `\n${line}`;
        continue;
      }
      const sev = SEVERITY.exec(rest);
      const message = (sev ? sev[2] : rest).trim();
      out.push({
        severity: sev ? severityOf(sev[1]) : /syntax error/i.test(rest) ? "error" : failed ? "error" : "info",
        file,
        line: Number(lineNo) || null,
        column: col ? Number(col) : null,
        message: message || rest.trim(),
        raw: line,
        notes: [],
      });
      continue;
    }
    const cont = CONTINUATION.exec(line);
    if (cont && prev) {
      prev.notes.push(cont[1].trim());
      prev.raw += `\n${line}`;
      continue;
    }
    if (SUMMARY.some((re) => re.test(line))) continue;
    const un = UNLOCATED.exec(line);
    if (un) {
      out.push({ severity: severityOf(un[1]), file: null, line: null, column: null, message: un[2].trim(), raw: line, notes: [] });
      continue;
    }
    // Anything else ("No top level modules, and no -s option.") is kept as an unlocated message, so a failure
    // always has something to show even when Icarus used no severity word.
    out.push({ severity: failed ? "error" : "info", file: null, line: null, column: null, message: line.trim(), raw: line, notes: [] });
  }
  return out;
}

export const countBySeverity = (ds: Diagnostic[]) => ({
  errors: ds.filter((d) => d.severity === "error" || d.severity === "sorry").length,
  warnings: ds.filter((d) => d.severity === "warning").length,
});
