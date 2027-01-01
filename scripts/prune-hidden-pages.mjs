#!/usr/bin/env node
/**
 * Runs after `next build` (postbuild). Next's static export writes a file even
 * for a page that calls notFound(), and GitHub Pages would serve it with
 * status 200. For the temporarily hidden Opportunities section
 * (docs/OPPORTUNITIES_HIDDEN.md) this removes those files, so its old URLs get
 * the site's real 404 page.
 *
 *   node scripts/prune-hidden-pages.mjs [out]
 *
 * Only pages that rendered the 404 are removed, so with
 * NEXT_PUBLIC_OPPORTUNITIES_ENABLED=true this does nothing.
 */
import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve(process.argv[2] ?? "out");
// college: the academic platform, off until NEXT_PUBLIC_ACADEMIC_ENABLED=true (docs/COLLEGE_ONBOARDING.md).
const SECTIONS = ["opportunities", "projects/industry", "college"];

let removed = 0;
function prune(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) prune(path.join(dir, e.name));
  const html = path.join(dir, "index.html");
  if (fs.existsSync(html) && fs.readFileSync(html, "utf8").includes("NEXT_HTTP_ERROR_FALLBACK;404")) {
    fs.rmSync(html);
    fs.rmSync(path.join(dir, "index.txt"), { force: true });
    removed++;
  }
  if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}
for (const s of SECTIONS) prune(path.join(OUT, s));
console.log(`Hidden pages: ${removed} removed from the build (they return the 404 page).`);
