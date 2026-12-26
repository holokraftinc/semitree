/**
 * Assertion results for the browser simulator (Chip Lab verification, Phase 2).
 *
 * The browser engine runs immediate assertions (`assert (cond) [pass] [else fail];`). When one fails it prints
 * `ERROR: file:line:`. It prints nothing when one passes, and it can't run concurrent assertions (`assert property`),
 * deferred assertions (`assert final`, `assert #0`) or $assertoff/$asserton.
 *
 * So passes can't be read from its output. To count them reliably, the copy of the code sent to the engine (never
 * the learner's files) gets two counters per immediate assertion, in the module that holds it:
 *
 *   module tb; int __sta_p0 = 0, __sta_f0 = 0; final $display("@@SEMITREE_ASSERT 0 %0d %0d", __sta_p0, __sta_f0); ...
 *   a1: assert (x == 1) begin __sta_p0 = __sta_p0 + 1; <pass action> end
 *       else begin __sta_f0 = __sta_f0 + 1; <fail action, or $error when there was none> end
 *
 * Everything is inserted on the same lines, so every message still points at the learner's own line numbers. The
 * final block prints one line per module instance when the run ends ($finish, $fatal or no more events), and
 * those lines are removed from what the learner sees. Statuses come only from these counts:
 *
 *   passed        evaluated, never failed            failed        failed at least once
 *   not-executed  never evaluated                    unsupported   a construct the engine can't run (not run)
 *   unobservable  ran, but its counts couldn't be collected (an assertion inside a class or package, an action too
 *                 complex to rewrite safely, or a run stopped before the end); a failure still shows as an ERROR
 *   disabled      never set by this engine (it has no $assertoff)
 */

import { place } from "@/features/chip-lab/platform/words";
import { decideVerdict, type CheckResult } from "../simulation/test-result";
import type { SimulationResult } from "../simulation/simulation-types";

/** Names of the counters Chip Lab adds (hidden from waveforms and coverage: they are not the learner's signals). */
export const COUNTER_PREFIX = "__sta_";

export type AssertionKind = "immediate" | "concurrent" | "deferred";
export type AssertionStatus = "passed" | "failed" | "not-executed" | "unsupported" | "unobservable" | "disabled";

export interface AssertionSite {
  id: number;
  file: string;
  line: number;
  /** Last line of the whole statement (its else action included). */
  endLine: number;
  label: string | null;
  kind: AssertionKind;
  /** The keyword: assert, assume or cover. */
  keyword: string;
  /** Counters inserted (immediate assertions in a module, interface or program, with actions simple enough). */
  instrumented: boolean;
  /** Why it isn't counted, when it isn't. */
  reason?: string;
}

export interface AssertionResult {
  file: string;
  line: number;
  label: string | null;
  kind: AssertionKind;
  status: AssertionStatus;
  pass_count: number;
  fail_count: number;
  message?: string;
}

export const ASSERT_MARKER = "@@SEMITREE_ASSERT";
const MARKER_LINE = /^@@SEMITREE_ASSERT (\d+) (\d+) (\d+)\r?$/gm;

/** The text with comments and string contents replaced by spaces (same length, newlines kept). */
export function maskCode(text: string): string {
  const out = text.split("");
  let i = 0;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (c === "/" && n === "/") {
      const e = text.indexOf("\n", i);
      const end = e < 0 ? text.length : e;
      blank(i, end);
      i = end;
    } else if (c === "/" && n === "*") {
      const e = text.indexOf("*/", i + 2);
      const end = e < 0 ? text.length : e + 2;
      blank(i, end);
      i = end;
    } else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"' && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      blank(i + 1, Math.min(j, text.length));
      i = j + 1;
    } else i++;
  }
  return out.join("");
}

const lineAt = (text: string, pos: number) => {
  let n = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
};
const skipWs = (m: string, p: number) => {
  while (p < m.length && /\s/.test(m[p])) p++;
  return p;
};
const wordAt = (m: string, p: number) => /^[A-Za-z_][A-Za-z0-9_$]*/.exec(m.slice(p, p + 64))?.[0] ?? "";

/** Index just past the bracket matching the one at `p` (( [ {), or -1. */
function matchBracket(m: string, p: number): number {
  const open = m[p];
  const close = open === "(" ? ")" : open === "[" ? "]" : "}";
  let depth = 0;
  for (let i = p; i < m.length; i++) {
    if (m[i] === open) depth++;
    else if (m[i] === close && --depth === 0) return i + 1;
  }
  return -1;
}

const COMPLEX = new Set(["if", "for", "while", "case", "casex", "casez", "repeat", "forever", "fork", "do", "foreach", "assert", "assume", "cover", "unique", "priority", "wait"]);

/**
 * End of the statement starting at `p` (just past its `;` or its `end`), or null when it is a compound statement
 * this rewriter won't touch.
 */
export function statementEnd(m: string, p: number): number | null {
  p = skipWs(m, p);
  const w = wordAt(m, p);
  if (w === "begin") {
    let depth = 0;
    const re = /\b(begin|end)\b/g;
    re.lastIndex = p;
    let x: RegExpExecArray | null;
    while ((x = re.exec(m))) {
      if (x[1] === "begin") depth++;
      else if (--depth === 0) {
        let e = x.index + 3;
        const after = skipWs(m, e);
        if (m[after] === ":") {
          const lab = skipWs(m, after + 1);
          const name = wordAt(m, lab);
          if (name) e = lab + name.length;
        }
        return e;
      }
    }
    return null;
  }
  if (COMPLEX.has(w)) return null;
  let depth = 0;
  for (let i = p; i < m.length; i++) {
    const c = m[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === ";" && depth === 0) return i + 1;
    if (depth < 0) return null;
  }
  return null;
}

interface Scope {
  kind: string;
  /** Where module items can be inserted (just past the header's `;`). */
  itemsAt: number;
}

const SCOPE_OPEN: Record<string, string> = { module: "endmodule", macromodule: "endmodule", interface: "endinterface", program: "endprogram", class: "endclass", package: "endpackage", checker: "endchecker" };

/** The design units (module, class, …) around every position, as [start, end, scope] ranges. */
function scopes(m: string): { from: number; to: number; scope: Scope }[] {
  const out: { from: number; to: number; scope: Scope }[] = [];
  const stack: { from: number; scope: Scope; end: string }[] = [];
  const re = /\b(module|macromodule|interface|program|class|package|checker|endmodule|endinterface|endprogram|endclass|endpackage|endchecker)\b/g;
  let x: RegExpExecArray | null;
  while ((x = re.exec(m))) {
    const w = x[1];
    if (SCOPE_OPEN[w]) {
      // `interface class`, `virtual interface` handles and `extern module` aren't units with bodies here.
      const before = m.slice(Math.max(0, x.index - 12), x.index);
      if (/\b(virtual|extern|typedef)\s+$/.test(before)) continue;
      if (w === "interface" && /^\s+class\b/.test(m.slice(x.index + w.length, x.index + w.length + 12))) continue;
      // Header ends at the first `;` outside brackets.
      let depth = 0;
      let semi = -1;
      for (let i = x.index + w.length; i < m.length; i++) {
        const c = m[i];
        if (c === "(" || c === "[" || c === "{") depth++;
        else if (c === ")" || c === "]" || c === "}") depth--;
        else if (c === ";" && depth === 0) {
          semi = i;
          break;
        }
      }
      if (semi < 0) break;
      stack.push({ from: x.index, scope: { kind: w === "macromodule" ? "module" : w, itemsAt: semi + 1 }, end: SCOPE_OPEN[w] });
      re.lastIndex = semi + 1;
    } else {
      for (let k = stack.length - 1; k >= 0; k--)
        if (stack[k].end === w) {
          const s = stack.splice(k, 1)[0];
          out.push({ from: s.from, to: x.index, scope: s.scope });
          break;
        }
    }
  }
  return out;
}

export interface InstrumentedFile {
  name: string;
  text: string;
}

/**
 * Finds the assertions in some files and returns the files with counters added (see the top of this file).
 * `ids` continue from `startId`, so several files can share one numbering.
 */
export function instrumentAssertions(files: InstrumentedFile[], opts: { instrument: boolean } = { instrument: true }): { files: InstrumentedFile[]; sites: AssertionSite[] } {
  const sites: AssertionSite[] = [];
  const outFiles: InstrumentedFile[] = [];
  for (const f of files) {
    const text = f.text;
    const m = maskCode(text);
    const units = scopes(m);
    const edits: { at: number; to: number; insert: string }[] = [];
    const decls = new Map<number, number[]>(); // where module items go -> assertion ids
    const re = /\b(assert|assume|cover)\b/g;
    let x: RegExpExecArray | null;
    while ((x = re.exec(m))) {
      const keyword = x[1];
      const start = x.index;
      // Skip `$assertoff` and friends (they aren't words here: `$` precedes) and hierarchical names.
      if (start > 0 && /[$.\w]/.test(m[start - 1])) continue;
      const labelMatch = /(?:^|[^'\w$.])([A-Za-z_][A-Za-z0-9_$]*)\s*:\s*$/.exec(m.slice(Math.max(0, start - 140), start));
      const label = labelMatch && !["default", "begin", "end"].includes(labelMatch[1]) ? labelMatch[1] : null;
      const p = skipWs(m, start + keyword.length);
      const next = wordAt(m, p);
      const line = lineAt(text, start);
      const base = { id: sites.length, file: f.name, line, label, keyword };
      if (next === "property" || next === "sequence") {
        const end = statementEnd(m, p) ?? p;
        sites.push({ ...base, endLine: lineAt(text, end), kind: "concurrent", instrumented: false, reason: `Concurrent assertions can't run on ${place.engine}.` });
        continue;
      }
      if (next === "final" || m[p] === "#") {
        sites.push({ ...base, endLine: line, kind: "deferred", instrumented: false, reason: `Deferred assertions (assert final, assert #0) can't run on ${place.engine}.` });
        continue;
      }
      if (m[p] !== "(") continue; // not an assertion statement (e.g. a name in a string or macro)
      const condEnd = matchBracket(m, p);
      if (condEnd < 0) continue;
      // Pass action, then an optional else action.
      let q = skipWs(m, condEnd);
      let passFrom: number | null = null;
      let passTo: number | null = null;
      let elseAt: number | null = null;
      let failFrom: number | null = null;
      let failTo: number | null = null;
      let bad: string | null = null;
      let endPos = q;
      if (m[q] === ";") endPos = q + 1;
      else {
        if (wordAt(m, q) !== "else") {
          passFrom = q;
          passTo = statementEnd(m, q);
          if (passTo === null) bad = "Its pass action is a compound statement, so its passes can't be counted.";
          else q = skipWs(m, passTo);
          endPos = passTo ?? q;
        }
        if (!bad && wordAt(m, q) === "else") {
          elseAt = q;
          failFrom = skipWs(m, q + 4);
          failTo = statementEnd(m, failFrom);
          if (failTo === null) bad = "Its else action is a compound statement, so it can't be counted.";
          endPos = failTo ?? failFrom;
        }
      }
      const unit = [...units].filter((u) => u.from <= start && start < u.to).sort((a, b) => b.from - a.from)[0];
      if (!bad && !unit) bad = "It isn't inside a module, so it can't be counted.";
      if (!bad && unit && !["module", "interface", "program"].includes(unit.scope.kind)) bad = `It is inside a ${unit.scope.kind}, so it can't be counted.`;
      if (keyword === "cover" && !bad) bad = "Immediate cover statements aren't counted as assertions.";
      const instrumented = opts.instrument && !bad;
      sites.push({ ...base, endLine: lineAt(text, endPos), kind: "immediate", instrumented, ...(bad ? { reason: bad } : {}) });
      if (!instrumented || !unit) continue;
      const id = base.id;
      const P = `${COUNTER_PREFIX}p${id}`;
      const F = `${COUNTER_PREFIX}f${id}`;
      const list = decls.get(unit.scope.itemsAt) ?? [];
      list.push(id);
      decls.set(unit.scope.itemsAt, list);
      // Pass action.
      if (passFrom === null) edits.push({ at: condEnd, to: condEnd, insert: ` begin ${P} = ${P} + 1; end` });
      else edits.push({ at: passFrom, to: passTo!, insert: `begin ${P} = ${P} + 1; ${text.slice(passFrom, passTo!)} end` });
      // Fail action.
      if (elseAt === null) {
        // `assert (c);` or `assert (c) pass;`: add the else the engine would otherwise imply ($error).
        const semi = passFrom === null ? skipWs(m, condEnd) : -1;
        if (semi >= 0 && m[semi] === ";") edits.push({ at: semi, to: semi + 1, insert: ` else begin ${F} = ${F} + 1; $error; end` });
        else edits.push({ at: passTo!, to: passTo!, insert: ` else begin ${F} = ${F} + 1; $error; end` });
      } else edits.push({ at: failFrom!, to: failTo!, insert: `begin ${F} = ${F} + 1; ${text.slice(failFrom!, failTo!)} end` });
    }
    for (const [at, nums] of decls) {
      const vars = nums.map((i) => `__sta_p${i} = 0, __sta_f${i} = 0`).join(", ");
      const shows = nums.map((i) => `$display("${ASSERT_MARKER} ${i} %0d %0d", __sta_p${i}, __sta_f${i});`).join(" ");
      edits.push({ at, to: at, insert: ` int ${vars}; final begin ${shows} end` });
    }
    edits.sort((a, b) => b.at - a.at || b.to - a.to);
    let out = text;
    for (const e of edits) out = out.slice(0, e.at) + e.insert + out.slice(e.to);
    outFiles.push({ name: f.name, text: out });
  }
  return { files: outFiles, sites };
}

/** Removes the counter lines from printed output. */
export function stripAssertMarkers(text: string): string {
  return text.replace(MARKER_LINE, "").replace(/\n{3,}/g, "\n\n");
}

/** Reads the counter lines (one per module instance and assertion), summed per assertion. */
export function readAssertCounts(output: string): Map<number, { pass: number; fail: number }> {
  const out = new Map<number, { pass: number; fail: number }>();
  for (const x of output.matchAll(MARKER_LINE)) {
    const id = Number(x[1]);
    const cur = out.get(id) ?? { pass: 0, fail: 0 };
    cur.pass += Number(x[2]);
    cur.fail += Number(x[3]);
    out.set(id, cur);
  }
  return out;
}

/**
 * Each site's status. `ranToEnd`: the run ended on its own, so the final blocks printed. `errorLines`: file:line of
 * every ERROR/FATAL the run printed (a failure of an uncounted assertion still shows up there).
 */
export function assertionResults(sites: AssertionSite[], output: string, opts: { ranToEnd: boolean; refused: boolean; countsAvailable?: boolean }): AssertionResult[] {
  const counts = opts.countsAvailable === false ? new Map<number, { pass: number; fail: number }>() : readAssertCounts(output);
  const countsOk = opts.countsAvailable !== false;
  const errors: { file: string; line: number; text: string }[] = [];
  for (const x of output.matchAll(/^(?:ERROR|FATAL|WARNING): ([^:\s]+):(\d+): ?(.*)$/gm)) errors.push({ file: x[1].replace(/^\.\//, ""), line: Number(x[2]), text: x[3] });
  return sites.map((s): AssertionResult => {
    const r = { file: s.file, line: s.line, label: s.label, kind: s.kind, pass_count: 0, fail_count: 0 };
    if (s.kind !== "immediate") return { ...r, status: "unsupported", message: s.reason };
    if (opts.refused) return { ...r, status: "not-executed", message: "The run was refused before it started." };
    const errs = errors.filter((e) => (e.file === s.file || s.file.endsWith(`/${e.file}`)) && e.line >= s.line && e.line <= s.endLine);
    const c = counts.get(s.id);
    if (s.instrumented && c && opts.ranToEnd) {
      const status: AssertionStatus = c.fail > 0 ? "failed" : c.pass > 0 ? "passed" : "not-executed";
      return { ...r, status, pass_count: c.pass, fail_count: c.fail, ...(errs[0]?.text ? { message: errs[0].text.slice(0, 300) } : {}) };
    }
    if (errs.length) return { ...r, status: "failed", fail_count: errs.length, message: (errs[0].text || "Assertion failed").slice(0, 300) };
    if (s.instrumented && opts.ranToEnd && countsOk && !c) return { ...r, status: "not-executed", message: "Its module was never instantiated in this run." };
    return {
      ...r,
      status: "unobservable",
      message: !opts.ranToEnd
        ? "The run stopped before the end, so pass counts weren't collected. No failure was printed."
        : !countsOk
          ? "The output was cut at the Chip Lab limit, so pass counts were lost. No failure was printed."
          : (s.reason ?? "No failure was printed, but passes can't be counted here."),
    };
  });
}

export const ASSERTION_STATUS_TEXT: Record<AssertionStatus, string> = {
  passed: "Passed",
  failed: "Failed",
  "not-executed": "Not executed",
  unsupported: "Not supported",
  unobservable: "Ran, not countable",
  disabled: "Disabled",
};

export function summarizeAssertions(results: AssertionResult[]) {
  const by = (s: AssertionStatus) => results.filter((r) => r.status === s).length;
  return { total: results.length, passed: by("passed"), failed: by("failed"), notExecuted: by("not-executed"), unsupported: by("unsupported"), unobservable: by("unobservable"), disabled: by("disabled") };
}

/**
 * A simulation result with the counter lines removed from its output and, for a run that ended on its own, the
 * passed assertions added as checks (each was really evaluated and held, so it is a genuine check). Failures are
 * already checks (the engine's ERROR lines); limits, timeouts and cancels keep their verdict.
 */
export function withAssertions(r: SimulationResult, results: AssertionResult[]): SimulationResult {
  const out: SimulationResult = {
    ...r,
    stdout: stripAssertMarkers(r.stdout),
    ...(r.streams ? { streams: { stdout: stripAssertMarkers(r.streams.stdout), stderr: r.streams.stderr } } : {}),
  };
  if (r.outcome !== "completed") return out;
  const passed: CheckResult[] = results
    .filter((a) => a.status === "passed")
    .map((a) => ({ source: "assertion", status: "pass", label: `assert${a.label ? ` ${a.label}` : ""} held ${a.pass_count} time${a.pass_count === 1 ? "" : "s"}`, file: a.file, line: a.line }));
  if (!passed.length) return out;
  return { ...out, verdict: decideVerdict({ checks: [...r.verdict.checks, ...passed], ranToEnd: true }) };
}

/** The assertion section of a run log. */
export function assertionLog(results: AssertionResult[]): string {
  if (!results.length) return "ASSERTIONS: none found";
  const s = summarizeAssertions(results);
  const lines = [
    `ASSERTIONS: ${s.total} found · ${s.passed} passed · ${s.failed} failed · ${s.notExecuted} not executed · ${s.unsupported} not supported · ${s.unobservable} not countable · ${s.disabled} disabled`,
  ];
  for (const a of results)
    lines.push(`  ${ASSERTION_STATUS_TEXT[a.status].toUpperCase().padEnd(18)} ${a.label ? `${a.label} ` : ""}${a.file}:${a.line} (${a.kind}) passed ${a.pass_count}, failed ${a.fail_count}${a.message ? ` · ${a.message}` : ""}`);
  return lines.join("\n");
}
