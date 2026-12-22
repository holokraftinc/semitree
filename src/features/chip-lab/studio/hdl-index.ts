/**
 * RTL Studio's code index: what each Verilog or SystemVerilog file declares and uses, read from its text.
 *
 * It is a tolerant reader, not a compiler. It splits a file into tokens (comments and strings can never be mistaken
 * for code) and recognises declarations by their shape, so it works on half-typed code. What it can't know it leaves
 * out: names made by macros, struct members, class members and generate-time names are not resolved, and both sides
 * of an `ifdef are read. Limits are listed in docs/CHIP_LAB_RTL_STUDIO.md.
 */

export type TokenKind = "id" | "num" | "str" | "sys" | "macro" | "punct";
export interface Token {
  k: TokenKind;
  /** The text (for a string, without its quotes; for a macro or system task, with its ` or $). */
  t: string;
  at: number;
  end: number;
}

export type UnitKind = "module" | "interface" | "package" | "program" | "class";
export type SymbolKind = UnitKind | "port" | "parameter" | "localparam" | "signal" | "genvar" | "function" | "task" | "typedef" | "enum value" | "instance" | "block" | "modport" | "macro";

export interface HdlSymbol {
  name: string;
  kind: SymbolKind;
  at: number;
  /** How it is declared, for lists: "input logic [7:0]", "counter". */
  detail: string;
  /** Where the name is visible in its file. */
  from: number;
  to: number;
  direction?: "input" | "output" | "inout" | "ref";
}

export interface HdlInstance {
  /** The module (or interface) instantiated, and where its name is. */
  module: string;
  moduleAt: number;
  name: string;
  at: number;
  /** The whole instance, from the module's name to its closing bracket. */
  end: number;
  /** The #( … ) and ( … ) lists, brackets included. */
  params: [number, number] | null;
  ports: [number, number];
}

export interface HdlUnit {
  kind: UnitKind;
  name: string;
  at: number;
  from: number;
  to: number;
  /** Ports, parameters and everything else declared inside, in file order. */
  symbols: HdlSymbol[];
  instances: HdlInstance[];
}

export interface HdlInclude {
  name: string;
  /** The text between the quotes. */
  from: number;
  to: number;
}

export interface HdlFileIndex {
  tokens: Token[];
  units: HdlUnit[];
  /** Declarations outside any module or package. */
  globals: HdlSymbol[];
  macros: HdlSymbol[];
  includes: HdlInclude[];
  /** `import pkg::name` and `import pkg::*` (name "*"). */
  imports: { pkg: string; name: string; from: number; to: number }[];
  /** The file has `ifdef or `ifndef branches other than an include guard: both sides are in the index. */
  conditional: boolean;
}

// ---------------------------------------------------------------------------------------------- words

const words = (s: string) => new Set(s.split(/\s+/));
const NET_AND_VAR = words(
  "wire reg logic bit byte int integer shortint longint time real realtime shortreal string event chandle tri tri0 tri1 triand trior trireg wand wor uwire supply0 supply1 var genvar",
);
const DIRECTIONS = words("input output inout ref");
const TYPE_WORDS = new Set([...NET_AND_VAR, ...words("signed unsigned const static automatic rand randc local protected virtual void scalared vectored")]);
/** Reserved words that can never be a name (so `else foo (` isn't read as an instance called foo). */
export const RESERVED = words(
  `always always_comb always_ff always_latch and assert assign assume automatic before begin bind bins binsof bit break buf bufif0 bufif1 byte
  case casex casez cell chandle checker class clocking cmos config const constraint context continue cover covergroup coverpoint cross deassign
  default defparam design disable dist do edge else end endcase endchecker endclass endclocking endconfig endfunction endgenerate endgroup
  endinterface endmodule endpackage endprimitive endprogram endproperty endspecify endsequence endtable endtask enum event expect export extends
  extern final first_match for force foreach forever fork forkjoin function generate genvar highz0 highz1 if iff ifnone ignore_bins illegal_bins
  implements import incdir include initial inout input inside instance int integer interconnect interface intersect join join_any join_none large
  let liblist library local localparam logic longint macromodule matches medium modport module nand negedge nettype new nmos nor noshowcancelled
  not notif0 notif1 null or output package packed parameter pmos posedge primitive priority program property protected pull0 pull1 pulldown pullup
  pure rand randc randcase randsequence rcmos real realtime ref reg release repeat return rnmos rpmos rtran rtranif0 rtranif1 scalared sequence
  shortint shortreal showcancelled signed small solve specify specparam static string strong0 strong1 struct super supply0 supply1 table tagged
  task this throughout time timeprecision timeunit tran tranif0 tranif1 tri tri0 tri1 triand trior trireg type typedef union unique unique0
  unsigned use uwire var vectored virtual void wait wait_order wand weak0 weak1 while wildcard wire with within wor xnor xor`,
);
const UNIT_END: Record<string, string> = { module: "endmodule", macromodule: "endmodule", interface: "endinterface", package: "endpackage", program: "endprogram", class: "endclass" };
/** Blocks whose insides hold no names the index lists. */
const SKIPPED_BLOCKS: Record<string, string> = { covergroup: "endgroup", property: "endproperty", sequence: "endsequence", specify: "endspecify", primitive: "endprimitive", clocking: "endclocking", checker: "endchecker", config: "endconfig", table: "endtable" };

// ---------------------------------------------------------------------------------------------- tokens

const isIdStart = (c: number) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95;
const isDigit = (c: number) => c >= 48 && c <= 57;
const isIdPart = (c: number) => isIdStart(c) || isDigit(c) || c === 36;

interface Lexed {
  tokens: Token[];
  macros: HdlSymbol[];
  includes: HdlInclude[];
  conditional: boolean;
}

function lex(src: string): Lexed {
  const tokens: Token[] = [];
  const macros: HdlSymbol[] = [];
  const includes: HdlInclude[] = [];
  const guards: string[] = [];
  let conditional = false;
  const n = src.length;
  let i = 0;
  const push = (k: TokenKind, at: number, end: number) => tokens.push({ k, t: src.slice(at, end), at, end });
  /** The end of a directive: its line, continued by a backslash at the end. */
  const lineEnd = (from: number) => {
    let e = from;
    for (;;) {
      const nl = src.indexOf("\n", e);
      if (nl < 0) return n;
      if (src[nl - 1] === "\\" || (src[nl - 1] === "\r" && src[nl - 2] === "\\")) e = nl + 1;
      else return nl;
    }
  };
  while (i < n) {
    const c = src.charCodeAt(i);
    if (c <= 32) {
      i++;
      continue;
    }
    if (c === 47 && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      i = nl < 0 ? n : nl;
      continue;
    }
    if (c === 47 && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === 34) {
      const at = i++;
      while (i < n && src[i] !== '"' && src[i] !== "\n") i += src[i] === "\\" ? 2 : 1;
      i = Math.min(n, i + 1);
      tokens.push({ k: "str", t: src.slice(at + 1, i - 1), at, end: i });
      continue;
    }
    if (isIdStart(c)) {
      const at = i;
      while (i < n && isIdPart(src.charCodeAt(i))) i++;
      push("id", at, i);
      continue;
    }
    if (c === 92) {
      // \escaped identifier, up to the next space
      const at = i;
      while (i < n && src.charCodeAt(i) > 32) i++;
      push("id", at, i);
      continue;
    }
    if (c === 36) {
      const at = i++;
      while (i < n && isIdPart(src.charCodeAt(i))) i++;
      push("sys", at, i);
      continue;
    }
    if (isDigit(c) || (c === 39 && /[sSdDbBoOhH01xXzZ]/.test(src[i + 1] ?? ""))) {
      const at = i;
      const m = /(?:\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?(?:[munpf]?s\b)?)?(?:[ \t]*'(?:[sS]?[dDbBoOhH][ \t]*[0-9a-fA-FxXzZ?_]+|[01xXzZ](?![\w])))?/y;
      m.lastIndex = i;
      const r = m.exec(src);
      i = at + Math.max(1, r ? r[0].length : 1);
      push("num", at, i);
      continue;
    }
    if (c === 96) {
      const at = i++;
      while (i < n && isIdPart(src.charCodeAt(i))) i++;
      const name = src.slice(at + 1, i);
      if (name === "define") {
        const m = /[ \t]+([A-Za-z_][\w$]*)(\([^)\n]*\))?/y;
        m.lastIndex = i;
        const r = m.exec(src);
        const end = lineEnd(i);
        if (r) {
          const nameAt = i + r[0].indexOf(r[1]);
          const value = src
            .slice(i + r[0].length, end)
            .replace(/\/\/.*$/, "")
            .replace(/\s+/g, " ")
            .trim();
          macros.push({ name: r[1], kind: "macro", at: nameAt, detail: `\`define${r[2] ? ` ${r[2]}` : ""}${value ? ` ${value.slice(0, 60)}` : ""}`, from: 0, to: n });
        }
        i = end;
      } else if (name === "include") {
        const m = /[ \t]*(["<])([^">\n]*)[">]/y;
        m.lastIndex = i;
        const r = m.exec(src);
        if (r) {
          const from = i + r[0].indexOf(r[1]) + 1;
          includes.push({ name: r[2], from, to: from + r[2].length });
        }
        i = lineEnd(i);
      } else if (name === "ifdef" || name === "ifndef" || name === "elsif" || name === "undef") {
        const m = /[ \t]+([A-Za-z_][\w$]*)/y;
        m.lastIndex = i;
        const r = m.exec(src);
        if (r) {
          const nameAt = i + r[0].indexOf(r[1]);
          tokens.push({ k: "macro", t: `\`${r[1]}`, at: nameAt, end: nameAt + r[1].length });
          i = nameAt + r[1].length;
          if (name === "ifndef" && !tokens.some((t) => t.k !== "macro")) guards.push(r[1]);
          else if (name !== "undef") conditional = true;
        }
      } else if (name === "else") conditional = true;
      else if (name === "timescale" || name === "default_nettype" || name === "line" || name === "pragma" || name === "unconnected_drive" || name === "begin_keywords") i = lineEnd(i);
      else if (name !== "endif" && name !== "resetall" && name !== "celldefine" && name !== "endcelldefine" && name !== "end_keywords" && name !== "nounconnected_drive" && name !== "undefineall") push("macro", at, i);
      continue;
    }
    // Punctuation. Only the groups that matter to the reader are kept together.
    const three = src.substr(i, 3);
    const two = three.slice(0, 2);
    const len = two === "::" || two === "<=" || two === "==" || two === "!=" || two === ">=" || two === "&&" || two === "||" || two === "->" || two === "'{" ? 2 : 1;
    // (* attribute *), but not the (*) of @(*).
    if (two === "(*" && !/^\(\*\s*\)/.test(src.substr(i, 40))) {
      const e = src.indexOf("*)", i + 2);
      if (e > 0) {
        i = e + 2;
        continue;
      }
    }
    push("punct", i, i + len);
    i += len;
  }
  // An `ifndef guard that nothing defines is a real condition, not an include guard.
  if (guards.some((g) => !macros.some((m) => m.name === g))) conditional = true;
  return { tokens, macros, includes, conditional };
}

// ---------------------------------------------------------------------------------------------- declarations

const OPEN: Record<string, string> = { "(": ")", "[": "]", "{": "}", "'{": "}" };

export function indexSource(src: string): HdlFileIndex {
  const { tokens: T, macros, includes, conditional } = lex(src);
  const units: HdlUnit[] = [];
  const globals: HdlSymbol[] = [];
  const imports: HdlFileIndex["imports"] = [];
  const eof = src.length;
  let p = 0;

  const is = (i: number, t: string) => T[i] !== undefined && T[i].t === t && T[i].k !== "str";
  const isName = (i: number) => T[i]?.k === "id" && !RESERVED.has(T[i].t);
  /** The index just past the bracket that closes the one at `i` (or past the end). */
  const past = (i: number): number => {
    const stack: string[] = [];
    for (; i < T.length; i++) {
      const t = T[i];
      if (t.k !== "punct") {
        // A lost bracket mustn't swallow the rest of the file.
        if (t.k === "id" && /^end(module|interface|package|program|class|function|task)$/.test(t.t)) return i;
        continue;
      }
      if (OPEN[t.t]) stack.push(OPEN[t.t]);
      else if (t.t === stack[stack.length - 1]) {
        stack.pop();
        if (!stack.length) return i + 1;
      }
    }
    return T.length;
  };
  /** The index of the next `;` outside brackets (or an end… keyword, or the end). */
  const semicolon = (i: number): number => {
    while (i < T.length) {
      if (is(i, ";")) return i;
      if (T[i].k === "punct" && OPEN[T[i].t]) i = past(i);
      else if (T[i].k === "id" && /^end\w+$/.test(T[i].t) && RESERVED.has(T[i].t)) return i;
      else i++;
    }
    return i;
  };
  const text = (a: number, b: number) => (a < b ? src.slice(T[a].at, T[b - 1].end).replace(/\s+/g, " ") : "");

  /** Open scopes, innermost last. A symbol is visible in the scope it was declared in, from the scope's start. */
  interface Scope {
    end: string;
    from: number;
    symbols: HdlSymbol[];
    unit: HdlUnit | null;
  }
  const scopes: Scope[] = [];
  /** Loop variables, and where each loop ends. */
  const loops: [HdlSymbol, number][] = [];
  const unitNow = () => scopes[scopes.length - 1]?.unit ?? null;
  const add = (name: Token | undefined, kind: SymbolKind, detail: string, extra: Partial<HdlSymbol> = {}) => {
    if (!name) return;
    const scope = scopes[scopes.length - 1];
    const into = scope ? scope.symbols : globals;
    // `output q; reg q;` is one name: the port.
    const twin = into.find((s) => s.name === name.t);
    if (twin && twin.kind === "port" && (kind === "signal" || kind === "port")) {
      if (kind === "port" && !twin.direction) Object.assign(twin, { detail, at: name.at, ...extra });
      else if (kind === "signal" && twin.detail && !/\b(reg|logic|wire)\b/.test(twin.detail)) twin.detail = twin.detail.replace(/^(input|output|inout)\b/, `$1 ${detail.split(" ")[0]}`);
      return;
    }
    into.push({ name: name.t, kind, at: name.at, detail, from: scope?.from ?? 0, to: eof, ...extra });
  };
  const open = (end: string, from: number, unit: HdlUnit | null = unitNow()) => scopes.push({ end, from, symbols: [], unit });
  const close = (at: number) => {
    const s = scopes.pop();
    if (!s) return;
    for (const sym of s.symbols) sym.to = at;
    if (s.unit) {
      s.unit.symbols.push(...s.symbols);
      if (s.end === UNIT_END[s.unit.kind]) {
        s.unit.to = at;
        s.unit.symbols.sort((a, b) => a.at - b.at);
      }
    } else globals.push(...s.symbols);
  };
  /** Closes scopes up to the one this keyword ends (unfinished blocks inside it end here too). */
  const closeTo = (word: string, at: number) => {
    let i = scopes.length - 1;
    while (i >= 0 && scopes[i].end !== word) {
      // An extra `end` or `join` never reaches out of its function or module.
      if ((word === "end" || word === "join") && scopes[i].end !== "end" && scopes[i].end !== "join") return;
      i--;
    }
    if (i < 0) return;
    while (scopes.length > i) close(at);
  };

  /**
   * One item of a comma-separated declaration list: its name is the last identifier before any [..] sizes and `=`.
   * Returns the token index of the name, or -1.
   */
  const itemName = (a: number, b: number): number => {
    let e = a;
    while (e < b && !is(e, "=")) e = T[e].k === "punct" && OPEN[T[e].t] ? Math.min(past(e), b) : e + 1;
    let last = -1;
    for (let i = a; i < e; ) {
      if (T[i].k === "punct" && OPEN[T[i].t]) i = Math.min(past(i), e);
      else {
        if (isName(i)) last = i;
        i++;
      }
    }
    return last;
  };
  /** Splits [a, b) at commas outside brackets. */
  const split = (a: number, b: number): [number, number][] => {
    const out: [number, number][] = [];
    let s = a;
    for (let i = a; i < b; ) {
      if (is(i, ",")) {
        out.push([s, i]);
        s = ++i;
      } else i = T[i].k === "punct" && OPEN[T[i].t] ? Math.min(past(i), b) : i + 1;
    }
    if (s < b) out.push([s, b]);
    return out;
  };
  /** Enum members inside any `enum … { … }` of [a, b). */
  const enumMembers = (a: number, b: number) => {
    for (let i = a; i < b; i++) {
      if (!is(i, "enum")) continue;
      let o = i + 1;
      while (o < b && !is(o, "{") && !is(o, ";")) o++;
      if (!is(o, "{")) continue;
      const e = Math.min(past(o), b);
      for (const [x] of split(o + 1, e - 1)) if (isName(x)) add(T[x], "enum value", "enum value");
      i = e;
    }
  };
  /** The type part of a declaration, without what is inside { }. */
  const typeText = (a: number, b: number): string => {
    for (let i = a; i < b; i++) if (is(i, "{")) return `${text(a, i)} { … }`.trim();
    return text(a, b);
  };
  /** `type name [size] = value, name2, …` between a and b. Every name gets the first item's type. */
  const declareList = (a: number, b: number, kind: SymbolKind) => {
    enumMembers(a, b);
    let type = "";
    split(a, b).forEach(([x, y], i) => {
      const at = itemName(x, y);
      if (at < 0) return;
      if (i === 0) type = typeText(x, at);
      const value = T.slice(at, y).findIndex((t) => t.t === "=");
      const shown = kind === "parameter" || kind === "localparam" ? `${kind} ${type.replace(/^(parameter|localparam)\s*/, "")}${value >= 0 ? `= ${text(at + value + 1, y).slice(0, 40)}` : ""}`.trim() : type;
      add(T[at], kind, shown);
    });
  };
  /** ANSI ports: each item keeps the direction and type of the one before unless it gives its own. */
  const portList = (a: number, b: number) => {
    let dir: HdlSymbol["direction"];
    let type = "";
    for (const [x, y] of split(a, b)) {
      if (x >= y) continue;
      const at = is(x, ".") && isName(x + 1) ? x + 1 : itemName(x, y);
      if (at < 0) continue;
      if (at > x && !is(x, ".")) {
        const d = T.slice(x, at).find((t) => DIRECTIONS.has(t.t));
        if (d) dir = d.t as HdlSymbol["direction"];
        else if (T[x].t !== "[") dir = undefined; // bus_if.master bus
        type = text(x, at);
      }
      add(T[at], "port", type, dir ? { direction: dir } : {});
    }
  };
  const paramList = (a: number, b: number) => {
    let kind: SymbolKind = "parameter";
    let type = "";
    for (const [x, y] of split(a, b)) {
      const at = itemName(x, y);
      if (at < 0) continue;
      if (T[x].t === "localparam" || T[x].t === "parameter") kind = T[x].t as SymbolKind;
      if (at > x) type = text(x, at).replace(/^(parameter|localparam)\s*/, "");
      const eq = T.slice(at, y).findIndex((t) => t.t === "=");
      add(T[at], kind, `${kind} ${type ? `${type} ` : ""}${eq >= 0 ? `= ${text(at + eq + 1, y).slice(0, 40)}` : ""}`.trim());
    }
  };
  const readImport = (from: number) => {
    const end = semicolon(p);
    for (let i = p; i + 2 < end + 1 && i + 2 < T.length; i++)
      if (T[i].k === "id" && is(i + 1, "::") && (is(i + 2, "*") || T[i + 2].k === "id")) imports.push({ pkg: T[i].t, name: T[i + 2].t, from, to: scopes.length ? -1 - scopes.length : eof });
    p = end + 1;
  };

  const readUnit = (word: string, keywordAt: number) => {
    const kind = (word === "macromodule" ? "module" : word) as UnitKind;
    p++;
    while (is(p, "automatic") || is(p, "static")) p++;
    if (!isName(p)) return;
    const name = T[p++];
    const unit: HdlUnit = { kind, name: name.t, at: name.at, from: keywordAt, to: eof, symbols: [], instances: [] };
    units.push(unit);
    open(UNIT_END[word], keywordAt, unit);
    while (is(p, "import")) readImport(keywordAt);
    if (is(p, "#") && is(p + 1, "(")) {
      const e = past(p + 1);
      paramList(p + 2, e - 1);
      p = e;
    }
    if (is(p, "(") && kind !== "class") {
      const e = past(p);
      portList(p + 1, e - 1);
      p = e;
    }
    p = Math.min(semicolon(p) + 1, T.length);
    // A header with no `;` yet: don't run over the module's end.
    if (p > 0 && T[p - 1] && T[p - 1].t !== ";") p--;
  };

  const readSubroutine = (word: "function" | "task", prototype: boolean) => {
    const start = p++;
    // The name is the last identifier before ( or ;
    let e = p;
    while (e < T.length && !is(e, "(") && !is(e, ";") && !/^end/.test(T[e].t)) e = is(e, "[") ? past(e) : e + 1;
    let at = -1;
    for (let i = p; i < e; i++) if (T[i].k === "id" && (!RESERVED.has(T[i].t) || T[i].t === "new")) at = i;
    if (at < 0) return;
    if (T[at].t !== "new") add(T[at], word, text(start, at));
    p = e;
    if (!prototype) open(`end${word}`, T[start].at);
    if (is(p, "(")) {
      const c = past(p);
      if (!prototype) portList(p + 1, c - 1);
      p = c;
    }
    if (is(p, ";")) p++;
  };

  /** `mod #(…) name [n] ( … ), name2 ( … );` at p. Returns false (p unchanged) if it isn't an instance. */
  const readInstance = (): boolean => {
    const unit = unitNow();
    if (!unit || !isName(p)) return false;
    let i = p + 1;
    let params: HdlInstance["params"] = null;
    if (is(i, "#")) {
      if (!is(i + 1, "(")) return false;
      const e = past(i + 1);
      params = [T[i + 1].at, T[e - 1].end];
      i = e;
    }
    const found: HdlInstance[] = [];
    for (;;) {
      if (!isName(i)) break;
      const name = T[i++];
      while (is(i, "[")) i = past(i);
      if (!is(i, "(")) break;
      const e = past(i);
      found.push({ module: T[p].t, moduleAt: T[p].at, name: name.t, at: name.at, end: T[e - 1].end, params, ports: [T[i].at, T[e - 1].end] });
      i = e;
      if (is(i, ",")) i++;
      else break;
    }
    if (!found.length) return false;
    for (const f of found) {
      unit.instances.push(f);
      add({ k: "id", t: f.name, at: f.at, end: f.at + f.name.length }, "instance", f.module);
    }
    p = i;
    return true;
  };

  while (p < T.length) {
    const t = T[p];
    if (t.k !== "id") {
      p = t.k === "punct" && (t.t === "(" || t.t === "[") ? past(p) : p + 1;
      continue;
    }
    const w = t.t;
    if (!RESERVED.has(w)) {
      const prev = T[p - 1];
      const fresh = !prev || (prev.k === "punct" ? /^[;:)]$/.test(prev.t) : prev.k === "id" && /^(begin|end\w*|else|generate|const|static|automatic|rand|randc|local|protected|var)$/.test(prev.t)) || prev.k === "macro";
      if (fresh && scopes.length && readInstance()) continue;
      if (fresh || (prev?.k === "id" && !RESERVED.has(prev.t))) {
        // user_type name …;   pkg::type name …;
        let i = p + 1;
        if (is(i, "::") && T[i + 1]?.k === "id") i += 2;
        while (is(i, "[")) i = past(i);
        if (fresh && isName(i) && /^[;,=[]$/.test(T[i + 1]?.t ?? "")) {
          const e = semicolon(p);
          declareList(p, e, "signal");
          p = e;
          continue;
        }
      }
      p++;
      continue;
    }
    if (UNIT_END[w]) {
      if (w === "interface" && (is(p - 1, "virtual") || T[p - 1]?.t === "(" || T[p - 1]?.t === ",")) {
        // virtual interface bus_if vif;
        const e = semicolon(p);
        const at = itemName(p + 1, e);
        if (at > p + 1) add(T[at], "signal", `virtual ${text(p, at)}`);
        p = e;
      } else if (is(p - 1, "typedef") || is(p - 1, "extern")) p = semicolon(p);
      else if (w === "interface" && is(p + 1, "class")) p++;
      else readUnit(w, t.at);
      continue;
    }
    if (SKIPPED_BLOCKS[w]) {
      const asserted = /^(assert|assume|cover|restrict)$/.test(T[p - 1]?.t ?? "");
      if (asserted || (w === "clocking" && !scopes.length)) p++;
      else {
        const end = SKIPPED_BLOCKS[w];
        let i = p + 1;
        while (i < T.length && !is(i, end) && !(T[i].k === "id" && /^end(module|interface|package|program|class)$/.test(T[i].t))) i++;
        p = is(i, end) ? i + 1 : p + 1;
      }
      continue;
    }
    if (w.startsWith("end") && w !== "enum") {
      closeTo(w, t.end);
      p++;
      // endmodule : name
      if (is(p, ":") && T[p + 1]?.k === "id") p += 2;
      continue;
    }
    if (w === "join" || w === "join_any" || w === "join_none") {
      closeTo("join", t.end);
      p++;
      continue;
    }
    if (w === "begin" || w === "fork") {
      if (w === "fork" && (is(p - 1, "disable") || is(p - 1, "wait"))) {
        p++;
        continue;
      }
      const label = is(p + 1, ":") && isName(p + 2) ? T[p + 2] : undefined;
      if (label && scopes.length) add(label, "block", "named block");
      open(w === "begin" ? "end" : "join", t.at);
      p += is(p + 1, ":") ? 3 : 1;
      continue;
    }
    if (w === "function" || w === "task") {
      const before = T[p - 1]?.t ?? "";
      const imported = T.slice(Math.max(0, p - 4), p).some((x) => x.t === "import" || x.t === "export");
      readSubroutine(w, before === "extern" || before === "pure" || (before === "virtual" && T[p - 2]?.t === "pure") || imported);
      continue;
    }
    if (w === "import") {
      if (T[p + 1]?.k === "str") p += 2;
      else readImport(t.at);
      continue;
    }
    if (w === "typedef") {
      const e = semicolon(p);
      if (/^(class|interface)$/.test(T[p + 1]?.t ?? "")) {
        p = e;
        continue;
      }
      enumMembers(p + 1, e);
      const at = itemName(p + 1, e);
      if (at > 0) add(T[at], "typedef", typeText(p, at));
      p = e;
      continue;
    }
    if (w === "modport") {
      const e = semicolon(p);
      for (const [x] of split(p + 1, e)) if (isName(x)) add(T[x], "modport", "modport");
      p = e;
      continue;
    }
    if (w === "parameter" || w === "localparam" || w === "specparam") {
      const e = semicolon(p);
      declareList(p, e, w === "parameter" ? "parameter" : "localparam");
      p = e;
      continue;
    }
    if (DIRECTIONS.has(w)) {
      // Non-ANSI ports, and the arguments of an old-style function or task.
      const e = semicolon(p);
      let type = "";
      split(p, e).forEach(([x, y], i) => {
        const at = itemName(x, y);
        if (at < 0) return;
        if (i === 0) type = text(x, at);
        add(T[at], "port", type, { direction: w as HdlSymbol["direction"] });
      });
      p = e;
      continue;
    }
    if (w === "for" && is(p + 1, "(")) {
      // for (int i = 0; …) or for (genvar i = 0; …): i belongs to the loop.
      const e = past(p + 1);
      let i = p + 2;
      while (T[i] && TYPE_WORDS.has(T[i].t)) i++;
      if (i > p + 2 && isName(i) && scopes.length) {
        const stop = is(e, "begin") ? blockEnd(e) : T[Math.min(semicolon(e), T.length - 1)].end;
        add(T[i], T[p + 2].t === "genvar" ? "genvar" : "signal", text(p + 2, i), { from: t.at, to: stop });
        const own = scopes[scopes.length - 1].symbols;
        loops.push([own[own.length - 1], stop]);
      }
      p = e;
      continue;
    }
    if (TYPE_WORDS.has(w) || w === "enum" || w === "struct" || w === "union") {
      // `extends`, casts (int'(x)) and `const ref` don't declare anything here.
      if (T[p + 1]?.t === "'" || T[p + 1]?.t === "(") {
        p++;
        continue;
      }
      let i = p;
      while (T[i]?.k === "id" && TYPE_WORDS.has(T[i].t)) i++;
      if (T[i] && (is(i, "function") || is(i, "task") || UNIT_END[T[i].t])) {
        p = i;
        continue;
      }
      const e = semicolon(p);
      declareList(p, e, w === "genvar" ? "genvar" : "signal");
      p = e;
      continue;
    }
    p++;
  }
  while (scopes.length) close(eof);
  for (const [s, end] of loops) s.to = end;
  // An import inside a module is visible in that module.
  for (const im of imports)
    if (im.to < 0) {
      const u = units.find((x) => x.from <= im.from && im.from < x.to);
      im.to = u ? u.to : eof;
      if (u) im.from = u.from;
    }
  return { tokens: T, units, globals, macros, includes, imports, conditional };

  function blockEnd(i: number): number {
    let d = 0;
    for (; i < T.length; i++) {
      if (T[i].k !== "id") continue;
      if (T[i].t === "begin") d++;
      else if (T[i].t === "end" && --d === 0) return T[i].end;
      else if (/^end(module|interface|package|program)$/.test(T[i].t)) return T[i].at;
    }
    return eof;
  }
}
