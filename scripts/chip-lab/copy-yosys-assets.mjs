/**
 * Copies the pinned YoWASP Yosys build (npm package @yowasp/yosys) into public/chip-lab/yosys/<version>/, where the
 * Chip Lab's synthesis worker loads it. Runs before `dev` and `build`; the copies are generated (git-ignored).
 *
 * Every file is checked against the SHA-256 in src/features/chip-lab/synthesis/yosys-assets.json. A missing or
 * different file stops the build: the site never ships a Yosys build that wasn't pinned and tested.
 * (npm itself has already checked the package tarball against package-lock.json's sha512 integrity.)
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const manifest = JSON.parse(readFileSync(resolve("src/features/chip-lab/synthesis/yosys-assets.json"), "utf8"));
const pkgDir = resolve("node_modules/@yowasp/yosys");
const fail = (msg) => {
  console.error(`[yosys] ${msg}`);
  process.exit(1);
};
if (!existsSync(resolve(pkgDir, "package.json"))) fail(`${manifest.package} is not installed; run npm ci.`);
const installed = JSON.parse(readFileSync(resolve(pkgDir, "package.json"), "utf8")).version;
if (installed !== manifest.version) fail(`installed ${manifest.package}@${installed}, but yosys-assets.json pins ${manifest.version}.`);

const root = resolve("public/chip-lab/yosys");
const out = resolve(root, manifest.version);
mkdirSync(out, { recursive: true });
// Old versions are removed so the site only serves the pinned one.
for (const d of readdirSync(root, { withFileTypes: true })) {
  if (d.isDirectory() && d.name !== manifest.version) rmSync(resolve(root, d.name), { recursive: true, force: true });
}
for (const [name, { bytes, sha256 }] of Object.entries(manifest.files)) {
  const src = resolve(pkgDir, "gen", name);
  if (!existsSync(src)) fail(`missing ${src}`);
  const data = readFileSync(src);
  const got = createHash("sha256").update(data).digest("base64");
  if (data.length !== bytes || got !== sha256) fail(`${name} doesn't match the pinned checksum (got ${got}, ${data.length} bytes).`);
  const dest = resolve(out, name);
  if (!existsSync(dest) || createHash("sha256").update(readFileSync(dest)).digest("base64") !== sha256) copyFileSync(src, dest);
}
writeFileSync(
  resolve(out, "SHA256SUMS.txt"),
  Object.entries(manifest.files)
    .map(([n, f]) => `${Buffer.from(f.sha256, "base64").toString("hex")}  ${n}`)
    .join("\n") + "\n",
);
console.log(`[yosys] ${manifest.package}@${manifest.version}: ${Object.keys(manifest.files).length} verified files in public/chip-lab/yosys/${manifest.version}`);
