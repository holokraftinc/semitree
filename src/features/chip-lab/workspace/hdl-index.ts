/**
 * RTL Studio's reading of a project: what each Verilog/SystemVerilog file declares and where names are used.
 *
 * This is a lightweight scan of the text, not a compiler front end or a language server. It reads modules,
 * interfaces, packages, programs and classes with their ports, parameters, signals, types, functions, tasks and
 * instances, plus `include and `define lines, and it answers "where is this name declared?" and "where is it used?".
 *
 * What it can't know (it doesn't elaborate the design) it leaves out, so an answer is a real place in the text:
 *   - `ifdef: both branches are read; the compiler uses one
 *   - names made by macros, and text inside `define bodies, are not read
 *   - hierarchical names (dut.u1.count) are not followed
 *   - a name declared again in an inner begin…end or generate block is not told apart from the module's own name
 * docs/CHIP_LAB_RTL_STUDIO.md lists these for learners' teachers and for the next phase.
 */
import { isHdl } from "./project-files";
import { resolveInclude } from "./project-build";

export type UnitKind = "module" | "interface" | "package" | "program" | "class";
export type SymbolKind = UnitKind | "port" | "parameter" | "localparam" | "signal" | "type" | "enum value" | "function" | "task" | "instance" | "genvar" | "modport" | "macro";

export interface HdlSymbol {
  name: string;
  kind: SymbolKind;
  file: string;
  /** Character offset of the name in the file, and its line (from 1). */
  at: number;
  line: number;
  /** How it is declared, for lists and tooltips: "input wire [7:0]", "= 8". */
  detail: string;
}

export interface HdlInstance extends HdlSymbol {
  /** The module or interface it is an instance of, and where that name is written. */
  of: string;
  ofAt: number;
  /** The span of its parameter and port connections. */
  end: number;
}

export interface HdlUnit extends HdlSymbol {
  kind: UnitKind;
  end: number;
  symbols: HdlSymbol[];
  instances: HdlInstance[];
  /** Packages imported inside the unit (or before it in the file). */
  imports: string[];
  /** Ranges of functions and tasks, with the names each declares for itself. */
  scopes: { from: number; to: number; names: Set<string> }[];
}

export interface HdlFileIndex {
  path: string;
  text: string;
  units: HdlUnit[];
  /** Declarations outside any unit (typedefs or functions in an include file) and `define macros. */
  loose: HdlSymbol[];
  macros: HdlSymbol[];
  includes: { name: string; line: number; at: number }[];
  words: Word[];
  lineStarts: number[];
}

interface Word {
  text: string;
  at: number;
}

const UNIT_END: Record<string, UnitKind> = { endmodule: "module", endinterface: "interface", endpackage: "package", endprogram: "program", endclass: "class" };
const words = (s: string) => new Set(s.split(" "));
const NETS = words("wire reg logic tri tri0 tri1 triand trior trireg wand wor uwire supply0 supply1 integer int bit byte shortint longint real realtime shortreal time string event chandle var");
const DIRS = words("input output inout ref");
const QUALIFIERS = words("signed unsigned automatic static const local protected scalared vectored rand randc");
/** Reserved words: never the name of something. */
export const HDL_KEYWORDS = words(
  "always always_comb always_ff always_latch and assert assign assume automatic before begin bind bins binsof bit break buf bufif0 bufif1 byte case casex casez cell chandle checker class clocking cmos config const constraint context continue cover covergroup coverpoint cross deassign default defparam design disable dist do edge else end endcase endchecker endclass endclocking endconfig endfunction endgenerate endgroup endinterface endmodule endpackage endprimitive endprogram endproperty endspecify endsequence endtable endtask enum event expect export extends extern final first_match for force foreach forever fork function generate genvar if iff ifnone ignore_bins illegal_bins implements import initial inout input inside int integer interface intersect join join_any join_none large liblist library local localparam logic longint macromodule matches medium modport module nand negedge new nmos nor not notif0 notif1 null or output package packed parameter pmos posedge primitive priority program property protected pull0 pull1 pulldown pullup pure rand randc randcase randsequence rcmos real realtime ref reg release repeat return rnmos rpmos rtran scalared sequence shortint shortreal signed small solve specify specparam static string strong0 strong1 struct super supply0 supply1 table tagged task this throughout time timeprecision timeunit tran tri tri0 tri1 triand trior trireg type typedef union unique unique0 unsigned use uwire var vectored virtual void wait wait_order wand weak0 weak1 while wildcard wire with within wor xnor xor macromodule",
);

/** The text with comments, strings and compiler directive lines (`define bodies included) blanked out (same length, same lines), so offsets still fit. */
export function maskText(src: string): string {
  const out: string[] = [];
  let i = 0;
  let from = 0;
  const blank = (a: number, b: number) => {
    out.push(src.slice(from, a), src.slice(a, b).replace(/[^\n]/g, " "));
    from = b;
  };
  const re = /\/\/|\/\*|"|`(?:define|include|timescale|ifdef|ifndef|elsif|undef|default_nettype|pragma|line)\b|`(?:else|endif|resetall|celldefine|endcelldefine)\b/g;
  let m: RegExpExecArray | null;
  while ((re.lastIndex = i, m = re.exec(src))) {
    const s = m.index;
    let e: number;
    if (m[0] === "//") {
      e = src.indexOf("\n", s);
      if (e < 0) e = src.length;
      blank(s, e);
    } else if (m[0] === "/*") {
      e = src.indexOf("*/", s + 2);
      e = e < 0 ? src.length : e + 2;
      blank(s, e);
    } else if (m[0] === '"') {
      e = s + 1;
      while (e < src.length && src[e] !== '"' && src[e] !== "\n") e += src[e] === "\\" ? 2 : 1;
      e = Math.min(src.length, e + 1);
      blank(s, e);
    } else if (/^`[erc]/.test(m[0]) && m[0] !== "`elsif") {
      e = s + m[0].length;
      blank(s, e);
    } else {
      e = s;
      // The whole directive, following lines continued with a backslash.
      for (;;) {
        const nl = src.indexOf("\n", e);
        if (nl < 0) {
          e = src.length;
          break;
        }
        const cont = /\\\r?$/.test(src.slice(Math.max(s, nl - 2), nl));
        e = cont ? nl + 1 : nl;
        if (!cont) break;
      }
      const comment = src.slice(s, e).indexOf("/*");
      if (comment > 0) e = s + comment;
      blank(s, e);
    }
    i = Math.max(e, s + 1);
  }
  out.push(src.slice(from));
  return out.join("");
}

interface Tok {
  t: string;
  at: number;
  /** An ordinary name (not a keyword, number, directive or system task). */
  id: boolean;
}

function tokenize(masked: string): Tok[] {
  const out: Tok[] = [];
  const re = /\\[^\s]+|[`$]?[A-Za-z_][A-Za-z0-9_$]*|(?:\d[\d_]*)?\s?'[sS]?[bBoOdDhH]\s*[0-9a-fA-FxXzZ?_]+|\d[\w.]*|::|<=|>=|==|[^\s]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked))) {
    const t = m[0];
    out.push({ t, at: m.index, id: /^[A-Za-z_\\]/.test(t) && !HDL_KEYWORDS.has(t) });
  }
  return out;
}

const OPEN: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** The index of the token that closes the bracket at `i` (or the last token when it is never closed). */
function closing(k: Tok[], i: number): number {
  let depth = 0;
  for (let j = i; j < k.length; j++) {
    if (OPEN[k[j].t]) depth++;
    else if (k[j].t === ")" || k[j].t === "]" || k[j].t === "}") {
      if (--depth === 0) return j;
    }
  }
  return k.length - 1;
}

/** Token ranges between top-level commas in [from, to). */
function commaParts(k: Tok[], from: number, to: number): [number, number][] {
  const out: [number, number][] = [];
  let s = from;
  for (let j = from; j < to; j++) {
    if (OPEN[k[j].t]) j = Math.min(to, closing(k, j));
    else if (k[j].t === ",") {
      out.push([s, j]);
      s = j + 1;
    }
  }
  if (s < to) out.push([s, to]);
  return out;
}

/** In one declaration part ("wire [3:0] a = 1", "b [0:3]"), the declared name: the last top-level name before "=". */
function declared(k: Tok[], from: number, to: number): { name: Tok; index: number; value: number } | null {
  let name = -1;
  for (let j = from; j < to; j++) {
    const t = k[j].t;
    if (t === "=") return name < 0 ? null : { name: k[name], index: name, value: j + 1 };
    if (OPEN[t]) j = closing(k, j);
    else if (k[j].id) name = j;
  }
  return name < 0 ? null : { name: k[name], index: name, value: -1 };
}

const squeeze = (s: string) => {
  const t = s.trim().replace(/\s+/g, " ");
  return t.length > 80 ? `${t.slice(0, 77)}...` : t;
};

function readFile(path: string, text: string): HdlFileIndex {
  const masked = maskText(text);
  const k = tokenize(masked);
  const lineStarts = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) lineStarts.push(i + 1);
  const lineAt = (at: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const sym = (name: Tok, kind: SymbolKind, detail = ""): HdlSymbol => ({ name: name.t, kind, file: path, at: name.at, line: lineAt(name.at), detail });
  const src = (a: number, b: number) => (a < b ? squeeze(text.slice(k[a].at, k[b - 1].at + k[b - 1].t.length)) : "");

  const units: HdlUnit[] = [];
  const loose: HdlSymbol[] = [];
  const fileImports: string[] = [];
  const stack: HdlUnit[] = [];
  let scope: { from: number; to: number; names: Set<string> } | null = null;
  const cur = () => stack[stack.length - 1];
  const put = (s: HdlSymbol) => {
    if (scope) scope.names.add(s.name);
    else if (cur()) {
      const list = cur().symbols;
      // Old-style ports: "module m(a); input a; wire a;" is one port, described by its direction.
      const same = list.findIndex((x) => x.name === s.name && x.kind === "port");
      if (same >= 0) {
        if (s.kind === "port") list[same] = s;
        return;
      }
      list.push(s);
    } else loose.push(s);
  };

  /** A list of declarations ending at token `end`; the first part carries the type. Returns nothing. */
  const declare = (from: number, end: number, kind: SymbolKind) => {
    let prefix = "";
    commaParts(k, from, end).forEach(([a, b], n) => {
      const d = declared(k, a, b);
      if (!d) return;
      if (n === 0) prefix = src(a, d.index);
      const isParam = kind === "parameter" || kind === "localparam";
      put(sym(d.name, kind, isParam && d.value >= 0 ? `= ${src(d.value, b)}` : prefix));
    });
  };
  const semicolon = (from: number) => {
    let j = from;
    while (j < k.length && k[j].t !== ";") j = OPEN[k[j].t] ? closing(k, j) + 1 : j + 1;
    return Math.min(j, k.length);
  };

  /** Ports between the parentheses at `open`. */
  const readPorts = (open: number) => {
    const close = closing(k, open);
    let dir = "";
    let prefix = "";
    for (const [a, b] of commaParts(k, open + 1, close)) {
      const d = declared(k, a, b);
      if (!d || k[a].t === ".") continue;
      if (DIRS.has(k[a].t)) {
        dir = k[a].t;
        prefix = src(a, d.index);
      } else if (d.index > a) prefix = k[a].id || k[a].t === "interface" ? src(a, d.index) : `${dir} ${src(a, d.index)}`.trim();
      put(sym(d.name, "port", prefix));
    }
    return close;
  };

  /** Enum members and the new name of "typedef …;" */
  const readTypedef = (from: number) => {
    const end = semicolon(from);
    for (let j = from; j < end; j++) if (k[j].t === "{" && src(from, j).startsWith("enum")) {
      const c = closing(k, j);
      for (const [a, b] of commaParts(k, j + 1, c)) if (k[a]?.id) put(sym(k[a], "enum value", b > a + 1 ? src(a + 1, b) : ""));
      j = c;
    }
    let name = -1;
    for (let j = from; j < end; j++) {
      if (OPEN[k[j].t]) j = closing(k, j);
      else if (k[j].id) name = j;
    }
    if (name > from && !["class", "interface"].includes(k[from].t)) put(sym(k[name], "type", src(from, name)));
    return end;
  };

  let start = true; // at the start of a statement or module item
  let i = 0;
  while (i < k.length) {
    const { t, id } = k[i];
    const atStart = start;
    start = false;

    const kind: UnitKind | null = t === "module" || t === "macromodule" ? "module" : t === "interface" || t === "package" || t === "program" || t === "class" ? t : null;
    if (kind && atStart) {
      let j = i + 1;
      while (k[j] && (k[j].t === "automatic" || k[j].t === "static")) j++;
      if (!k[j]?.id) {
        i = j;
        continue;
      }
      const unit: HdlUnit = { ...sym(k[j], kind), kind, end: text.length, symbols: [], instances: [], imports: [...fileImports], scopes: [] };
      units.push(unit);
      stack.push(unit);
      j++;
      if (kind !== "package") {
        while (k[j]?.t === "import") {
          const e = semicolon(j);
          for (let x = j; x + 1 < e; x++) if (k[x].id && k[x + 1].t === "::") unit.imports.push(k[x].t);
          j = e + 1;
        }
        if (k[j]?.t === "#" && k[j + 1]?.t === "(") {
          const c = closing(k, j + 1);
          let mode: SymbolKind = "parameter";
          for (const [a, b] of commaParts(k, j + 2, c)) {
            if (k[a].t === "localparam") mode = "localparam";
            else if (k[a].t === "parameter") mode = "parameter";
            const d = declared(k, a, b);
            if (d) put(sym(d.name, mode, d.value >= 0 ? `= ${src(d.value, b)}` : ""));
          }
          j = c + 1;
        }
        if (k[j]?.t === "(") j = readPorts(j) + 1;
      }
      i = semicolon(j) + 1;
      start = true;
      continue;
    }
    if (UNIT_END[t]) {
      // The nearest open unit of that kind; anything left open inside it ends here too.
      let at = stack.length - 1;
      while (at >= 0 && stack[at].kind !== UNIT_END[t]) at--;
      if (at >= 0) for (const u of stack.splice(at)) u.end = k[i].at + t.length;
      scope = null;
      i += k[i + 1]?.t === ":" ? 3 : 1;
      start = true;
      continue;
    }
    if ((t === "extern" || t === "import" || t === "export") && atStart) {
      const e = semicolon(i);
      if (t === "import") for (let x = i; x + 1 < e; x++) if (k[x].id && k[x + 1].t === "::") (cur()?.imports ?? fileImports).push(k[x].t);
      i = e + 1;
      start = true;
      continue;
    }
    if (t === "function" || t === "task") {
      const e = semicolon(i);
      const paren = k.findIndex((x, n) => n > i && n < e && x.t === "(");
      const d = declared(k, i + 1, paren > 0 ? paren : e);
      if (d) {
        put(sym(d.name, t, src(i + 1, d.index)));
        const sc = { from: k[i].at, to: text.length, names: new Set<string>() };
        cur()?.scopes.push(sc);
        scope = sc;
        if (paren > 0) for (const [a, b] of commaParts(k, paren + 1, closing(k, paren))) {
          const p = declared(k, a, b);
          if (p) sc.names.add(p.name.t);
        }
      }
      i = e + 1;
      start = true;
      continue;
    }
    if (t === "endfunction" || t === "endtask") {
      if (scope) scope.to = k[i].at;
      scope = null;
      i += k[i + 1]?.t === ":" ? 3 : 1;
      start = true;
      continue;
    }
    if (atStart) {
      if (t === "typedef") {
        i = readTypedef(i + 1) + 1;
        start = true;
        continue;
      }
      if (t === "parameter" || t === "localparam" || t === "genvar" || t === "modport" || DIRS.has(t) || NETS.has(t) || t === "enum" || t === "struct" || QUALIFIERS.has(t)) {
        const e = semicolon(i);
        if (t === "modport") {
          for (const [a] of commaParts(k, i + 1, e)) if (k[a].id) put(sym(k[a], "modport", ""));
        } else {
          if (t === "enum") for (let j = i; j < e; j++) if (k[j].t === "{") {
            for (const [a, b] of commaParts(k, j + 1, closing(k, j))) if (k[a]?.id) put(sym(k[a], "enum value", b > a + 1 ? src(a + 1, b) : ""));
            break;
          }
          declare(i, e, t === "parameter" || t === "localparam" || t === "genvar" ? t : DIRS.has(t) ? "port" : "signal");
        }
        i = e + 1;
        start = true;
        continue;
      }
      if (id && cur()) {
        // "counter #(…) u1 (…), u2 (…);" is an instance; "state_t s, next;" is a variable of a named type.
        let j = i + 1;
        if (k[j]?.t === "::" && k[j + 1]?.id) j += 2;
        else if (k[j]?.t === "." && k[j + 1]?.id) j += 2;
        const plain = j === i + 1;
        if (k[j]?.t === "#" && k[j + 1]?.t === "(") j = closing(k, j + 1) + 1;
        const typeEnd = j;
        while (k[j]?.t === "[") j = closing(k, j) + 1;
        if (k[j]?.id) {
          let a = j + 1;
          while (k[a]?.t === "[") a = closing(k, a) + 1;
          if (k[a]?.t === "(" && plain && typeEnd === j) {
            const e = semicolon(i);
            for (const [x, y] of commaParts(k, j, e)) if (k[x]?.id && y > x + 1) {
              const s = sym(k[x], "instance", `instance of ${t}`);
              if (!scope) cur().instances.push({ ...s, of: t, ofAt: k[i].at, end: k[Math.min(e, k.length - 1)].at });
            }
            i = e + 1;
            start = true;
            continue;
          }
          if ([";", ",", "=", "["].includes(k[j + 1]?.t)) {
            const e = semicolon(i);
            for (const [x, y] of commaParts(k, j, e)) {
              const d = declared(k, x, y);
              if (d) put(sym(d.name, "signal", src(i, j)));
            }
            i = e + 1;
            start = true;
            continue;
          }
        }
      }
    }
    // Where the next statement or item can start.
    if (t === ";" || t === "begin" || t === "end" || t === "generate" || t === "endgenerate" || t === "else" || t === "fork" || t === "join" || t === "join_any" || t === "join_none" || t === "endcase") {
      start = true;
      if (k[i + 1]?.t === ":" && (t === "begin" || t === "end" || t === "fork")) i += 2;
    } else if (t === "(" ) {
      // Skip conditions and argument lists whole; an if (…) or for (…) can be followed by an instance.
      const c = closing(k, i);
      const before = k[i - 1]?.t;
      for (let j = i; j < c; j++) if (k[j].t === "genvar" && k[j + 1]?.id) put(sym(k[j + 1], "genvar", ""));
      if (before === "if" || before === "for") start = true;
      i = c;
    }
    i++;
  }

  const macros: HdlSymbol[] = [];
  const includes: HdlFileIndex["includes"] = [];
  if (text.includes("`")) {
    // On a copy without comments but with strings and `define lines kept.
    const re = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|`define\s+([A-Za-z_][A-Za-z0-9_$]*)([^\n]*)|`include\s+"([^"\n]+)"|"(?:\\.|[^"\\\n])*"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (m[1]) macros.push(sym({ t: m[1], at: m.index + m[0].indexOf(m[1], 7), id: true }, "macro", squeeze(m[2].replace(/\/\/.*$/, "").replace(/\\$/, "…"))));
      else if (m[3]) includes.push({ name: m[3], line: lineAt(m.index), at: m.index });
    }
  }
  return { path, text, units, loose, macros, includes, words: k.filter((x) => /^[A-Za-z_\\`]/.test(x.t)).map((x) => ({ text: x.t, at: x.at })), lineStarts };
}

const cache = new Map<string, HdlFileIndex>();
/** A file's index, kept until its text changes. */
export function indexFile(path: string, text: string): HdlFileIndex {
  const hit = cache.get(path);
  if (hit && hit.text === text) return hit;
  const f = readFile(path, text);
  if (cache.size >= 256) cache.clear();
  cache.set(path, f);
  return f;
}

export interface ProjectIndex {
  files: Record<string, HdlFileIndex>;
  units: HdlUnit[];
  includeDirs: string[];
  /** Every file's text, for resolving `include. */
  texts: Record<string, string>;
}

export function indexProject(texts: Record<string, string>, includeDirs: string[] = []): ProjectIndex {
  const files: Record<string, HdlFileIndex> = {};
  for (const p of Object.keys(texts).sort()) if (isHdl(p)) files[p] = indexFile(p, texts[p]);
  return { files, units: Object.values(files).flatMap((f) => f.units), includeDirs, texts };
}

export function lineOf(f: HdlFileIndex, at: number): number {
  let lo = 0;
  let hi = f.lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (f.lineStarts[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

/** The innermost unit around an offset. */
export const unitAt = (f: HdlFileIndex, at: number): HdlUnit | undefined => f.units.filter((u) => u.at <= at && at <= u.end).pop();

export interface Place {
  file: string;
  at: number;
  /** Length of the name there. */
  length: number;
  line: number;
}

export type Lookup =
  | { found: "symbols"; name: string; symbols: HdlSymbol[]; unit?: HdlUnit }
  | { found: "file"; name: string; file: string }
  | { found: "none"; name: string; why: string };

const NAME = /[A-Za-z0-9_$]/;

/** The name at (or just before) an offset, with its start. */
export function nameAt(text: string, at: number): { name: string; from: number } | null {
  let a = at;
  let b = at;
  while (a > 0 && NAME.test(text[a - 1])) a--;
  while (b < text.length && NAME.test(text[b])) b++;
  while (a < b && text[a] === "$") a++;
  if (a === b || !/[A-Za-z_]/.test(text[a])) return null;
  return { name: text.slice(a, b), from: a };
}

const membersOf = (u: HdlUnit): HdlSymbol[] => [...u.symbols, ...u.instances];

/** Where the name at an offset is declared. Says why when it can't tell, rather than guessing. */
export function findDeclaration(ix: ProjectIndex, path: string, at: number): Lookup {
  const f = ix.files[path];
  const none = (name: string, why: string): Lookup => ({ found: "none", name, why });
  if (!f) return none("", "Navigation works in Verilog and SystemVerilog files.");
  const line = lineOf(f, at);
  const inc = f.includes.find((x) => x.line === line);
  if (inc) {
    const target = resolveInclude(ix.texts, path, inc.name, ix.includeDirs);
    return target ? { found: "file", name: inc.name, file: target } : none(inc.name, `No file in the project matches \`include "${inc.name}". Check the include folders in the project settings.`);
  }
  const w = nameAt(f.text, at);
  if (!w) return none("", "Put the cursor on a name first.");
  const { name, from } = w;
  const macro = Object.values(ix.files).flatMap((x) => x.macros.filter((m) => m.name === name));
  if (f.text[from - 1] === "`" || f.macros.some((m) => m.at === from)) return macro.length ? { found: "symbols", name, symbols: macro } : none(name, `No \`define of ${name} in the project. It may be set in the project's macros.`);
  if (f.text[from - 1] === "$") return none(name, `$${name} is a built-in system task or function.`);
  if (!f.words.some((x) => x.at === from && x.text === name)) return none(name, "That is inside a comment, a string or a compiler directive, which navigation doesn't read.");
  if (HDL_KEYWORDS.has(name)) return none(name, `${name} is a language keyword.`);

  const unit = unitAt(f, from);
  const byName = (u: HdlUnit | undefined) => (u ? membersOf(u).filter((s) => s.name === name) : []);
  const before = f.text.slice(Math.max(0, from - 200), from);

  const scoped = /([A-Za-z_][A-Za-z0-9_$]*)\s*::\s*$/.exec(before);
  if (scoped) {
    const s = ix.units.filter((u) => u.name === scoped[1]).flatMap(byName);
    return s.length ? { found: "symbols", name, symbols: s } : none(name, `${scoped[1]} doesn't declare ${name} in this project.`);
  }
  if (/\.\s*$/.test(before)) {
    const inst = unit?.instances.find((x) => x.ofAt < from && from < x.end);
    if (inst && /[(,]\s*\.\s*$/.test(before)) {
      const s = ix.units.filter((u) => u.name === inst.of).flatMap((u) => u.symbols.filter((x) => x.name === name && (x.kind === "port" || x.kind === "parameter")));
      return s.length ? { found: "symbols", name, symbols: s, unit: ix.units.find((u) => u.name === inst.of) } : none(name, ix.units.some((u) => u.name === inst.of) ? `${inst.of} has no port or parameter called ${name}.` : `${inst.of} isn't declared in this project.`);
    }
    return none(name, "Names after a dot (hierarchical names, struct members) aren't followed.");
  }
  const sc = unit?.scopes.find((x) => x.from <= from && from <= x.to && x.names.has(name));
  if (sc) return none(name, `${name} is local to the function or task around it, whose own names aren't followed.`);
  const own = byName(unit);
  if (own.length) return { found: "symbols", name, symbols: own, unit };
  // The class inside a package, and so on: the units around this one.
  const outer = f.units.filter((u) => u !== unit && u.at <= from && from <= u.end).flatMap(byName);
  if (outer.length) return { found: "symbols", name, symbols: outer };
  const units = ix.units.filter((u) => u.name === name);
  if (units.length) return { found: "symbols", name, symbols: units };
  const imported = ix.units.filter((u) => u.kind === "package" && (unit?.imports ?? []).includes(u.name)).flatMap(byName);
  if (imported.length) return { found: "symbols", name, symbols: imported };
  const loose = [f, ...f.includes.map((x) => ix.files[resolveInclude(ix.texts, path, x.name, ix.includeDirs) ?? ""]).filter((x): x is HdlFileIndex => !!x)].flatMap((x) => x.loose.filter((s) => s.name === name));
  if (loose.length) return { found: "symbols", name, symbols: loose };
  return none(name, `No declaration of ${name} found in this project.`);
}

/** Everywhere the declared name at an offset is used, its declaration included. Matches inside comments never count. */
export function findReferences(ix: ProjectIndex, path: string, at: number): { name: string; what: string; places: Place[] } | { name: string; why: string } {
  const d = findDeclaration(ix, path, at);
  if (d.found === "none") return { name: d.name, why: d.why };
  if (d.found === "file") return { name: d.name, why: "Use Go to declaration to open an included file." };
  if (d.symbols.length > 1 && new Set(d.symbols.map((s) => s.kind)).size > 1) return { name: d.name, why: `${d.name} is declared in several ways, so its uses can't be told apart.` };
  const s = d.symbols[0];
  const places: Place[] = [];
  const add = (f: HdlFileIndex, x: number) => places.push({ file: f.path, at: x, length: s.name.length, line: lineOf(f, x) });
  const isUnit = s.kind === "module" || s.kind === "interface" || s.kind === "package" || s.kind === "program" || s.kind === "class";
  const owner = isUnit ? undefined : ix.units.filter((u) => u.file === s.file && membersOf(u).some((m) => m.at === s.at)).pop();
  for (const f of Object.values(ix.files)) {
    if (s.kind === "macro") {
      for (const m of f.macros) if (m.name === s.name) add(f, m.at);
      for (const w of f.words) if (w.text === `\`${s.name}`) add(f, w.at + 1);
      continue;
    }
    for (const w of f.words) {
      if (w.text !== s.name) continue;
      const before = f.text.slice(Math.max(0, w.at - 120), w.at);
      const dotted = /\.\s*$/.test(before);
      const u = unitAt(f, w.at);
      if (isUnit) {
        // Not a signal or instance that happens to share the name.
        if (dotted || (u && u.at !== w.at && membersOf(u).some((m) => m.name === s.name))) continue;
        add(f, w.at);
        continue;
      }
      if (owner && u === owner && f.path === owner.file) {
        if (dotted || u.scopes.some((x) => x.from <= w.at && w.at <= x.to && x.names.has(s.name))) continue;
        add(f, w.at);
      } else if (owner && dotted && (s.kind === "port" || s.kind === "parameter")) {
        const inst = u?.instances.find((x) => x.ofAt < w.at && w.at < x.end);
        if (inst?.of === owner.name && /[(,]\s*\.\s*$/.test(before)) add(f, w.at);
      } else if (owner?.kind === "package") {
        const viaScope = new RegExp(`\\b${owner.name.replace(/\$/g, "\\$")}\\s*::\\s*$`).test(before);
        const viaImport = !dotted && !!u?.imports.includes(owner.name) && !membersOf(u).some((m) => m.name === s.name);
        if (viaScope || viaImport) add(f, w.at);
      } else if (!owner && !dotted && f.path === s.file) add(f, w.at);
    }
  }
  return { name: s.name, what: s.kind, places };
}

/** Rows for a flat outline of a file: each unit, then what it declares. */
export const outlineOf = (f: HdlFileIndex | undefined): HdlUnit[] => f?.units ?? [];

// ---------------------------------------------------------------------------------------------- search

export interface SearchOptions {
  matchCase: boolean;
  wholeWord: boolean;
}
export interface SearchHit extends Place {
  /** The line's text, cut around the match, and where the match is in it. */
  preview: string;
  from: number;
}
export const MAX_HITS = 500;

function hitAt(path: string, text: string, at: number, length: number, line: number, lineStart: number): SearchHit {
  let end = text.indexOf("\n", at);
  if (end < 0) end = text.length;
  // Aligned columns take a lot of a narrow panel: runs of spaces before the match are shown as one.
  const before = text.slice(lineStart, at).trimStart().replace(/\s+/g, " ");
  const lead = before.length > 24 ? `…${before.slice(-22)}` : before;
  return { file: path, at, length, line, preview: `${lead}${text.slice(at, Math.min(end, at + 160))}`, from: lead.length };
}

/** Plain-text search over every file of the project. */
export function searchProject(texts: Record<string, string>, query: string, opts: SearchOptions): { hits: SearchHit[]; more: boolean; files: number } {
  const hits: SearchHit[] = [];
  if (!query) return { hits, more: false, files: 0 };
  const esc = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(opts.wholeWord ? `(?<![A-Za-z0-9_$])${esc}(?![A-Za-z0-9_$])` : esc, opts.matchCase ? "g" : "gi");
  const inFiles = new Set<string>();
  for (const p of Object.keys(texts).sort()) {
    const text = texts[p];
    re.lastIndex = 0;
    let line = 1;
    let lineStart = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (hits.length >= MAX_HITS) return { hits, more: true, files: inFiles.size };
      for (let nl = text.indexOf("\n", lineStart); nl >= 0 && nl < m.index; nl = text.indexOf("\n", lineStart)) {
        line++;
        lineStart = nl + 1;
      }
      inFiles.add(p);
      hits.push(hitAt(p, text, m.index, m[0].length, line, lineStart));
    }
  }
  return { hits, more: false, files: inFiles.size };
}

/** Search-style rows for places found by findReferences. */
export const placesAsHits = (ix: ProjectIndex, places: Place[]): SearchHit[] =>
  places.map((p) => hitAt(p.file, ix.files[p.file].text, p.at, p.length, p.line, ix.files[p.file].lineStarts[p.line - 1]));
