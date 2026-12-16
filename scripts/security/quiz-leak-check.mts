/**
 * Checks a build (out/) for quiz answers. Since 2026-12-16 quizzes need an account and are graded by the database
 * (migration 17), so no quiz page, script or data file may contain a quiz question's explanation (which gives the
 * answer away) or its answer key.
 *
 *   npm run build && npm run quiz:leak-check
 *
 * Allowed: public lesson pages whose own inline knowledge check or text happens to repeat a quiz explanation
 * (lesson checks are part of the free lesson, not a tracked quiz). They are listed below by page.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_QUIZZES } from "../../src/lib/learn/curriculum.ts";

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../out");
const ALLOWED: Record<string, string> = {
  "semiconductors/learn/boolean-algebra/": "the lesson text explains De Morgan's theorem in the same words as vlsi-module-end vm1",
  "semiconductors/learn/india-atmp-osat/": "the lesson's own knowledge check asks what ATMP stands for, like india-sample i1",
};

if (!fs.existsSync(OUT)) {
  console.error("out/ is missing. Run npm run build first.");
  process.exit(2);
}
const needles: Array<{ quiz: string; q: string; text: string }> = [];
for (const quiz of ALL_QUIZZES)
  for (const q of quiz.questions) {
    if (q.explanation && q.explanation.length > 40) needles.push({ quiz: quiz.id, q: q.id, text: q.explanation.slice(0, 40) });
    if (q.kind === "calculation" && q.working?.length > 40) needles.push({ quiz: quiz.id, q: q.id, text: q.working.slice(0, 40) });
  }
const files: string[] = [];
const walk = (d: string) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(html|js|txt|json)$/.test(e.name)) files.push(p);
  }
};
walk(OUT);
const unescape = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\\u0026/g, "&").replace(/\\"/g, '"');
const bad: string[] = [];
for (const f of files) {
  const rel = path.relative(OUT, f).replace(/index\.(html|txt)$/, "");
  const s = unescape(fs.readFileSync(f, "utf8"));
  for (const n of needles) {
    if (!s.includes(n.text)) continue;
    if (ALLOWED[rel]) continue;
    bad.push(`${path.relative(OUT, f)}: explanation of ${n.quiz} ${n.q}`);
  }
}
console.log(`quiz leak check: ${needles.length} explanations from ${ALL_QUIZZES.length} quizzes, ${files.length} files`);
if (bad.length) {
  console.error(`FAIL: quiz answers found in the build:\n  ${bad.slice(0, 30).join("\n  ")}`);
  process.exit(1);
}
console.log("OK: no quiz answers in the build (allowed lesson pages: " + Object.keys(ALLOWED).length + ")");
