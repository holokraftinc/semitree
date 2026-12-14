/**
 * Chip Lab Phase 8: writes public/chip-lab/layouts/manifest.json after generate-layouts.sh: tool versions, the PDK
 * version, each template's LibreLane config, and a SHA-256 for every published picture, so anyone can tell exactly
 * how a picture was made and whether it changed since.
 *
 *   node scripts/layouts/write-manifest.mjs <versions.txt>
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "public/chip-lab/layouts");
const versionsFile = process.argv[2];
const tools = {};
if (versionsFile && existsSync(versionsFile))
  for (const line of readFileSync(versionsFile, "utf8").split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) tools[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const templates = {};
for (const file of readdirSync(resolve(root, "scripts/layouts/configs")).sort()) {
  const id = file.replace(/\.json$/, "");
  const layoutJson = resolve(root, "content/chip-lab/templates", id, "layout.json");
  if (!existsSync(layoutJson)) continue;
  const layout = JSON.parse(readFileSync(layoutJson, "utf8"));
  const files = {};
  for (const p of [layout.image, layout.detailImage].filter(Boolean)) {
    const abs = resolve(root, "public", p.replace(/^\//, ""));
    files[p] = { bytes: readFileSync(abs).length, sha256: sha(abs) };
  }
  templates[id] = {
    config: JSON.parse(readFileSync(resolve(root, "scripts/layouts/configs", file), "utf8")),
    rtl: `content/chip-lab/templates/${id}/design.v`,
    rtlSha256: sha(resolve(root, "content/chip-lab/templates", id, "design.v")),
    generatedAt: layout.generatedAt,
    drcErrors: layout.drcErrors,
    lvsErrors: layout.lvsErrors,
    files,
  };
}

const manifest = {
  about:
    "Precomputed educational layout pictures for the Chip Lab starter templates. Made offline by scripts/layouts/generate-layouts.sh; not live layouts of any learner's design, and not sign-off or fabrication-ready layouts.",
  tools,
  licences: {
    pictures: "Rendered from layouts that contain SkyWater Sky130 standard-cell geometry (Apache-2.0). See NOTICE.md in this folder.",
    pdk: "SkyWater Sky130 PDK and sky130_fd_sc_hd: Apache-2.0. open_pdks: Apache-2.0.",
    flow: "LibreLane: Apache-2.0. OpenROAD: BSD-3-Clause. Yosys: ISC. Magic: permissive Regents of the University of California licence. KLayout: GPL-2.0-or-later. Netgen: GPL. The tools are not redistributed; only their output pictures are.",
  },
  templates,
};
writeFileSync(resolve(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`Wrote public/chip-lab/layouts/manifest.json (${Object.keys(templates).length} templates)`);
