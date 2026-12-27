/**
 * Measures the self-test app on this computer: starting, opening projects, searching, typing, saving, compiling, simulating and
 * loading a waveform, for designs from one module to 600 files. Every design checks its own result, so nothing fast but wrong
 * counts. Writes bench.json and bench.md, both with the hardware, the system and the engines they were measured with.
 *
 *   node desktop/test-bench.mjs <program> <folder for reports>     On Linux under xvfb-run and dbus-run-session.
 */
import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import http from "node:http";
import { cpus, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const mac = process.platform === "darwin";
mkdirSync(process.argv[3], { recursive: true });
const program = resolve(process.argv[2]);
const out = realpathSync(resolve(process.argv[3]));
const [home, work] = ["home", "work"].map((d) => join(out, d));
for (const d of [home, work]) {
  rmSync(d, { recursive: true, force: true });
  mkdirSync(d, { recursive: true });
}
const put = (path, text) => {
  mkdirSync(dirname(join(work, path)), { recursive: true });
  writeFileSync(join(work, path), text);
};
const config = (top) => JSON.stringify({ version: 1, includeDirs: ["rtl/include"], top, runTimeoutSec: 300 });

// ---------------------------------------------------------------------------------------------------- the projects
/** `lanes` lanes of `stages` stages each, every stage a file of its own. The testbench works out the same sums by itself. */
function pipeline(name, lanes, stages, cycles) {
  put(`${name}/rtl/include/defs.svh`, "`ifndef DEFS\n`define DEFS\n`define W 32\n`define MIX(a, k) (((a) << 5) ^ ((a) >> 3) ^ (k))\n`endif\n");
  for (let s = 0; s < stages; s++) {
    put(`${name}/rtl/stage/stage_${s}.sv`, `\`include "defs.svh"
// Stage ${s}: mixes its input with a constant of its own, once a clock.
module stage_${s} #(parameter int LANE = 0) (
  input  logic          clk,
  input  logic          rst_n,
  input  logic          valid_i,
  input  logic [\`W-1:0] data_i,
  output logic          valid_o,
  output logic [\`W-1:0] data_o
);
  localparam logic [\`W-1:0] KEY = 32'd${(s * 2654435761) % 4294967296} + LANE;
  logic [\`W-1:0] mixed;
  always_comb mixed = \`MIX(data_i, KEY);
  always_ff @(posedge clk or negedge rst_n)
    if (!rst_n) begin
      valid_o <= 1'b0;
      data_o  <= '0;
    end else begin
      valid_o <= valid_i;
      data_o  <= mixed;
    end
endmodule
`);
  }
  put(`${name}/rtl/lane.sv`, `\`include "defs.svh"
module lane #(parameter int LANE = 0) (input logic clk, rst_n, valid_i, input logic [\`W-1:0] data_i, output logic valid_o, output logic [\`W-1:0] data_o);
  logic          v [0:${stages}];
  logic [\`W-1:0] d [0:${stages}];
  assign v[0] = valid_i;
  assign d[0] = data_i;
${Array.from({ length: stages }, (_, s) => `  stage_${s} #(.LANE(LANE)) u_${s} (.clk(clk), .rst_n(rst_n), .valid_i(v[${s}]), .data_i(d[${s}]), .valid_o(v[${s + 1}]), .data_o(d[${s + 1}]));`).join("\n")}
  assign valid_o = v[${stages}];
  assign data_o = d[${stages}];
endmodule
`);
  put(`${name}/rtl/top.sv`, `\`include "defs.svh"
module top (input logic clk, rst_n, valid_i, input logic [\`W-1:0] data_i, output logic valid_o, output logic [\`W-1:0] sum_o);
  logic [${lanes - 1}:0] v;
  logic [\`W-1:0] d [0:${lanes - 1}];
  genvar g;
  generate
    for (g = 0; g < ${lanes}; g = g + 1) begin : lanes
      lane #(.LANE(g)) u (.clk(clk), .rst_n(rst_n), .valid_i(valid_i), .data_i(data_i + g), .valid_o(v[g]), .data_o(d[g]));
    end
  endgenerate
  logic [\`W-1:0] sum;
  always_comb begin
    sum = '0;
    for (int i = 0; i < ${lanes}; i++) sum = sum ^ d[i];
  end
  assign valid_o = &v;
  assign sum_o = sum;
endmodule
`);
  put(`${name}/tb/top_tb.sv`, `\`timescale 1ns/1ps
module top_tb;
  logic clk = 0, rst_n = 0, valid_i = 0, valid_o;
  logic [31:0] data_i = 0, sum_o;
  logic [31:0] want [0:${cycles - 1}];
  int sent = 0, got = 0, bad = 0;
  top dut (.clk(clk), .rst_n(rst_n), .valid_i(valid_i), .data_i(data_i), .valid_o(valid_o), .sum_o(sum_o));
  always #5 clk = ~clk;
  function automatic logic [31:0] model(input logic [31:0] x);
    logic [31:0] a, all;
    all = 0;
    for (int l = 0; l < ${lanes}; l++) begin
      a = x + l;
      for (int s = 0; s < ${stages}; s++) a = (a << 5) ^ (a >> 3) ^ (32'(s * 64'd2654435761) + l);
      all = all ^ a;
    end
    return all;
  endfunction
  always @(negedge clk) if (rst_n && valid_o) begin
    if (sum_o !== want[got]) bad = bad + 1;
    got = got + 1;
  end
  initial begin
    repeat (3) @(negedge clk);
    rst_n = 1;
    for (int i = 0; i < ${cycles}; i++) begin
      data_i = 32'h9E3779B9 * (i + 1);
      want[i] = model(data_i);
      valid_i = 1;
      sent = sent + 1;
      @(negedge clk);
    end
    valid_i = 0;
    repeat (${stages + 4}) @(negedge clk);
    if (bad == 0 && got == sent) $display("PASS: %0d results are right", got);
    else $display("FAIL: %0d wrong, %0d of %0d came", bad, got, sent);
    $finish;
  end
  initial begin
    $dumpfile("waves.vcd");
    $dumpvars(1, top_tb);
  end
endmodule
`);
  put(`${name}/chiplab.project.json`, config("top"));
}
put("small/rtl/counter.sv", "module counter (input logic clk, rst_n, output logic [7:0] q);\n  always_ff @(posedge clk or negedge rst_n) if (!rst_n) q <= '0; else q <= q + 1'b1;\nendmodule\n");
put("small/tb/counter_tb.sv", "module counter_tb;\n  logic clk = 0, rst_n = 0;\n  logic [7:0] q;\n  counter dut (.clk(clk), .rst_n(rst_n), .q(q));\n  always #5 clk = ~clk;\n  initial begin\n    @(negedge clk) rst_n = 1;\n    repeat (100) @(negedge clk);\n    if (q === 8'd100) $display(\"PASS\"); else $display(\"FAIL: %0d\", q);\n    $finish;\n  end\n  initial begin $dumpfile(\"waves.vcd\"); $dumpvars(0, counter_tb); end\nendmodule\n");
pipeline("medium", 4, 24, 500);
pipeline("large", 2, 600, 40);
pipeline("workload", 8, 16, 20000);
const count = (dir) => readdirSync(join(work, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.svh?$/.test(e.name)).map((e) => readFileSync(join(e.parentPath, e.name), "utf8"));
const PROJECTS = [
  { id: "small", what: "A counter and its testbench" },
  { id: "medium", what: "4 lanes of 24 stages, with an include file and macros" },
  { id: "large", what: "2 lanes of 600 stages, each in a file of its own" },
  { id: "workload", what: "8 lanes of 16 stages, 20,000 words checked against a model" },
].map((p) => ({ ...p, files: count(p.id).length, lines: count(p.id).reduce((n, t) => n + t.split("\n").length - 1, 0) }));
const WAVES = 100e6;
{
  const f = openSync(join(work, "small/long.vcd"), "w");
  const code = (i) => String.fromCharCode(33 + i);
  writeSync(f, `$timescale 1ns $end\n$scope module soc $end\n${Array.from({ length: 64 }, (_, i) => `$var wire 16 ${code(i)} bus${i} [15:0] $end`).join("\n")}\n$upscope $end\n$enddefinitions $end\n`);
  for (let bytes = 0, t = 0; bytes < WAVES; ) {
    let part = "";
    for (let k = 0; k < 2000; k++, t++) {
      part += `#${t * 10}\n`;
      for (let i = t % 8; i < 64; i += 8) part += `b${((t >> (i % 5)) & 0xffff).toString(2)} ${code(i)}\n`;
    }
    bytes += writeSync(f, part);
  }
  closeSync(f);
}

// --------------------------------------------------------------------------------------------------- this computer
const say = (cmd, ...args) => {
  try {
    return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};
const machine = {
  model: mac ? say("sysctl", "-n", "hw.model") : "not a Mac", processor: cpus()[0].model, cores: cpus().length, memory: `${Math.round(totalmem() / 2 ** 30)} GB`,
  system: mac ? `macOS ${say("sw_vers", "-productVersion")} (${say("sw_vers", "-buildVersion")})` : `Linux ${say("uname", "-r")}`, architecture: process.arch, virtual: mac ? say("sysctl", "-n", "kern.hv_vmm_present") === "1" : true,
};

let app;
let started = 0;
let ready = null;
const found = [];
const rss = () => Number(say("ps", "-o", "rss=", "-p", String(app.pid))) * 1024;
const OPS = {
  ready: () => void (ready ??= Date.now() - started),
  projects: () => PROJECTS,
  measured: (m) => void found.push({ ...m, app: rss() }),
  shot: () => {},
};
const helper = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    try {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ answer: OPS[req.url.slice(1)](JSON.parse(body)) ?? null }));
    } catch (e) {
      console.log(`  outside: ${req.url}: ${e.message}`);
      res.writeHead(500).end();
    }
  });
});
await new Promise((r) => helper.listen(0, "127.0.0.1", r));
const env = {
  ...process.env, HOME: home, SEMITREE_TEST_SUPABASE_URL: `http://127.0.0.1:${helper.address().port}`, SEMITREE_TEST_KEYCHAIN: home, SEMITREE_SELF_TEST_SCRIPT: join(here, "self-test/driver.js"),
  SEMITREE_SELF_TEST_FOLDER: work, SEMITREE_SELF_TEST_SECONDS: "900",
};
for (const name of ["XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME"]) delete env[name];
let failed = false;
async function launch(phase) {
  const report = join(out, `report-${phase}.json`);
  rmSync(report, { force: true });
  const log = openSync(join(out, `app-${phase}.log`), "w");
  [started, ready] = [Date.now(), null];
  const code = await new Promise((r) => (app = spawn(program, [], { env: { ...env, SEMITREE_SELF_TEST: phase, SEMITREE_SELF_TEST_REPORT: report }, stdio: ["ignore", log, log] })).on("exit", (c) => r(c ?? 1)));
  closeSync(log);
  const r = JSON.parse(readFileSync(report, "utf8"));
  for (const s of r.results) if (!s.ok || phase === "bench") console.log(`  ${s.ok ? "✓" : "✗"} ${s.name}${s.note ? ` (${s.note})` : ""}`);
  if (r.passed !== r.total || r.errors.length || code !== 0) {
    failed = true;
    console.log(`  ✗ ${phase}: ${r.passed} of ${r.total}, exit code ${code} ${r.errors.join("; ")}`);
  }
  return ready;
}
// Cold: nothing of the app is in the file cache. Only a Mac where that may be asked for can do it (GitHub's can).
const purged = mac && process.env.CI ? say("sudo", "-n", "purge") !== null : false;
const cold = await launch("bench-start");
const warm = [];
for (let i = 0; i < 5; i++) warm.push(await launch("bench-start"));
await launch("bench");
helper.close();

const median = (l) => [...l].sort((a, b) => a - b)[l.length >> 1];
const size = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).reduce((n, e) => n + statSync(join(e.parentPath, e.name)).size, 0);
const app_version = JSON.parse(readFileSync(join(here, "src-tauri/tauri.conf.json"), "utf8")).version;
const result = { at: new Date().toISOString(), app: app_version, machine, startup: { first: cold, emptyCache: purged, again: warm }, projects: PROJECTS, measured: found, dataBytes: size(home) };
writeFileSync(join(out, "bench.json"), JSON.stringify(result, null, 1));
const mb = (n) => `${Math.round(n / 1e6)} MB`;
const ms = (n) => (n === undefined || n === null ? "" : n >= 10_000 ? `${(n / 1000).toFixed(1)} s` : `${Math.round(n)} ms`);
const of = (id) => found.find((f) => f.project === id) ?? {};
const row = (label, f) => `| ${label} | ${PROJECTS.map((p) => f(of(p.id)) ?? "").join(" | ")} |`;
const general = of("general");
writeFileSync(
  join(out, "bench.md"),
  `Semitree Chip Lab ${app_version}, ${result.at.slice(0, 10)}. ${machine.model}, ${machine.processor}, ${machine.cores} cores, ${machine.memory}, ${machine.system}, ${machine.architecture}${machine.virtual ? ", a virtual machine" : ""}. Engines: ${general.engines ?? "?"}.

| | |
| --- | --- |
| First start${purged ? ", file cache emptied" : ""} | ${ms(cold)} |
| Start again, median of 5 | ${ms(median(warm))} (${ms(Math.min(...warm))} to ${ms(Math.max(...warm))}) |
| A ${mb(WAVES)} waveform, until it is drawn | ${ms(general.wave)} |
| Files the app wrote for all of this | ${mb(result.dataBytes)} |

| | ${PROJECTS.map((p) => p.id).join(" | ")} |
| --- |${PROJECTS.map(() => " ---: |").join("")}
| Files, lines | ${PROJECTS.map((p) => `${p.files}, ${p.lines.toLocaleString("en")}`).join(" | ")} |
${[
  row("Import the folder", (f) => ms(f.create)),
  row("Open the project", (f) => ms(f.open)),
  row("Search every file", (f) => ms(f.search)),
  row("A key until the next picture, median", (f) => ms(f.typing?.median)),
  row("A key until the next picture, 95 of 100", (f) => ms(f.typing?.p95)),
  row("Save", (f) => ms(f.save)),
  row("Compile and elaborate, first (loads the engine)", (f) => ms(f.compile?.[0].wall)),
  row("Compile and elaborate, again", (f) => ms(f.compile?.[1].wall)),
  row("Simulate, from pressing to the result", (f) => ms(f.simulate?.wall)),
  row("Simulate, the engine alone", (f) => ms(f.simulate?.runMs)),
  row("Processor time of the simulation", (f) => ms(f.simulate?.cpuMs)),
  row("Memory of the compiler at most", (f) => f.compile && mb(f.compile[1].peakMemory)),
  row("Memory of the simulator at most", (f) => f.simulate && mb(f.simulate.peakMemory)),
  row("Memory of the app's own process", (f) => f.app && mb(f.app)),
].join("\n")}
`,
);
console.log(`\n${readFileSync(join(out, "bench.md"), "utf8")}`);
rmSync(join(work, "small/long.vcd"), { force: true });
process.exit(failed ? 1 : 0);
