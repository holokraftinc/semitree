/** Builds the Mac app's pages into desktop/dist, with the engines and licence notices. Run from the repository root after npm ci. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const web = "desktop/web";
const out = "desktop/dist";
const node = (...args) => execFileSync(process.execPath, args, { stdio: "inherit" });

const version = (name) => JSON.parse(readFileSync(`node_modules/${name}/package.json`, "utf8")).version;

/**
 * What the app needs to work without the internet, for its check at every start (src-tauri/src/offline.rs). The pages'
 * own files are told apart by something only that part contains, so a part that is no longer bundled fails the build.
 */
function offlineManifest() {
  const PARTS = [
    { id: "compiler", label: "Compiler", path: /iverilog\/([^/]+)\/(ivl|ivlpp)\.(mjs|wasm)$/ },
    { id: "simulator", label: "Simulator", path: /iverilog\/([^/]+)\/vvp\.(mjs|wasm)$/ },
    { id: "synthesis", label: "Synthesis", path: /yosys\/([^/]+)\/(?!.*(LICENSE|COPYING|NOTICE))[^/]+\.(js|wasm|tar)$/ },
    { id: "waveforms", label: "Waveforms", text: "That waveform is no longer open" },
    { id: "diagram", label: "Gate diagram", text: "org.eclipse.elk.layered", version: version("elkjs") },
    { id: "editor", label: "Code editor", text: "cm-content", version: version("@codemirror/view") },
    { id: "templates", label: "Templates and their pictures", text: "Describe a logic gate with a continuous assignment", path: /chip-lab\/layouts\// },
    { id: "licences", label: "Licences and sources", path: /^\/(licences\/|chip-lab\/(iverilog|yosys|diagram|pdf-text|licences)\/)/ },
    { id: "pages", label: "Pages", path: /./ },
  ].map((p) => ({ ...p, files: [] }));
  for (const e of readdirSync(out, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue;
    const file = join(e.parentPath, e.name);
    const path = file.slice(out.length);
    const bytes = readFileSync(file);
    const text = path.startsWith("/_next/") && path.endsWith(".js") ? bytes.toString() : null;
    const part = PARTS.find((p) => p.path?.test(path) || (text !== null && p.text && text.includes(p.text)));
    part.version ??= part.path?.exec(path)?.[1]?.match(/^s?\d.*/)?.[0];
    part.files.push({ path, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
  }
  const empty = PARTS.filter((p) => !p.files.length).map((p) => p.id);
  if (empty.length) throw new Error(`Nothing is bundled for: ${empty.join(", ")}`);
  const app = JSON.parse(readFileSync("desktop/src-tauri/tauri.conf.json", "utf8")).version;
  return { app, parts: PARTS.map(({ id, label, version, files }) => ({ id, label, version, files: files.sort((a, b) => (a.path < b.path ? -1 : 1)) })) };
}

/** The Rust libraries that end up in a Mac build, for the licences page. */
function rustPackages() {
  const run = (args) => execFileSync("cargo", args, { cwd: "desktop/src-tauri", encoding: "utf8", maxBuffer: 1 << 28 });
  const list = new Map();
  for (const target of ["aarch64-apple-darwin", "x86_64-apple-darwin"])
    for (const line of run(["tree", "--locked", "--target", target, "--edges", "normal", "--prefix", "none", "--format", "{p}\t{l}"]).split("\n")) {
      const [p, license] = line.replace(" (*)", "").split("\t");
      const [name, version] = p.split(" ");
      if (name && name !== "semitree-chip-lab") list.set(`${name} ${version}`, { name, version: version.replace(/^v/, ""), license: license || "see the package" });
    }
  return [...list.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Licence texts of every library in the app, each text once: MIT and its like ask for the notice to go along with the program. */
function licenceTexts(packages) {
  const crates = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--format-version", "1"], { cwd: "desktop/src-tauri", encoding: "utf8", maxBuffer: 1 << 28 })).packages;
  const libraries = packages.map(({ name, version }) => {
    const c = crates.find((c) => c.name === name && c.version === version);
    return { name, version, license: c.license, authors: c.authors, folder: dirname(c.manifest_path), source: `https://crates.io/crates/${name}/${version}` };
  });
  // What the pages were built from (next.config.mjs), and synthesis, which is copied.
  for (const folder of [...JSON.parse(readFileSync(`${web}/.next/packages.json`, "utf8")), "node_modules/@yowasp/yosys"]) {
    const { name, version, license, author } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
    libraries.push({ name, version, license, authors: [author?.name ?? author].filter(Boolean), folder, source: `https://www.npmjs.com/package/${name}/v/${version}` });
  }
  const texts = new Map();
  const without = [];
  for (const l of libraries) {
    const files = readdirSync(l.folder, { withFileTypes: true }).filter((e) => e.isFile() && /^(licen[cs]e|copying|notice|copyright|unlicense)/i.test(e.name));
    if (!files.length) without.push(l);
    for (const f of files) {
      const text = readFileSync(join(l.folder, f.name), "utf8").trim();
      const key = text.replace(/\s+/g, " ");
      if (!texts.has(key)) texts.set(key, { text, of: new Set() });
      texts.get(key).of.add(`${l.name} ${l.version}`);
    }
  }
  const line = "=".repeat(100);
  const MIT = readFileSync("node_modules/react/LICENSE", "utf8").split(/(?=Permission is hereby granted)/)[1].trim();
  return [
    "Licences of the libraries in Semitree Chip Lab for macOS. All are unmodified, and their source code is where each name says.",
    ...libraries.map((l) => `${l.name} ${l.version} · ${l.license ?? "see its text"} · ${l.source}`),
    ...[...texts.values()].flatMap(({ text, of }) => [`\n${line}\n${[...of].join(", ")}\n${line}\n`, text]),
    `\n${line}\nLibraries that come without a licence file. Each is under the licence its own description names.\n${line}\n`,
    ...without.map((l) => `${l.name} ${l.version}, © ${l.authors.join(", ") || "its authors"} · ${l.license} · ${l.source}`),
    `\nThe MIT licence, for those of them that name it:\n\n${MIT}`,
  ].join("\n");
}

const packages = rustPackages();
writeFileSync(`${web}/app/chip-lab/licences/rust-packages.json`, JSON.stringify(packages));
node("scripts/chip-lab/copy-yosys-assets.mjs");
node("node_modules/next/dist/bin/next", "build", web);
rmSync(out, { recursive: true, force: true });
cpSync(`${web}/out`, out, { recursive: true });
cpSync("src/app/icon.svg", `${out}/icon.svg`);
for (const d of ["iverilog", "yosys", "diagram", "layouts", "pdf-text"]) if (existsSync(`public/chip-lab/${d}`)) cpSync(`public/chip-lab/${d}`, `${out}/chip-lab/${d}`, { recursive: true });

writeFileSync(`${out}/licences/libraries.txt`, licenceTexts(packages));

const manifest = offlineManifest();
writeFileSync(`${out}/offline-manifest.json`, JSON.stringify(manifest));
let total = 0;
for (const p of manifest.parts) {
  const bytes = p.files.reduce((n, f) => n + f.bytes, 0);
  total += bytes;
  console.log(`  ${p.label}${p.version ? ` ${p.version}` : ""}: ${p.files.length} files, ${(bytes / 1e6).toFixed(1)} MB`);
}
console.log(`desktop/dist: ${(total / 1e6).toFixed(1)} MB`);
