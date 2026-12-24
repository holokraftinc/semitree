/** Builds the Mac proof's page, workers and engine files into desktop/dist. Run from the repository root after npm ci. */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { build } from "esbuild";

const out = "desktop/dist";
const lab = "src/features/chip-lab";
execFileSync(process.execPath, ["scripts/chip-lab/copy-yosys-assets.mjs"], { stdio: "inherit" });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: {
    main: "desktop/proof/main.ts",
    compile: `${lab}/compiler/compile.worker.ts`,
    simulation: `${lab}/simulation/simulation.worker.ts`,
    synthesis: `${lab}/synthesis/synthesis.worker.ts`,
  },
  outdir: out,
  bundle: true,
  format: "esm",
  target: "safari17",
  minify: true,
  // The services' default workers are replaced in main.ts; their URLs are never used.
  logOverride: { "empty-import-meta": "silent" },
  define: { "process.env.NODE_ENV": '"production"' },
});
for (const f of ["index.html", "style.css"]) cpSync(`desktop/proof/${f}`, `${out}/${f}`);
for (const d of ["iverilog", "yosys"]) cpSync(`public/chip-lab/${d}`, `${out}/chip-lab/${d}`, { recursive: true });
