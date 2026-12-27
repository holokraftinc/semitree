/**
 * Checks that the built site still carries every notice and source offer that its software's licences require. Hiding
 * licences from the product must never lose them: this fails the build (npm run legal:notices) and the deploy.
 *
 *   node scripts/legal/check-notices.mjs [out]
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "out";
const problems = [];
const read = (path) => {
  const file = join(out, path);
  if (existsSync(file)) return readFileSync(file);
  problems.push(`${path} is missing`);
  return Buffer.alloc(0);
};
const has = (path, ...words) => {
  const text = read(path).toString();
  if (text) for (const w of words) if (!text.includes(w)) problems.push(`${path} doesn't mention "${w}"`);
};

const chipLab = !/NEXT_HTTP_ERROR_FALLBACK;404/.test(read("chip-lab/licences/index.html"));
if (chipLab) {
  has("chip-lab/licences/index.html", "Icarus Verilog", "GNU General Public License", "Yosys", "elkjs", "Eclipse Public License", "PDF.js", "CodeMirror", "Marijn Haverbeke", "SkyWater", "/chip-lab/iverilog/", "/chip-lab/yosys/", "/chip-lab/diagram/", "/chip-lab/pdf-text/", "/chip-lab/layouts/NOTICE.md", "/chip-lab/licences/libraries.txt");
  has("privacy/index.html", "/chip-lab/licences/");
}
has("chip-lab/yosys/index.html", "Claire Xenia Wolf", "Regents of the University of California", "Michael Popoloski", "Martin Povi");
has("chip-lab/diagram/index.html", "Eclipse Public License", "github.com/kieler/elkjs");
has("chip-lab/pdf-text/index.html", "Apache License");
has("chip-lab/layouts/NOTICE.md", "The SkyWater PDK Authors", "Apache License");
has("chip-lab/licences/libraries.txt", "react", "next", "@codemirror/view", "three", "Permission is hereby granted", "Meta Platforms");

// The GPL programs: licence text, source and build script in the folder that serves them, exactly as listed there.
const programs = join(out, "chip-lab/iverilog");
const versions = existsSync(programs) ? readdirSync(programs, { withFileTypes: true }).filter((d) => d.isDirectory()) : [];
if (!versions.length) problems.push("chip-lab/iverilog/ has no program folder");
for (const { name } of versions) {
  const folder = `chip-lab/iverilog/${name}`;
  has(`${folder}/COPYING.txt`, "GNU GENERAL PUBLIC LICENSE");
  has(`${folder}/SOURCE.txt`, "Complete corresponding source");
  read(`${folder}/build.sh.txt`);
  const archive = `iverilog-${name}-source.tar.gz`;
  const hash = createHash("sha256").update(read(`${folder}/${archive}`)).digest("hex");
  if (!read(`${folder}/SHA256SUMS.txt`).toString().includes(hash)) problems.push(`${folder}/${archive} isn't the archive in SHA256SUMS.txt`);
  has("chip-lab/iverilog/index.html", `${name}/${archive}`, `${name}/COPYING.txt`);
}

if (problems.length) {
  console.error(`Third-party notices: ${problems.length} problem(s). The site must not be published like this.`);
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}
console.log("Third-party notices: every required notice, licence text and source archive is in the build.");
