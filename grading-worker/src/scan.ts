/**
 * Reads a student's code before it meets a private testbench. It gets the text the preprocessor made (macros expanded, include files in place)
 * and returns the text that is compiled, so what was checked is what runs.
 *
 * In Verilog, design and testbench are one program: a design could call $fopen, end the run, print "PASS" itself, or reach a testbench's signals
 * by name (tb.expected). The printing and ending is taken out after the compile (silence.ts); the rest is refused here. This protects the marks.
 * It isn't the sandbox: the container around the runner is, and it doesn't rely on anything in this file.
 */
import { HDL_KEYWORDS, indexFile, type HdlUnit } from "../../src/features/chip-lab/workspace/hdl-index";

/** What the student may read, in words. */
export class Refused extends Error {}

interface Token {
  t: string;
  at: number;
  kind: "name" | "system" | "directive" | "string" | "other";
}

/** Comments become blanks; strings stay whole. Throws where this reading and the compiler's could differ. */
export function lex(src: string): { text: string; tokens: Token[] } {
  const tokens: Token[] = [];
  const out: string[] = [];
  let from = 0;
  const re = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"|\\[^\s]+|`[A-Za-z_][A-Za-z0-9_$]*|\$[A-Za-z0-9_$]+|[A-Za-z_][A-Za-z0-9_$]*|(?:\d[\d_]*)?\s*'[sS]?[bBoOdDhH]\s*[0-9a-fA-FxXzZ?_]+|\d[\w.]*|::|[^\s]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const t = m[0];
    const at = m.index;
    if (t.startsWith("//") || t.startsWith("/*")) {
      out.push(src.slice(from, at), t.replace(/[^\n]/g, " "));
      from = at + t.length;
    } else if (t === '"') {
      if (src.startsWith('"""', at)) throw new Refused('Your code uses """ strings, which aren\'t supported here. Use "…".');
      let e = at + 1;
      while (e < src.length && src[e] !== '"' && src[e] !== "\n") e += src[e] === "\\" ? 2 : 1;
      if (src[e] !== '"' || src.slice(at, e).includes("\n")) throw new Refused("A string in your code isn't closed on its line.");
      tokens.push({ t: src.slice(at, e + 1), at, kind: "string" });
      re.lastIndex = e + 1;
    } else if (t[0] === "\\") tokens.push({ t: t.slice(1), at, kind: "name" });
    else tokens.push({ t, at, kind: t[0] === "`" ? "directive" : t[0] === "$" && t.length > 1 ? "system" : /^[A-Za-z_]/.test(t) && !HDL_KEYWORDS.has(t) ? "name" : "other" });
  }
  out.push(src.slice(from));
  return { text: out.join(""), tokens };
}

const words = (s: string) => new Set(s.split(" "));
const DIRECTIVES = words("`line `timescale `default_nettype `resetall `celldefine `endcelldefine `begin_keywords `end_keywords `unconnected_drive `nounconnected_drive");
/** Left in the code, but taken out of the compiled program: a design prints nothing and doesn't end the run while it is being marked. */
export const SILENT = words(
  "$display $displayb $displayo $displayh $write $writeb $writeo $writeh $strobe $strobeb $strobeo $strobeh $monitor $monitorb $monitoro $monitorh $monitoron $monitoroff $finish $finish_and_return $stop $fatal $error $warning $info $dumpfile $dumpvars $dumpon $dumpoff $dumpall $dumpflush $dumplimit $dumpports $dumpportson $dumpportsoff $dumpportsall $timeformat $printtimescale",
);
const ALLOWED = words(
  "$time $stime $realtime $random $urandom $urandom_range $signed $unsigned $clog2 $bits $size $left $right $low $high $increment $dimensions $unpacked_dimensions $countones $countbits $onehot $onehot0 $isunknown $rtoi $itor $realtobits $bitstoreal $shortrealtobits $bitstoshortreal $sformat $sformatf $swrite $swriteb $swriteo $swriteh $cast $typename $ln $log10 $exp $sqrt $pow $floor $ceil $sin $cos $tan $asin $acos $atan $atan2 $hypot $sinh $cosh $tanh $asinh $acosh $atanh $abs $min $max",
);

/** Names in private testbenches that Verilog lets any code below them use. */
export interface PrivateNames {
  /** Modules, instances, tasks, functions, named blocks: what "name.signal" can start with. */
  scopes: Set<string>;
  /** Tasks, functions and things declared outside modules: usable without a dot. */
  plain: Set<string>;
}
export function privateNames(files: Record<string, string>): PrivateNames {
  const scopes = new Set<string>();
  const plain = new Set<string>();
  const clean = (n: string) => n.replace(/^\\/, "");
  for (const [path, text] of Object.entries(files)) {
    const f = indexFile(`private/${path}`, text);
    for (const u of f.units) {
      scopes.add(clean(u.name));
      for (const i of u.instances) scopes.add(clean(i.name));
      for (const s of u.symbols) if (s.kind === "task" || s.kind === "function") plain.add(clean(s.name));
    }
    for (const s of f.loose) if (s.kind !== "macro") plain.add(clean(s.name));
    for (const m of text.matchAll(/\b(?:begin|fork)\s*:\s*\\?([A-Za-z_][\w$]*)|\b(?:task|function)\b[^;(]*?([A-Za-z_][\w$]*)\s*[;(]/g)) scopes.add(m[1] ?? m[2]);
  }
  for (const p of plain) scopes.add(p);
  return { scopes, plain };
}

const UNIT_START = /\b(?:module|macromodule|interface|package|program|class)\b/g;
function spanOf(text: string, u: HdlUnit): [number, number] {
  const line = text.slice(0, u.at);
  let start = u.at;
  for (const m of line.matchAll(UNIT_START)) start = m.index;
  const label = /^\s*:\s*\\?[\w$]+/.exec(text.slice(u.end));
  return [start, u.end + (label && /end\w+$/.test(text.slice(start, u.end)) ? label[0].length : 0)];
}

export interface Scanned {
  text: string;
  /** Files of the student's that $readmemh and $readmemb load. */
  reads: string[];
}

/**
 * @param src the preprocessed design. @param dir the folder its files are in (every `line has to name a file there).
 * @param top the module the assignment asks for: modules it doesn't use (an own testbench, an older version) are left out.
 */
export function scanDesign(src: string, dir: string, top: string, own: Record<string, string>, hidden: PrivateNames): Scanned {
  const first = lex(src);
  const index = indexFile("design", first.text);
  const named = (n: string) => index.units.filter((u) => u.name.replace(/^\\/, "") === n);
  if (!named(top).some((u) => u.kind === "module")) throw new Refused(`There is no module called ${top} in your files. The assignment asks for that name.`);

  // Everything outside units stays, and the units that are reached from the top module or from there.
  const spans = new Map(index.units.map((u) => [u, spanOf(first.text, u)] as const));
  const keep = new Set<HdlUnit>();
  const reach = (from: number, to: number) => {
    for (const k of first.tokens) if (k.at >= from && k.at < to && k.kind === "name") for (const u of named(k.t)) add(u);
  };
  const add = (u: HdlUnit) => {
    if (keep.has(u)) return;
    keep.add(u);
    reach(...spans.get(u)!);
  };
  named(top).forEach(add);
  for (const k of first.tokens) if (k.kind === "name" && ![...spans.values()].some(([a, b]) => k.at >= a && k.at < b)) named(k.t).forEach(add);
  let text = first.text;
  for (const [u, [a, b]] of spans) {
    // `line directives inside stay: the lines after it are counted from them.
    if (!keep.has(u) && ![...spans].some(([o, [c, d]]) => o !== u && keep.has(o) && c <= a && b <= d)) {
      text = text.slice(0, a) + text.slice(a, b).split("\n").map((l) => (/^`line\b/.test(l) ? l : " ".repeat(l.length))).join("\n") + text.slice(b);
    }
  }

  const { tokens } = lex(text);
  const reads: string[] = [];
  const edits: { at: number; length: number; text: string }[] = [];
  const unitAt = (at: number) => index.units.find((u) => keep.has(u) && at >= spans.get(u)![0] && at < spans.get(u)![1]);
  const declared = new Map<HdlUnit | undefined, Set<string>>();
  const shared = new Set([...index.loose, ...index.units.filter((u) => u.kind === "package").flatMap((u) => u.symbols)].map((s) => s.name.replace(/^\\/, "")));
  const declares = (u: HdlUnit | undefined, n: string) => {
    if (!declared.has(u)) declared.set(u, new Set(u ? [...u.symbols, ...u.instances].map((s) => s.name.replace(/^\\/, "")) : []));
    return declared.get(u)!.has(n) || shared.has(n);
  };
  tokens.forEach((k, i) => {
    const next = tokens[i + 1]?.t;
    const before = tokens[i - 1]?.t;
    if (k.kind === "directive") {
      if (!DIRECTIVES.has(k.t)) throw new Refused(`Your code uses ${k.t}, which can't be used in graded code.`);
      if (k.t === "`line") {
        const file = tokens[i + 2]?.kind === "string" ? tokens[i + 2].t.slice(1, -1) : "";
        if (!file.startsWith(`${dir}/`) || !(file.slice(dir.length + 1) in own)) throw new Refused("Your code uses `line, which can't be used in graded code.");
      }
    } else if (k.t === "#" && next === "line") throw new Refused("Your code uses #line, which can't be used in graded code.");
    else if (k.kind === "system") {
      if (k.t === "$readmemh" || k.t === "$readmemb") {
        const name = tokens[i + 2];
        const path = name?.kind === "string" ? name.t.slice(1, -1).replace(/^\.\//, "") : "";
        if (next !== "(" || !(path in own)) throw new Refused(`${k.t} needs the name of one of your own files here, written out in quotes.`);
        reads.push(path);
        edits.push({ at: name.at, length: name.t.length, text: `"${dir}/${path}"` });
      } else if (!ALLOWED.has(k.t) && !SILENT.has(k.t)) throw new Refused(`Your design uses ${k.t}, which can't be used in graded code. Keep files, plusargs and test code in your own testbench.`);
    } else if (k.t === "bind") throw new Refused("Your code uses bind, which can't be used in graded code.");
    else if ((k.t === "." || k.t === "::") && i > 0) {
      // What the name before the dot starts with: a.b, a[3].b, and b in a.b.c starts with a.
      let j = i - 1;
      while (tokens[j]?.t === "]") {
        let depth = 0;
        for (; j >= 0; j--) if (tokens[j].t === "]") depth++; else if (tokens[j].t === "[" && --depth === 0) break;
        j--;
      }
      const root = tokens[j];
      if (root?.kind === "name" && tokens[j - 1]?.t !== "." && (hidden.scopes.has(root.t) || /^genblk\d+$/.test(root.t)))
        throw new Refused(`Your code refers to ${root.t}${k.t}${next ?? ""}. That name can reach outside your design; use ports, or give your own block another name.`);
    } else if (k.kind === "name" && before !== "." && hidden.plain.has(k.t) && !declares(unitAt(k.at), k.t) && !named(k.t).length)
      throw new Refused(`Your code uses ${k.t}, which isn't declared in that module.`);
  });
  for (const e of edits.reverse()) text = text.slice(0, e.at) + e.text + text.slice(e.at + e.length);
  return { text, reads };
}

/**
 * Takes the student's own printing, ending and dumping out of a compiled program. The program says for each call which source file it is from.
 * The values a call would have taken from the stacks are dropped instead.
 */
export function silence(program: string, dir: string): string {
  const table = /^:file_names (\d+);\n((?: +".*";\n)+)/m.exec(program);
  if (!table) throw new Error("Unexpected compiled program layout: no file table.");
  const student = new Set<string>();
  table[2].split("\n").forEach((l, i) => {
    if (l.trim().startsWith(`"${dir}/`)) student.add(String(i));
  });
  return program.replace(/^( +)%vpi_call(?:\/[iw])? (\d+) \d+ "(\$\w+)".* \{(\d+) (\d+) (\d+)\};$/gm, (all, pad: string, file: string, task: string, v: string, r: string, s: string) => {
    if (!student.has(file) || !SILENT.has(task)) return all;
    return [["vec4", v], ["real", r], ["str", s]].filter(([, n]) => n !== "0").map(([k, n]) => `${pad}%pop/${k} ${n};`).join("\n");
  });
}
