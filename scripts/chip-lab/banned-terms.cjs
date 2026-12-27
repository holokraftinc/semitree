/**
 * Third-party program names (and "open source" and licence wording) that must not appear in student-facing Chip Lab text.
 * The same list as BANNED_TERMS in src/features/chip-lab/branding.ts (branding.test.ts checks they match). Used by
 * scripts/chip-lab/branding-audit.mjs (built pages) and scripts/e2e/branding-check.cjs (pages in a browser).
 */
const BANNED_TERMS = [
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

/** [{ term, match, context }] for every banned term in `text`. */
function findBanned(text) {
  const hits = [];
  for (const { term, re } of BANNED_TERMS) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
    for (const m of text.matchAll(g)) {
      hits.push({ term, match: m[0], context: text.slice(Math.max(0, m.index - 50), m.index + m[0].length + 50).replace(/\s+/g, " ") });
      if (hits.length > 40) return hits;
    }
  }
  return hits;
}

/**
 * Student-reachable paths that may name the third-party software, because they are its licence notices and source
 * offers (required by the licences). Nothing else is allowlisted.
 */
const LEGAL_ALLOWLIST = [/^\/chip-lab\/licences\//, /^\/chip-lab\/iverilog\//, /^\/chip-lab\/yosys\//, /^\/chip-lab\/diagram\//, /^\/chip-lab\/pdf-text\//, /^\/chip-lab\/layouts\/(NOTICE\.md|manifest\.json)$/];

const isLegalPath = (p) => LEGAL_ALLOWLIST.some((re) => re.test(p));

module.exports = { BANNED_TERMS, findBanned, LEGAL_ALLOWLIST, isLegalPath };
