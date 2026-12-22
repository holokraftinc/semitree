/**
 * Finding declarations and uses across a project, on top of hdl-index.ts.
 *
 * The rule throughout: go only where the text proves the name leads. A name that could mean several declarations
 * gives all of them (the learner picks), and one that can't be resolved gives none, with the reason.
 */
import { resolveInclude } from "../workspace/project-build";
import { isHdl, languageOf } from "../workspace/project-files";
import { indexSource, type HdlFileIndex, type HdlInstance, type HdlSymbol, type HdlUnit, type Token } from "./hdl-index";

const cache = new Map<string, { text: string; index: HdlFileIndex }>();

/** A file's index, read again only when its text has changed. */
export function indexOf(path: string, text: string): HdlFileIndex {
  const hit = cache.get(path);
  if (hit && hit.text === text) return hit.index;
  const index = indexSource(text);
  if (cache.size >= 256) cache.clear();
  cache.set(path, { text, index });
  return index;
}

export interface Place {
  path: string;
  at: number;
  end: number;
  /** What is there, e.g. "module counter" or "input logic clk". */
  label: string;
}

export interface Project {
  files: Record<string, string>;
  includeDirs: string[];
}

const hdl = (p: Project) => Object.keys(p.files).filter(isHdl).sort();
const place = (path: string, s: { at: number; name: string }, label: string): Place => ({ path, at: s.at, end: s.at + s.name.length, label });
const symbolLabel = (s: HdlSymbol) =>
  s.kind === "instance" ? `instance of ${s.detail}` : s.kind === "port" || s.kind === "signal" || s.kind === "genvar" ? s.detail || s.kind : s.kind === "parameter" || s.kind === "localparam" ? s.detail : s.kind;

/** Every module, interface, package, program and class with this name. */
export function findUnits(p: Project, name: string): { path: string; unit: HdlUnit }[] {
  return hdl(p).flatMap((path) => indexOf(path, p.files[path]).units.filter((u) => u.name === name).map((unit) => ({ path, unit })));
}
const unitPlaces = (p: Project, name: string) => findUnits(p, name).map(({ path, unit }) => place(path, unit, `${unit.kind} ${unit.name}`));

/** The token at a position (or just before it, so a caret after a name counts). Macros and strings included. */
export function tokenAt(index: HdlFileIndex, pos: number): number {
  const T = index.tokens;
  let lo = 0;
  let hi = T.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (T[mid].end < pos) lo = mid + 1;
    else if (T[mid].at > pos) hi = mid - 1;
    else {
      // Between two touching tokens ("a.b"), prefer the word.
      const next = T[mid + 1];
      const prev = T[mid - 1];
      if (T[mid].k === "punct" && next && next.at === pos && next.k !== "punct") return mid + 1;
      if (T[mid].k === "punct" && prev && prev.end === pos && prev.k !== "punct") return mid - 1;
      return mid;
    }
  }
  return -1;
}

/** The module, interface or package a position is in. */
export const unitAt = (index: HdlFileIndex, pos: number): HdlUnit | null => {
  let found: HdlUnit | null = null;
  for (const u of index.units) if (u.from <= pos && pos <= u.to && (!found || u.from >= found.from)) found = u;
  return found;
};

/** The instance whose #( … ) or ( … ) list a position is in. */
export function instanceAt(index: HdlFileIndex, pos: number): { instance: HdlInstance; list: "params" | "ports" } | null {
  const u = unitAt(index, pos);
  for (const i of u?.instances ?? []) {
    if (i.params && pos > i.params[0] && pos < i.params[1]) return { instance: i, list: "params" };
    if (pos > i.ports[0] && pos < i.ports[1]) return { instance: i, list: "ports" };
  }
  return null;
}

/** Symbols visible at a position, innermost scope first. */
export function visibleSymbols(index: HdlFileIndex, pos: number): HdlSymbol[] {
  const u = unitAt(index, pos);
  const own = (u?.symbols ?? []).filter((s) => s.from <= pos && pos <= s.to);
  return [...own.sort((a, b) => b.from - a.from), ...index.globals.filter((s) => s.from <= pos && pos <= s.to)];
}

/** Names a position can see through `import pkg::*` or `import pkg::name`. */
function importedSymbols(p: Project, index: HdlFileIndex, pos: number, name?: string): { path: string; symbol: HdlSymbol }[] {
  const out: { path: string; symbol: HdlSymbol }[] = [];
  const seen = new Set<string>();
  for (const im of index.imports) {
    if (pos < im.from || pos > im.to) continue;
    if (name && im.name !== "*" && im.name !== name) continue;
    for (const { path, unit } of findUnits(p, im.pkg)) {
      if (unit.kind !== "package") continue;
      for (const s of topSymbols(unit)) {
        if ((name && s.name !== name) || (im.name !== "*" && s.name !== im.name)) continue;
        const key = `${path}:${s.at}`;
        if (!seen.has(key)) out.push({ path, symbol: s });
        seen.add(key);
      }
    }
  }
  return out;
}

/** What is declared directly in a unit (not inside its functions and blocks). */
export const topSymbols = (u: HdlUnit) => u.symbols.filter((s) => s.from === u.from);
export const portsOf = (u: HdlUnit) => topSymbols(u).filter((s) => s.kind === "port");
export const parametersOf = (u: HdlUnit) => topSymbols(u).filter((s) => s.kind === "parameter");

export type Definition = { found: Place[]; name: string; /** Why nothing was found. */ why?: string };

const same = (a: Place, b: Place) => a.path === b.path && a.at === b.at;

/** Where the name at `pos` is declared. */
export function definitionAt(p: Project, path: string, pos: number): Definition {
  const text = p.files[path];
  if (text === undefined || !isHdl(path)) return { found: [], name: "", why: "Go to declaration works in Verilog and SystemVerilog files." };
  const index = indexOf(path, text);
  const inc = index.includes.find((i) => pos >= i.from - 1 && pos <= i.to + 1);
  if (inc) {
    const to = resolveInclude(p.files, path, inc.name, p.includeDirs);
    return to ? { found: [{ path: to, at: 0, end: 0, label: "include file" }], name: inc.name } : { found: [], name: inc.name, why: `${inc.name} isn't in the project's files or include folders.` };
  }
  const macro = index.macros.find((m) => pos >= m.at && pos <= m.at + m.name.length);
  if (macro) return { found: macroPlaces(p, macro.name), name: macro.name };
  const i = tokenAt(index, pos);
  const tok = index.tokens[i];
  if (!tok || (tok.k !== "id" && tok.k !== "macro")) return { found: [], name: "", why: "Put the cursor on a name first." };
  return resolveToken(p, path, index, i);
}

const macroPlaces = (p: Project, name: string) => hdl(p).flatMap((f) => indexOf(f, p.files[f]).macros.filter((m) => m.name === name).map((m) => place(f, m, m.detail)));

function resolveToken(p: Project, path: string, index: HdlFileIndex, i: number): Definition {
  const T = index.tokens;
  const tok = T[i];
  const name = tok.t;
  const no = (why: string): Definition => ({ found: [], name, why });
  if (tok.k === "macro") {
    const found = macroPlaces(p, name.slice(1));
    return found.length ? { found, name } : no(`${name} isn't defined in the project's files. It may be set in the project settings.`);
  }
  const before = (n: number): Token | undefined => T[i - n];
  // pkg::name
  if (before(1)?.t === "::" && before(2)?.k === "id") {
    const pkg = before(2)!.t;
    const found = findUnits(p, pkg).flatMap(({ path: f, unit }) => topSymbols(unit).filter((s) => s.name === name).map((s) => place(f, s, symbolLabel(s))));
    return found.length ? { found, name } : no(`${name} wasn't found in ${pkg}.`);
  }
  if (T[i + 1]?.t === "::") {
    const found = unitPlaces(p, name);
    return found.length ? { found, name } : no(`The package ${name} isn't in the project's files.`);
  }
  if (before(1)?.t === ".") {
    // .port( … ) or .PARAM( … ) of an instance
    const inside = instanceAt(index, tok.at);
    const opener = before(2)?.t;
    if (inside && (opener === "(" || opener === ",")) {
      const units = findUnits(p, inside.instance.module);
      if (!units.length) return no(`${inside.instance.module} isn't in the project's files.`);
      const found = units.flatMap(({ path: f, unit }) => (inside.list === "ports" ? portsOf(unit) : parametersOf(unit)).filter((s) => s.name === name).map((s) => place(f, s, symbolLabel(s))));
      return found.length ? { found, name } : no(`${inside.instance.module} has no ${inside.list === "ports" ? "port" : "parameter"} called ${name}.`);
    }
    // bus.valid, dut.count: only when what is left of the dot is an instance or an interface.
    const owner = before(2);
    if (owner?.k === "id" && before(3)?.t !== ".") {
      const own = visibleSymbols(index, tok.at).find((s) => s.name === owner.t);
      const type = own?.kind === "instance" ? own.detail : own ? /^(?:virtual )?(?:interface )?([A-Za-z_][\w$]*)/.exec(own.detail)?.[1] : findUnits(p, owner.t).some((u) => u.unit.kind === "interface") ? owner.t : undefined;
      const units = type ? findUnits(p, type).filter((u) => own?.kind === "instance" || u.unit.kind === "interface") : [];
      const found = units.flatMap(({ path: f, unit }) => topSymbols(unit).filter((s) => s.name === name).map((s) => place(f, s, symbolLabel(s))));
      if (found.length) return { found, name };
    }
    return no("Members of structs and classes, and longer hierarchical names, aren't followed.");
  }
  // The declared name of a unit itself.
  for (const u of index.units) if (u.at === tok.at) return { found: [place(path, u, `${u.kind} ${u.name}`)], name };
  // The module an instance names.
  const u = unitAt(index, tok.at);
  if (u?.instances.some((x) => x.moduleAt === tok.at)) {
    const found = unitPlaces(p, name);
    return found.length ? { found, name } : no(`No file in the project declares ${name}.`);
  }
  // The nearest scope that declares it. Two declarations in one scope (both sides of an \`ifdef) are both given.
  const seen = visibleSymbols(index, tok.at).filter((s) => s.name === name);
  if (seen.length) {
    const near = seen.filter((s) => s.from === seen[0].from && s.to === seen[0].to);
    return { found: near.map((s) => place(path, s, symbolLabel(s))), name };
  }
  const imported = importedSymbols(p, index, tok.at, name);
  if (imported.length) return { found: imported.map(({ path: f, symbol }) => place(f, symbol, symbolLabel(symbol))), name };
  const units = unitPlaces(p, name);
  if (units.length) return { found: units, name };
  // Typedefs and constants written outside any module, or in an included header.
  const globals = hdl(p)
    .filter((f) => f !== path)
    .flatMap((f) => indexOf(f, p.files[f]).globals.filter((s) => s.name === name && s.from === 0).map((s) => place(f, s, symbolLabel(s))));
  if (globals.length) return { found: globals, name };
  return no(`No declaration of ${name} was found by reading the project's files.`);
}

/** Every use of the name at `pos` that leads to the same declaration (the declaration itself included). */
export function referencesAt(p: Project, path: string, pos: number, limit = 500): { name: string; places: Place[]; why?: string } {
  const def = definitionAt(p, path, pos);
  if (!def.found.length) return { name: def.name, places: [], why: def.why };
  const bare = def.name.replace(/^`/, "");
  const macro = def.found.some((d) => p.files[d.path].slice(0, d.at).trimEnd().endsWith("`define"));
  const include = def.found[0].label === "include file";
  const places: Place[] = [];
  for (const f of hdl(p)) {
    const text = p.files[f];
    if (!text.includes(bare)) continue;
    const index = indexOf(f, text);
    if (include) {
      for (const i of index.includes) if (resolveInclude(p.files, f, i.name, p.includeDirs) === def.found[0].path) places.push({ path: f, at: i.from, end: i.to, label: "" });
      continue;
    }
    if (macro) for (const m of index.macros) if (m.name === bare) places.push(place(f, m, ""));
    for (let i = 0; i < index.tokens.length && places.length < limit; i++) {
      const t = index.tokens[i];
      if (macro ? t.k !== "macro" || t.t.slice(1) !== bare : t.k !== "id" || t.t !== bare) continue;
      if (macro) {
        const at = text[t.at] === "`" ? t.at + 1 : t.at;
        places.push({ path: f, at, end: at + bare.length, label: "" });
        continue;
      }
      if (resolveToken(p, f, index, i).found.some((x) => def.found.some((d) => same(d, x)))) places.push({ path: f, at: t.at, end: t.end, label: "" });
      // .clk and .* shorthand: `.clk` alone also uses the local signal; only the port side is counted.
    }
  }
  return { name: bare, places };
}

// ---------------------------------------------------------------------------------------------- text search

export interface SearchOptions {
  matchCase: boolean;
  wholeWord: boolean;
}
export interface SearchHit {
  path: string;
  line: number;
  at: number;
  end: number;
  /** The line, cut to a readable length, and where the match is in it. */
  text: string;
  from: number;
  to: number;
}

const wordChar = (c: string | undefined) => !!c && /[\w$]/.test(c);
const SHOWN = 160;

/** One hit from a place in a file's text. */
export function hitAt(path: string, text: string, at: number, end: number): SearchHit {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const nl = text.indexOf("\n", at);
  const stop = nl < 0 ? text.length : nl;
  let line = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) line++;
  return shownHit(path, line, text.slice(start, stop), at, at - start, end - at);
}
function shownHit(path: string, line: number, raw: string, at: number, col: number, len: number): SearchHit {
  const lead = raw.length - raw.trimStart().length;
  // Keep the match in view on very long lines.
  const cut = Math.max(Math.min(lead, col), col - SHOWN / 2 > lead && raw.length - lead > SHOWN ? Math.floor(col - SHOWN / 2) : 0);
  return { path, line, at, end: at + len, text: raw.slice(cut, cut + SHOWN), from: col - cut, to: Math.min(SHOWN, col - cut + len) };
}

/** Plain-text search in every file of the project. Stops at `limit` matches and says so. */
export function searchProject(files: Record<string, string>, query: string, o: SearchOptions, limit = 500): { hits: SearchHit[]; more: boolean } {
  const hits: SearchHit[] = [];
  if (!query) return { hits, more: false };
  const q = o.matchCase ? query : query.toLowerCase();
  for (const path of Object.keys(files).sort()) {
    const text = files[path];
    const lower = o.matchCase ? text : text.toLowerCase();
    // Lower-casing can change a text's length for a few letters (İ): fall back to matching case there.
    const hay = lower.length === text.length ? lower : text;
    let line = 1;
    let start = 0;
    for (let i = hay.indexOf(q); i >= 0; i = hay.indexOf(q, i + q.length)) {
      if (o.wholeWord && ((wordChar(q[0]) && wordChar(text[i - 1])) || (wordChar(q[q.length - 1]) && wordChar(text[i + q.length])))) continue;
      for (let nl = text.indexOf("\n", start); nl >= 0 && nl < i; nl = text.indexOf("\n", start)) {
        line++;
        start = nl + 1;
      }
      if (hits.length >= limit) return { hits, more: true };
      const nl = text.indexOf("\n", i);
      hits.push(shownHit(path, line, text.slice(start, nl < 0 ? text.length : nl), i, i - start, q.length));
    }
  }
  return { hits, more: false };
}

export const isSv = (path: string) => languageOf(path) === "systemverilog";
