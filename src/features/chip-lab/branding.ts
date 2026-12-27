/**
 * Student-facing names for the Chip Lab's engines, and the rewrite applied to everything the engines print before a
 * learner sees it.
 *
 * Chip Lab is presented as one Semitree product. The third-party programs that do the work (named in the internal
 * code, docs and build config, and credited in the Third-Party Notices, /chip-lab/licences/) are not named in the
 * student-facing interface. This file is the single source of the names that are shown instead.
 *
 *   internal                           shown to learners
 *   Icarus Verilog (ivlpp + ivl)       Semitree RTL Compiler
 *   Icarus Verilog's vvp               Semitree Simulation Engine
 *   Yosys (YoWASP build)               Semitree Synthesis Engine
 *   CodeMirror                         Semitree Code Editor
 *   elkjs + Semitree's gate drawing    Semitree Circuit Visualizer
 *   WebAssembly                        Browser-based Processing Engine
 *
 * Legal notices are not affected: /chip-lab/licences/ and the notice pages it links keep the real names, licences
 * and source offers (some licences, such as the GPL's, require them). scripts/chip-lab/branding-audit.mjs and
 * branding.test.ts check that no other student-facing text names these programs.
 */

export const PRODUCT = {
  compiler: "Semitree RTL Compiler",
  simulator: "Semitree Simulation Engine",
  synthesis: "Semitree Synthesis Engine",
  editor: "Semitree Code Editor",
  visualizer: "Semitree Circuit Visualizer",
  engine: "Browser-based Processing Engine",
} as const;

/**
 * The names to show for the engines' internal ids. The ids are kept with every run and saved setting, so they never
 * change; files a learner downloads get these names instead (see brandEngineIds).
 */
const ENGINE_NAMES: Record<string, string> = { "icarus-wasm": PRODUCT.simulator };

/** A copy of `value` for a downloaded file: engine ids under `engine` and `engineId` become the names learners know. */
export function brandEngineIds<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (key, v) => ((key === "engine" || key === "engineId") && typeof v === "string" ? (ENGINE_NAMES[v] ?? v) : v))) as T;
}

/**
 * Words that must not appear in student-facing Chip Lab text (checked by the tests). Each is matched as a whole word,
 * case-insensitive unless the pattern says otherwise. Keep in step with scripts/chip-lab/banned-terms.cjs. Licence
 * wording is on the list too: it belongs in the Third-Party Notices, not in the product.
 */
export const BANNED_TERMS: { term: string; re: RegExp }[] = [
  { term: "open source", re: /\bopen[\s-]?source\b/i },
  { term: "Yosys", re: /\byosys(hq)?\b/i },
  { term: "YoWASP", re: /\byowasp\b/i },
  { term: "slang", re: /\b(read_)?slang\b/i },
  { term: "Icarus", re: /\bicarus\b/i },
  { term: "iverilog", re: /\biverilog\b/i },
  { term: "ivlpp / ivl", re: /\bivl(pp)?\b/i },
  { term: "VVP", re: /\bvvp\b/i },
  { term: "CodeMirror", re: /\bcode-?mirror\b/i },
  { term: "Lezer", re: /\blezer\b/i },
  { term: "DigitalJS", re: /\bdigitaljs\b/i },
  { term: "netlistsvg", re: /\bnetlistsvg\b/i },
  { term: "elkjs / ELK", re: /\belk(js)?\b|eclipse layout kernel/i },
  { term: "WebAssembly", re: /\bweb-?assembly\b/i },
  { term: "WASM", re: /\bwasm\b/i },
  { term: "Emscripten", re: /\bemscripten\b/i },
  { term: "LibreLane / OpenLane", re: /\b(libre|open)lane\b/i },
  { term: "OpenROAD", re: /\bopenroad\b/i },
  { term: "KLayout", re: /\bklayout\b/i },
  { term: "Netgen", re: /\bnetgen\b/i },
  { term: "Sky130 / SkyWater", re: /\bsky-?130\w*|\bskywater\b/i },
  { term: "open_pdks", re: /\bopen_pdks\b/i },
  { term: "GTKWave", re: /\bgtkwave\b/i },
  { term: "PDF.js", re: /\bpdf\.?js\b|\bpdfjs\b/i },
  { term: "licence wording", re: /\blicen[cs]es?\b|\bthird[\s-]party (software|librar(y|ies)|licen[cs]\w*)|\bpowered by\b/i },
];

/** The banned terms found in `text` (empty when it is clean). */
export function findBannedTerms(text: string): string[] {
  return BANNED_TERMS.filter((b) => b.re.test(text)).map((b) => b.term);
}

// Rewrites, in order. The engines' own words are kept (an error stays the engine's error), only the program names
// change. Longer names go first so "Icarus Verilog" isn't half-rewritten by a shorter rule.
const REWRITES: [RegExp, string][] = [
  // The synthesis engine's start-up banner box (name, copyright line, licence text): dropped from the shown log.
  // It is a program banner, not the licence notice; the licence and copyright are on the licences page.
  [/^[ \t]*\/-{10,}\\[ \t]*\n(?:[ \t]*\|.*\|[ \t]*\n)+[ \t]*\\-{10,}\/[ \t]*\n?/gm, ""],
  // "Yosys 0.70 (git sha1 …, Release, Clang …)" version lines.
  [/^[ \t]*Yosys \d[^\n]*$/gm, `${PRODUCT.synthesis}`],
  [/\bYosys Open SYnthesis Suite\b/g, PRODUCT.synthesis],
  [/\bIcarus Verilog(?:'s)? vvp\b/gi, PRODUCT.simulator],
  [/\bIcarus Verilog\b/gi, PRODUCT.compiler],
  [/\bIcarus\b/gi, PRODUCT.compiler],
  [/\biverilog\b/gi, PRODUCT.compiler],
  [/\bivlpp\b/gi, PRODUCT.compiler],
  [/\bivl\b/gi, PRODUCT.compiler],
  [/\bVVP\b/g, PRODUCT.simulator],
  [/\bvvp\b/g, PRODUCT.simulator],
  [/\byosys-abc\b/gi, "gate mapper"],
  [/\bYoWASP\b/gi, PRODUCT.synthesis],
  [/\b(?:read_)?slang\b/gi, "source reader"],
  [/\byosys(?:hq)?\b/gi, PRODUCT.synthesis],
  // The synthesis engine's gate-mapping step names its helper in the log.
  [/\bABC RESULTS:/g, "Mapping results:"],
  [/\bABC:/g, "mapper:"],
  [/\b(Executing|Executed|Re-integrating|Running) ABC\b/g, "$1 gate-mapping"],
  [/\bABC (pass|script|results)\b/g, "gate-mapping $1"],
  [/\(technology mapping using ABC\)/g, "(technology mapping)"],
  [/\bweb-?assembly\b/gi, PRODUCT.engine],
  [/\bwasm\b/gi, "engine"],
  [/\bemscripten\b/gi, "engine"],
  [/\bcode-?mirror\b/gi, PRODUCT.editor],
  [/\belk(?:js)?\b/gi, PRODUCT.visualizer],
  [/\bopen[\s-]?source\b/gi, "free"],
];

/** Rewrites third-party program names in engine output to the Semitree names. Idempotent. */
export function brandText(text: string): string;
export function brandText(text: string | null | undefined): string | null | undefined;
export function brandText(text: string | null | undefined) {
  if (!text) return text;
  let out = text;
  for (const [re, to] of REWRITES) out = out.replace(re, to);
  return out;
}

interface Diag {
  message: string;
  raw: string;
  notes?: string[];
}
const brandDiag = <D extends Diag>(d: D): D => ({ ...d, message: brandText(d.message), raw: brandText(d.raw), ...(d.notes ? { notes: d.notes.map((n) => brandText(n)) } : {}) });

/** A compile result as shown to the learner: every message, raw line and output stream rewritten. */
export function brandCompileResult<R extends { stdout: string; stderr: string; message?: string; diagnostics: Diag[]; compiler: string }>(r: R): R {
  return { ...r, stdout: brandText(r.stdout), stderr: brandText(r.stderr), message: brandText(r.message) ?? undefined, diagnostics: r.diagnostics.map(brandDiag), compiler: PRODUCT.compiler };
}

/** A simulation result as shown to the learner (the compile step inside it too). */
export function brandSimulationResult<
  R extends {
    stdout: string;
    message?: string;
    notes: { title: string; text: string; raw?: string }[];
    compile: { stdout: string; stderr: string; message?: string; diagnostics: Diag[]; compiler: string } | null;
    streams?: { stdout: string; stderr: string };
  },
>(r: R): R {
  return {
    ...r,
    stdout: brandText(r.stdout),
    ...(r.streams ? { streams: { stdout: brandText(r.streams.stdout), stderr: brandText(r.streams.stderr) } } : {}),
    message: brandText(r.message) ?? undefined,
    notes: r.notes.map((n) => ({ ...n, title: brandText(n.title), text: brandText(n.text), ...(n.raw !== undefined ? { raw: brandText(n.raw) } : {}) })),
    compile: r.compile ? brandCompileResult(r.compile) : null,
  };
}

/** A synthesis result as shown to the learner. The netlists and statistics are data and are left exactly as made. */
export function brandSynthesisResult<R extends { log: string; message?: string; diagnostics: Diag[]; tool: string }>(r: R): R {
  return { ...r, log: brandText(r.log), message: brandText(r.message) ?? undefined, diagnostics: r.diagnostics.map(brandDiag), tool: PRODUCT.synthesis };
}
