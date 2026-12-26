/**
 * Drives the self-test app through compiling, simulating, synthesizing and waveforms: each engine in its own process,
 * stopped, crashed and restarted, with the results on the disk after a restart. Writes engine-cases.json with the times.
 *
 *   node desktop/test-engines.mjs <program> <folder for reports>     On Linux under xvfb-run and dbus-run-session.
 */
import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, writeSync } from "node:fs";
import http from "node:http";
import { cpus, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const here = fileURLToPath(new URL(".", import.meta.url));
const mac = process.platform === "darwin";
mkdirSync(process.argv[3], { recursive: true });
const program = resolve(process.argv[2]);
const out = realpathSync(resolve(process.argv[3]));
const [home, work, shots] = ["home", "work", "shots"].map((d) => join(out, d));
for (const d of [home, work, shots]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}

/** The website's own test designs. */
const source = ts.transpileModule(readFileSync(join(here, "../src/features/chip-lab/sim-studio/fixtures/projects.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { COUNTER, COUNTER_TB } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

/** About 100 MB, as a long simulation in another tool leaves behind: 64 buses that each count at their own pace. */
function largeWaveform(path) {
  const f = openSync(path, "w");
  const code = (i) => String.fromCharCode(33 + i);
  writeSync(f, `$timescale 1ns $end\n$scope module soc $end\n${Array.from({ length: 64 }, (_, i) => `$var wire 16 ${code(i)} bus${i} [15:0] $end`).join("\n")}\n$upscope $end\n$enddefinitions $end\n`);
  let t = 0;
  for (let bytes = 0; bytes < 100e6; ) {
    let part = "";
    for (let k = 0; k < 2000; k++, t++) {
      part += `#${t * 10}\n`;
      for (let i = t % 8; i < 64; i += 8) part += `b${((t >> (i % 5)) & 0xffff).toString(2)} ${code(i)}\n`;
    }
    bytes += writeSync(f, part);
  }
  closeSync(f);
}
mkdirSync(join(work, "bench/rtl"), { recursive: true });
writeFileSync(join(work, "bench/rtl/counter.v"), COUNTER);
largeWaveform(join(work, "bench/large.vcd"));

let app;
const running = (pid) => {
  try {
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};
const OPS = {
  sources: () => ({ COUNTER, COUNTER_TB }),
  processes: ({ engine }) => ({ app: app.pid, engine: running(engine) ? engine : null }),
  cases: ({ cases }) => writeFileSync(join(out, "engine-cases.json"), JSON.stringify({ system: `${process.platform} ${process.arch}`, processor: cpus()[0].model, memory: totalmem(), cases }, null, 1)),
  shot({ name }) {
    try {
      const file = join(shots, `${name}.png`);
      if (mac) execFileSync("screencapture", ["-x", file]);
      else execFileSync("import", ["-window", "root", file]);
    } catch {
      /* no picture */
    }
  },
};
const helper = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    try {
      const answer = OPS[req.url.slice(1)](JSON.parse(body));
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ answer: answer ?? null }));
    } catch (e) {
      console.log(`  outside: ${req.url}: ${e.message}`);
      res.writeHead(500).end();
    }
  });
});
await new Promise((r) => helper.listen(0, "127.0.0.1", r));

const env = {
  ...process.env, HOME: home, SEMITREE_TEST_SUPABASE_URL: `http://127.0.0.1:${helper.address().port}`, SEMITREE_TEST_KEYCHAIN: home, SEMITREE_SELF_TEST_SCRIPT: join(here, "self-test/driver.js"),
  SEMITREE_SELF_TEST_FOLDER: work, SEMITREE_SELF_TEST_SECONDS: "600",
};
for (const name of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete env[name];

let failed = false;
const check = (name, ok, note = "") => {
  console.log(`  ${ok ? "✓" : "✗"} ${name}${note ? ` (${note})` : ""}`);
  failed ||= !ok;
};
const engines = new Set();
for (const phase of ["engines", "engines-again"]) {
  const report = join(out, `report-${phase}.json`);
  rmSync(report, { force: true });
  const log = openSync(join(out, `app-${phase}.log`), "w");
  const code = await new Promise((r) => (app = spawn(program, [], { env: { ...env, SEMITREE_SELF_TEST: phase, SEMITREE_SELF_TEST_REPORT: report }, stdio: ["ignore", log, log] })).on("exit", (c) => r(c ?? 1)));
  let r;
  try {
    r = JSON.parse(readFileSync(report, "utf8"));
  } catch {
    check(`${phase}: a report`, false, `exit code ${code}`);
    break;
  }
  for (const s of r.results) check(s.name, s.ok, s.note);
  for (const e of r.errors) check(`page error: ${e}`, false);
  check(`${r.passed} of ${r.total} steps on the ${phase} launch`, r.passed === r.total && code === 0, `exit code ${code}`);
  if (r.passed !== r.total) {
    console.log(readFileSync(join(out, `app-${phase}.log`), "utf8").split("\n").slice(-25).join("\n"));
    break;
  }
}
const files = readdirSync(home, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
try {
  const { cases, processor } = JSON.parse(readFileSync(join(out, "engine-cases.json"), "utf8"));
  for (const c of cases) if (c.report?.process) engines.add(c.report.process);
  // macOS may take a moment to end them.
  await new Promise((r) => setTimeout(r, 3000));
  const left = [...engines].filter((pid) => /WebContent|WebKitWebProcess/.test(running(pid)));
  check("no engine is left when the app has quit", engines.size > 1 && !left.length, `${engines.size} processes were used`);
  console.log(`\n  ${processor}\n  ms total   load    run  memory  case`);
  for (const c of cases) console.log(`  ${String(c.ms).padStart(8)} ${String(c.report?.loadMs ?? "").padStart(6)} ${String(c.report?.runMs ?? "").padStart(6)} ${(c.report ? `${Math.round(c.report.peakMemory / 2 ** 20)} MB` : "").padStart(7)}  ${c.id}`);
} catch (e) {
  check("the engine cases", false, e.message);
}
check("runs left no half-written files", !files.some((f) => /\.(tmp|part)$/.test(f)));
rmSync(join(work, "bench/large.vcd"), { force: true });
helper.close();
process.exit(failed ? 1 : 0);
