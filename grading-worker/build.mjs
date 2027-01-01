/** Builds grading-worker/dist: the runner (for the sandbox image, with the compiler and simulator) and the supervisor. npm run grading:build */
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "sandbox/engine"), { recursive: true });
const common = { bundle: true, platform: "node", format: "esm", target: "node22", logLevel: "warning" };
await build({ ...common, entryPoints: [join(here, "src/runner.ts")], outfile: join(dist, "sandbox/runner.mjs") });
await build({ ...common, entryPoints: [join(here, "src/supervisor.ts")], outfile: join(dist, "supervisor.mjs") });
const version = /COMPILER_VERSION = "([^"]+)"/.exec(readFileSync(join(here, "../src/features/chip-lab/compiler/compiler-types.ts"), "utf8"))[1];
for (const t of ["ivlpp", "ivl", "vvp"]) for (const x of ["mjs", "wasm"]) cpSync(join(here, `../public/chip-lab/iverilog/${version}/${t}.${x}`), join(dist, `sandbox/engine/${t}.${x}`));
cpSync(join(here, "Dockerfile"), join(dist, "sandbox/Dockerfile"));
console.log(`grading-worker/dist is ready (engine ${version}).`);
