#!/usr/bin/env node
/**
 * Branding audit of the built site: no student-facing page names the third-party programs behind Chip Lab, or calls
 * Semitree "open source".
 *
 *   npm run build && npm run chip-lab:branding-audit          # checks out/, every page must pass
 *   node scripts/chip-lab/branding-audit.mjs <dir>             # another export folder
 *   node scripts/chip-lab/branding-audit.mjs out --chip-lab-only   # the deploy check (see below)
 *
 * With --chip-lab-only (used by .github/workflows/deploy.yml) a mention fails the run only in Chip Lab pages, the
 * sitemap, robots.txt and the search index; elsewhere (for example articles fetched from the CMS at build time,
 * which can mention these tools as part of the industry) it is printed as a warning for a person to review.
 *
 * Checks every exported page (HTML without its scripts: visible text, titles, meta descriptions, alt and aria
 * text, links), sitemap.xml, robots.txt, the search index and the template layout pictures. JavaScript bundles are
 * not scanned (they contain the libraries themselves); the text the Chip Lab workspace renders in the browser is
 * checked by src/features/chip-lab/branding.test.ts (source and engine output) and the Chip Lab browser tests
 * (scripts/e2e/branding-check.cjs).
 *
 * Allowlist (LEGAL_ALLOWLIST in banned-terms.cjs): /chip-lab/licences/ and the licence/source pages it links. Those
 * must name the software: its licences require the notices and, for the GPL programs, the source offer.
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { findBanned, isLegalPath } = require("./banned-terms.cjs");

const args = process.argv.slice(2);
const chipLabOnly = args.includes("--chip-lab-only");
const root = args.find((a) => !a.startsWith("--")) || "out";
const mustPass = (urlPath) => !chipLabOnly || /^\/(chip-lab\/|sitemap|robots\.txt|search-index\.json)/.test(urlPath);
if (!existsSync(root)) {
  console.error(`No ${root}/ folder. Run the build first.`);
  process.exit(2);
}

const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === "_next") continue;
      walk(p);
    } else if (/\.(html|xml|txt|svg|md)$/.test(name) || name === "search-index.json") files.push(p);
  }
};
walk(root);

const visible = (html) =>
  html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<link\b[^>]*>/gi, " ")
    // The Content Security Policy tag (scripts/security/apply-csp.mjs) is never shown; its 'wasm-unsafe-eval'
    // keyword is browser syntax, not a tool name.
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/gi, " ");

let checked = 0;
let allowed = 0;
const failures = [];
const warnings = [];
for (const f of files) {
  const urlPath = "/" + relative(root, f).split(sep).join("/");
  if (isLegalPath(urlPath)) {
    allowed++;
    continue;
  }
  // Licence texts shipped beside the engines (COPYING, SOURCE, checksums) are under the allowlisted folders above.
  const raw = readFileSync(f, "utf8");
  let text = f.endsWith(".html") ? visible(raw) : raw;
  // The privacy notice has the site's one link to the Third-Party Notices. Its words are checked, its address isn't.
  if (urlPath.startsWith("/privacy/")) text = text.replaceAll("/chip-lab/licences/", "");
  checked++;
  for (const h of findBanned(text)) (mustPass(urlPath) ? failures : warnings).push(`${urlPath}: ${h.term} ("…${h.context}…")`);
}

console.log(`Branding audit of ${root}/: ${checked} files checked, ${allowed} licence files allowlisted.`);
if (warnings.length) {
  console.warn(`${warnings.length} mention(s) outside Chip Lab to review (not failing the run):`);
  for (const w of warnings.slice(0, 100)) console.warn("  " + w);
}
if (failures.length) {
  console.error(`${failures.length} student-facing mention(s) of third-party names:`);
  for (const f of failures.slice(0, 200)) console.error("  " + f);
  process.exit(1);
}
console.log(warnings.length ? "No third-party program names in Chip Lab pages (see the warnings above for other pages)." : "No third-party program names or open-source wording outside the licence pages.");
