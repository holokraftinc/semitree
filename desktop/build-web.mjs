/** Builds the Mac app's pages into desktop/dist, with the engines and licence notices. Run from the repository root after npm ci. */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const web = "desktop/web";
const out = "desktop/dist";
const node = (...args) => execFileSync(process.execPath, args, { stdio: "inherit" });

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

writeFileSync(`${web}/app/chip-lab/licences/rust-packages.json`, JSON.stringify(rustPackages()));
node("scripts/chip-lab/copy-yosys-assets.mjs");
node("node_modules/next/dist/bin/next", "build", web);
rmSync(out, { recursive: true, force: true });
cpSync(`${web}/out`, out, { recursive: true });
cpSync("src/app/icon.svg", `${out}/icon.svg`);
for (const d of ["iverilog", "yosys", "diagram", "layouts", "pdf-text"]) if (existsSync(`public/chip-lab/${d}`)) cpSync(`public/chip-lab/${d}`, `${out}/chip-lab/${d}`, { recursive: true });

const size = (d) => readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(join(d, e.name)) : statSync(join(d, e.name)).size), 0);
console.log(`desktop/dist: ${(size(out) / 1e6).toFixed(1)} MB`);
