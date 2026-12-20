/**
 * Language support for the Chip Lab editor: Verilog/SystemVerilog (and VHDL) colouring, indentation and folding.
 *
 * Built on CodeMirror's stream-parser modes from @codemirror/legacy-modes (MIT), which are small and need no
 * grammar build step: the Verilog mode knows Verilog-2005 and SystemVerilog keywords and indents begin/end,
 * module/endmodule, case/endcase and the other block pairs. Folding is our own: a scan for the same block pairs.
 * Colours come from the site's design tokens (CSS variables), so light and dark themes both work.
 */
import { foldService, HighlightStyle, StreamLanguage, syntaxHighlighting, type StreamParser } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { verilog } from "@codemirror/legacy-modes/mode/verilog";
import { vhdl } from "@codemirror/legacy-modes/mode/vhdl";
import { tags as t } from "@lezer/highlight";
import type { EditorLanguage } from "./editor-types";
import { SV_ONLY_KEYWORDS } from "@/features/chip-lab/workspace/sv-support";

/** Token colours. Each maps to a site token; nothing here is a new palette. */
export const chipLabHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], color: "rgb(var(--brand))", fontWeight: "600" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "rgb(var(--muted-foreground))", fontStyle: "italic" },
  { tag: [t.number, t.integer, t.float], color: "rgb(var(--info))" },
  { tag: [t.string, t.special(t.string)], color: "rgb(var(--success))" },
  // `define macros, `timescale and other compiler directives.
  { tag: [t.definition(t.variableName), t.macroName, t.processingInstruction], color: "rgb(var(--warning))" },
  // $display, $finish and other system tasks.
  { tag: [t.meta, t.atom, t.bool], color: "rgb(var(--warning))" },
  { tag: [t.typeName, t.className], color: "rgb(var(--info))" },
  { tag: t.invalid, color: "rgb(var(--danger))" },
]);

// ---------------------------------------------------------------------------------------------------------------
// Folding: begin…end, module…endmodule, case…endcase and friends.
// ---------------------------------------------------------------------------------------------------------------

/** Openers and the closers that end them. */
const VERILOG_BLOCKS: Record<string, string[]> = {
  begin: ["end"],
  module: ["endmodule"],
  macromodule: ["endmodule"],
  case: ["endcase"],
  casex: ["endcase"],
  casez: ["endcase"],
  function: ["endfunction"],
  task: ["endtask"],
  generate: ["endgenerate"],
  fork: ["join", "join_any", "join_none"],
  specify: ["endspecify"],
  primitive: ["endprimitive"],
  table: ["endtable"],
  interface: ["endinterface"],
  package: ["endpackage"],
  class: ["endclass"],
  program: ["endprogram"],
  covergroup: ["endgroup"],
};
const CLOSERS = new Set(Object.values(VERILOG_BLOCKS).flat());

/** How far a fold scan looks ahead; keeps typing fast in very long files. */
const MAX_FOLD_SCAN_LINES = 5000;

/** Words of a line with comments and strings removed. `inBlock` carries a /* comment across lines. */
export function codeWords(line: string, inBlock: boolean): { words: string[]; inBlock: boolean } {
  let code = "";
  let i = 0;
  while (i < line.length) {
    if (inBlock) {
      const end = line.indexOf("*/", i);
      if (end < 0) return { words: tokenize(code), inBlock: true };
      inBlock = false;
      i = end + 2;
      code += " ";
      continue;
    }
    const ch = line[i];
    if (ch === "/" && line[i + 1] === "/") break;
    if (ch === "/" && line[i + 1] === "*") {
      inBlock = true;
      i += 2;
      continue;
    }
    if (ch === '"') {
      const end = line.indexOf('"', i + 1);
      i = end < 0 ? line.length : end + 1;
      code += " ";
      continue;
    }
    code += ch;
    i++;
  }
  return { words: tokenize(code), inBlock };
}

function tokenize(code: string): string[] {
  // `begin` in `\`ifdef` lines and escaped identifiers are rare in teaching code; words are enough here.
  return code.match(/[A-Za-z_][A-Za-z0-9_$]*/g) ?? [];
}

/** Whether line `n` starts inside a block comment (scans back to the nearest line that can tell). */
function startsInComment(state: EditorState, n: number): boolean {
  let inBlock = false;
  const from = Math.max(1, n - 400);
  for (let i = from; i < n; i++) inBlock = codeWords(state.doc.line(i).text, inBlock).inBlock;
  return inBlock;
}

/**
 * The fold range for a Verilog line: from the end of a line that opens a block (and doesn't close it on the same
 * line) to the end of the line before its closer, so `end`/`endmodule` stays visible.
 */
export function verilogFoldRange(state: EditorState, lineStart: number): { from: number; to: number } | null {
  const first = state.doc.lineAt(lineStart);
  let inBlock = startsInComment(state, first.number);
  const head = codeWords(first.text, inBlock);
  // Net depth of the opener line itself; only fold when it leaves a block open.
  let depth = 0;
  for (const w of head.words) {
    if (VERILOG_BLOCKS[w]) depth++;
    else if (CLOSERS.has(w)) depth = Math.max(0, depth - 1);
  }
  if (depth <= 0) return null;
  inBlock = head.inBlock;
  const last = Math.min(state.doc.lines, first.number + MAX_FOLD_SCAN_LINES);
  for (let n = first.number + 1; n <= last; n++) {
    const line = state.doc.line(n);
    const r = codeWords(line.text, inBlock);
    inBlock = r.inBlock;
    for (const w of r.words) {
      if (VERILOG_BLOCKS[w]) depth++;
      else if (CLOSERS.has(w) && --depth === 0) {
        const to = state.doc.line(n - 1).to;
        return to > first.to ? { from: first.to, to } : null;
      }
    }
  }
  return null;
}

/** VHDL folding: by indentation, which VHDL teaching code follows closely. */
function indentFoldRange(state: EditorState, lineStart: number): { from: number; to: number } | null {
  const first = state.doc.lineAt(lineStart);
  const ind = (s: string) => s.length - s.trimStart().length;
  if (!first.text.trim()) return null;
  const base = ind(first.text);
  let end = first.number;
  for (let n = first.number + 1; n <= state.doc.lines; n++) {
    const text = state.doc.line(n).text;
    if (!text.trim()) continue;
    if (ind(text) <= base) break;
    end = n;
  }
  if (end === first.number) return null;
  return { from: first.to, to: state.doc.line(end).to };
}

/**
 * Verilog-2005 only: the same stream mode, but words that are keywords only in SystemVerilog (logic, always_ff,
 * class, ...) are coloured as ordinary names. A .v file then looks like what the compiler will accept as Verilog,
 * and a .sv file shows the full SystemVerilog keyword set.
 */
const verilog2005: StreamParser<unknown> = {
  ...(verilog as StreamParser<unknown>),
  name: "verilog-2005",
  token(stream, state) {
    const style = (verilog as StreamParser<unknown>).token(stream, state);
    if (style === "keyword" && SV_ONLY_KEYWORDS.has(stream.current())) return "variableName";
    return style;
  },
};

/** Which language an editor shows: the classic editor's three, plus the workspace's per-file modes. */
export type ChipLabEditorMode = EditorLanguage | "verilog-2005" | "markdown" | "text";

/** Everything language-specific, as one CodeMirror extension. */
export function chipLabLanguage(lang: ChipLabEditorMode): Extension {
  if (lang === "markdown" || lang === "text") return [syntaxHighlighting(chipLabHighlight)];
  const mode = (lang === "vhdl" ? vhdl : lang === "verilog-2005" ? verilog2005 : verilog) as StreamParser<unknown>;
  return [
    StreamLanguage.define(mode),
    syntaxHighlighting(chipLabHighlight),
    foldService.of(lang === "vhdl" ? indentFoldRange : verilogFoldRange),
  ];
}
