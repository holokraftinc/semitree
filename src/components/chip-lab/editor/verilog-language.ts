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

/** Token colours, from the site's tokens (plus --code-number and --code-operator, set in globals.css). */
export const chipLabHighlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], color: "rgb(var(--brand))", fontWeight: "600" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "rgb(var(--muted-foreground))", fontStyle: "italic" },
  { tag: [t.number, t.integer, t.float], color: "rgb(var(--code-number, var(--info)))" },
  { tag: [t.string, t.special(t.string)], color: "rgb(var(--success))" },
  { tag: t.operator, color: "rgb(var(--code-operator, var(--foreground)))" },
  // wire, reg, logic, int and the other data types.
  { tag: [t.typeName], color: "rgb(var(--info))", fontWeight: "500" },
  // The module named at the start of an instance.
  { tag: [t.className], color: "rgb(var(--info))" },
  // The name being declared: module counter, interface bus_if, function parity.
  { tag: [t.definition(t.variableName)], color: "rgb(var(--foreground))", fontWeight: "700" },
  // `define macros, `timescale and other compiler directives; $display, $finish and other system tasks.
  { tag: [t.macroName, t.processingInstruction, t.standard(t.variableName), t.meta, t.atom, t.bool], color: "rgb(var(--warning))" },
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

const words = (s: string) => new Set(s.split(" "));
const DATA_TYPES = words("wire reg integer real realtime time tri tri0 tri1 triand trior trireg wand wor supply0 supply1 signed unsigned genvar event");
const SV_DATA_TYPES = words("logic bit byte int shortint longint shortreal string chandle void uwire var enum struct union");
/** Words followed by the name they declare. */
const NAMING = words("module macromodule interface package program class primitive checker covergroup property sequence modport");
/** Block words that don't open a block after one of these: `wait fork;`, `virtual interface bus_if b;`, `assert property (…)`. */
const NOT_A_BLOCK: Record<string, Set<string>> = {
  fork: words("wait disable"),
  interface: words("virtual"),
  class: words("typedef interface"),
  property: words("assert assume cover restrict"),
  sequence: words("cover"),
  function: words("pure extern with"),
  task: words("pure extern"),
};
/** An instance at the start of a line: `alu u_alu (`, `alu #(`. */
const INSTANCE = /^[A-Za-z_][\w$]*(\s*#\s*\(|\s+[A-Za-z_][\w$]*\s*(\[[^\]]*\]\s*)?\()/;

interface HdlState {
  base: { context: unknown; tokenize: unknown; [k: string]: unknown };
  /** The word before this one, and the one before that. */
  prev: string;
  /** The next name is one being declared. */
  naming: boolean;
}
const base = verilog as StreamParser<HdlState["base"]>;

/**
 * The Verilog and SystemVerilog modes. Both use the stream mode's tokeniser and block indentation, and refine them:
 * data types, operators, declared names, instances, macros and system tasks each get their own token, and words that
 * look like a block but don't open one (`wait fork`, `virtual interface`, `assert property`) don't change the indentation.
 *
 * "verilog-2005": words that are keywords only in SystemVerilog (logic, always_ff, class, ...) are ordinary names, for
 * colouring and for indentation. A .v file then looks like what the compiler will accept as Verilog.
 */
function hdlMode(name: string, verilog2005: boolean): StreamParser<HdlState> {
  return {
    ...(base as unknown as StreamParser<HdlState>),
    name,
    startState: (unit) => ({ base: base.startState!(unit), prev: "", naming: false }),
    copyState: (s) => ({ ...s, base: { ...s.base } }),
    indent: (s, after, cx) => base.indent!(s.base, after, cx),
    token(stream, s) {
      const lineStart = !stream.string.slice(0, stream.pos).trim();
      const context = s.base.context;
      const instance = lineStart && !!stream.match(INSTANCE, false);
      const style = base.token(stream, s.base);
      const word = stream.current();
      if (style === "comment" || style === "string" || style === "number" || !word.trim()) return style;
      if (style === "keyword") {
        const svOnly = SV_ONLY_KEYWORDS.has(word) || SV_DATA_TYPES.has(word);
        const plainName = verilog2005 && svOnly;
        if (plainName || NOT_A_BLOCK[word]?.has(s.prev)) s.base.context = context;
        if (plainName) {
          const named = s.naming;
          s.naming = false;
          s.prev = word;
          return named ? "variableName.definition" : "variableName";
        }
        const prev = s.prev;
        s.prev = word;
        s.naming = NAMING.has(word) && !NOT_A_BLOCK[word]?.has(prev);
        return DATA_TYPES.has(word) || SV_DATA_TYPES.has(word) ? "typeName" : "keyword";
      }
      if (style === "variable") {
        const named = s.naming;
        s.naming = false;
        s.prev = word;
        return named ? "variableName.definition" : instance ? "className" : "variableName";
      }
      s.naming = false;
      s.prev = "";
      if (style === "def") return word[0] === "`" ? "macroName" : word === "#" ? "operator" : "number"; // `X, #, #10
      if (style === "meta") return word[0] === "$" ? "variableName.standard" : "operator";
      return style;
    },
  };
}
const verilogClassic = StreamLanguage.define(hdlMode("verilog", false));
const verilog2005 = StreamLanguage.define(hdlMode("verilog-2005", true));
const systemVerilog = StreamLanguage.define(hdlMode("systemverilog", false));
const vhdlLanguage = StreamLanguage.define(vhdl as StreamParser<unknown>);

/** Which language an editor shows: the classic editor's three, plus the workspace's per-file modes. */
export type ChipLabEditorMode = EditorLanguage | "verilog-2005" | "markdown" | "text";

/** Everything language-specific, as one CodeMirror extension. */
export function chipLabLanguage(lang: ChipLabEditorMode): Extension {
  if (lang === "markdown" || lang === "text") return [syntaxHighlighting(chipLabHighlight)];
  return [
    lang === "vhdl" ? vhdlLanguage : lang === "verilog-2005" ? verilog2005 : lang === "systemverilog" ? systemVerilog : verilogClassic,
    syntaxHighlighting(chipLabHighlight),
    foldService.of(lang === "vhdl" ? indentFoldRange : verilogFoldRange),
  ];
}
