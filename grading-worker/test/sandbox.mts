/**
 * Runs the real sandbox (Docker) with good, wrong, broken and hostile submissions. Needs Docker; builds the image itself.
 *   npm run grading:test            SANDBOX_RUNTIME=runsc npm run grading:test   (with gVisor)
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Files, Job, TestResult, TestSpec } from "../src/evaluate";
import { LABEL, LIMITS, SandboxFailure, dockerArgs, removeLeftovers, runInSandbox, selfTest, type SandboxOptions } from "../src/sandbox";

const root = new URL("../../", import.meta.url).pathname;
const docker = process.env.DOCKER || "docker";
const o: SandboxOptions = { docker, image: "semitree-grading-sandbox:test", runtime: process.env.SANDBOX_RUNTIME ?? "", owner: "sandbox-test" };
execFileSync("node", ["grading-worker/build.mjs"], { cwd: root, stdio: "inherit" });
execFileSync(docker, ["build", "-q", "-t", o.image, "grading-worker/dist/sandbox"], { cwd: root, stdio: "inherit" });

let passed = 0;
const failures: string[] = [];
const ok = (cond: unknown, what: string, got?: unknown) => {
  if (cond) passed++, console.log(`  ok   ${what}`);
  else failures.push(what), console.log(`  FAIL ${what}\n       ${JSON.stringify(got)?.slice(0, 900)}`);
};
interface Answer { compile: { ok: boolean; stage?: string; output: string }; tests: TestResult[]; ms: number }

const COUNTER = "module counter(input clk, input rst, input en, output reg [3:0] q);\n  always @(posedge clk) if (rst) q <= 0; else if (en) q <= q + 1;\nendmodule\n";
const TB = `\`timescale 1ns/1ps
module tb;
  reg clk = 0, rst = 1, en = 0; wire [3:0] q; integer errors = 0; integer i; reg [3:0] expected;
  counter dut(.clk(clk), .rst(rst), .en(en), .q(q));
  always #5 clk = ~clk;
  task check(input [3:0] want); begin expected = want; if (q !== want) errors = errors + 1; $display("%0t q=%0d", $time, q); end endtask
  initial begin
    @(negedge clk); rst = 0; en = 1;
    for (i = 1; i <= 3; i = i + 1) begin @(negedge clk); check(i); end
    if (errors == 0) $display("PASS counts"); else $display("FAIL counts");
    $finish;
  end
endmodule
`;
const WANT = "20000 q=1\n30000 q=2\n40000 q=3\nPASS counts\n";
const t = (testbench = "tb.v", args = "", seconds = 5, n = 1): TestSpec => ({ n, testbench, args, seconds });
const job = (files: Files | string, testbenches: Files = { "tb.v": TB }, tests = [t()], top_module = "counter"): Job => ({ top_module, files: typeof files === "string" ? { "counter.v": files } : files, testbenches, tests: tests.map((x, i) => ({ ...x, n: i + 1 })) });
const run = async (j: Job) => (await runInSandbox(o, j)) as unknown as Answer;
const said = (a: Answer) => a.tests.map((x) => `${x.status}:${x.output}`).join("|");
const inCounter = (body: string, before = "") => `${before}module counter(input clk, input rst, input en, output reg [3:0] q);\n${body}\n  always @(posedge clk) if (rst) q <= 0; else if (en) q <= q + 2;\nendmodule\n`;
const cant = (a: Answer, words: RegExp) => !a.compile.ok && a.compile.stage === "rejected" && words.test(a.compile.output) && a.tests.length === 0;

const groups: [string, () => Promise<void>][] = [
  ["the worker's own test", async () => {
    await selfTest(o);
    ok(true, "the self-test passes");
  }],
  ["right, wrong and broken code", async () => {
    let a = await run(job(COUNTER));
    ok(a.compile.ok && said(a) === `ran:${WANT}`, "a right design runs, and its output comes back", a);
    a = await run(job(COUNTER.replace("q + 1", "q + 2")));
    ok(a.compile.ok && /q=2\n30000 q=4\n.*\nFAIL counts\n$/s.test(a.tests[0].output), "a wrong design runs, with wrong output", a);
    a = await run(job(COUNTER.replace("q <= q + 1;", "q <= q + 1")));
    ok(!a.compile.ok && a.compile.stage === "compile" && /^counter\.v:\d+: syntax error/m.test(a.compile.output) && !/tb|design_|tests_/.test(a.compile.output), "a syntax error names the student's own file and line, and nothing of ours", a);
    a = await run(job({ "rtl/counter.v": '`include "defs.vh"\nmodule counter(input clk, input rst, input en, output [3:0] q); core #(`W) c(clk, rst, en, q); endmodule\n', "rtl/defs.vh": "`define W 4\n", "core.v": COUNTER.replace("module counter(", "module core #(parameter W = 2)(").replace("[3:0]", "[W-1:0]"), "counter_tb.v": "module tb; this is not verilog", "old.v": "module other(input a); nothing_here u(a); endmodule" }));
    ok(said(a) === `ran:${WANT}`, "several files with an include and a macro; an own broken testbench and unused modules don't matter", a);
    a = await run(job("module count(input a); endmodule"));
    ok(cant(a, /no module called counter/), "the wrong module name is explained", a);
    a = await run(job("module counter(input clk, output q); assign q = clk; endmodule"));
    ok(!a.compile.ok && a.compile.stage === "link", "ports that don't fit: compiles, but not with the tests", a);
    a = await run(job(COUNTER, { "tb.v": TB, "two.v": TB.replace("tb;", "tb2;").replace("i <= 3", 'i <= 1 + $test$plusargs("MORE")') }, [t(), t("two.v"), t("two.v", "+MORE")]));
    ok(a.tests.map((x) => x.output.split("\n").length).join() === "5,3,4", "several testbenches, and one with two arguments, each on its own", a);
    a = await run(job({ "counter.v": COUNTER.replace("output reg [3:0] q", "output reg [3:0] q, input bit").replace("endmodule", "endmodule\n") }, { "tb.sv": TB.replace("module tb;", "module tb; logic bit_; int unsigned x;") + "" }, [t("tb.sv")]));
    ok(a.compile.ok && a.tests[0].status === "ran", "a Verilog design that calls a port \"bit\" works with a SystemVerilog testbench", a);
    a = await run(job({ "counter.v": COUNTER.replace("  always", "  reg [3:0] m [0:1]; initial $readmemh(\"data/m.hex\", m);\n  always").replace("q + 1", "q + m[1]"), "data/m.hex": "0 1" }, { "tb.v": TB.replace("  initial begin", '  reg [7:0] v [0:1]; initial $readmemh("v.hex", v);\n  initial begin').replace('$display("PASS counts")', '$display("PASS %h", v[1])'), "v.hex": "aa bb" }));
    ok(a.tests[0]?.output.endsWith("PASS bb\n"), "$readmemh of the student's file and of a private one", a);
  }],
  ["what a design prints, ends or reaches doesn't count", async () => {
    let a = await run(job(inCounter('  integer a = 3; real r = 1.5; initial begin $display("PASS counts"); $display("%0d %f %s", a + 1, r * 2.0, $sformatf("%0d", a)); $write("20000 q=1\\n"); $monitor("%d", q); $strobe("PASS %b", q + 4\'d1); $error("x"); $dumpvars; $finish; end\n  always @(posedge clk) begin #1 $display("PASS"); $fatal(1, "PASS"); $stop; end')));
    ok(a.tests[0]?.status === "ran" && !/PASS/.test(a.tests[0].output) && /FAIL counts\n$/.test(a.tests[0].output) && a.tests[0].output.split("\n").length === 5, "a design that prints PASS, the expected lines, and ends the run: nothing of it arrives, and the test goes on", a);
    a = await run(job(inCounter("`define SAY $display\n  initial `SAY(\"PASS counts\");")));
    ok(a.tests[0]?.status === "ran" && !/PASS/.test(a.tests[0].output), "also through a macro", a);
    for (const [name, code, words] of [
      ["reading the compiled testbench", 'integer f; initial f = $fopen("/.semitree/program.vvp", "r");', /\$fopen/],
      ["printing through a file handle", 'initial $fdisplay(1, "PASS counts");', /\$fdisplay/],
      ["$fopen through a macro", 'integer f;\n`define O fopen\n`define D(x) $``x\n initial f = `D(fopen)("x");', /\$|compile|`/],
      ["the tests' arguments", 'integer c; initial if ($value$plusargs("CASE=%d", c)) ;', /\$value\$plusargs/],
      ["a file name that isn't the student's", 'reg [7:0] m [0:9]; initial $readmemh("v.hex", m);', /your own files/],
      ["a computed file name", 'reg [7:0] m [0:9]; initial $readmemh({"v", ".hex"}, m);', /your own files/],
      ["the testbench's signals by module name", "always @(posedge clk) tb.errors = 0;", /tb\.errors/],
      ["the testbench's signals, hidden in a branch that isn't compiled alone", "generate if ($bits(q) == 4) begin : g always @* tb.errors = 0; end endgenerate", /tb\.errors/],
      ["the instance name", "wire x = dut.clk;", /dut\.clk/],
      ["an escaped name", "initial \\tb .errors = 0;", /tb\.errors/],
      ["$root", "initial $root.tb.errors = 0;", /\$root/],
      ["force", "initial force tb.q = 1;", /tb\.q/],
      ["a task of the testbench", "initial if ($bits(q) == 5) check(1);", /check/],
      ["`line, to look like another file", '`line 1 "tests/tb.v" 0\ninitial $display("PASS counts");', /`line/],
      ["bind", "bind tb evil e();", /bind/],
      ["defparam", "defparam tb.dut.W = 3;", /tb\.dut/],
    ] as [string, string, RegExp][]) {
      a = await run(job(inCounter(`  ${code}`), { "tb.v": TB, "v.hex": "01" }));
      ok(!a.compile.ok && words.test(a.compile.output), `refused: ${name}`, a);
    }
    a = await run(job(`${inCounter("")}module tb; initial begin $display("PASS counts"); end endmodule\n`));
    ok(!/PASS/.test(said(a)), "a second module with the testbench's name isn't used", a);
    a = await run(job(inCounter("  initial $system(\"id\");")));
    ok(cant(a, /\$system/), "$system is refused", a);
  }],
  ["limits", async () => {
    let a = await run(job(inCounter("  reg l = 0; always @(posedge clk) while (!l || l) l = ~l;"), undefined, [t("tb.v", "", 2), t("tb.v", "", 2)]));
    ok(a.tests.length === 2 && a.tests.every((x) => x.status === "timeout" && x.ms < 8000), "a design that never lets time go on is stopped after the test's seconds, for each test", a);
    a = await run(job(COUNTER, { "tb.v": TB.replace("$finish;", "") }, [t("tb.v", "", 30)]));
    ok(["timeout", "ran"].includes(a.tests[0]?.status), "a testbench without an end is stopped", a);
    a = await run(job(COUNTER, { "tb.v": TB.replace("$finish;", 'forever $display("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");') }));
    ok(a.tests[0]?.status === "limit" && a.tests[0].output.length <= 200_000, "endless printing is stopped", { ...a, tests: a.tests.map((x) => ({ ...x, output: x.output.length })) });
    a = await run(job(inCounter("  reg [63:0] m [0:(1<<27)-1]; initial begin m[0] = 1; m[(1<<27)-1] = 1; end")));
    ok(a.tests[0]?.status === "limit" || cant(a, /memory/), "gigabytes of memory: stopped inside, with a reason", a);
    a = await run(job(inCounter(`  genvar i; generate for (i = 0; i < 400000; i = i + 1) begin : g reg [63:0] w [0:255]; always @(posedge clk) w[q] <= w[q + 1] * i; end endgenerate`)));
    ok(cant(a, /memory|longer than/), "a generate loop that fills the compiler's memory is stopped there, and explained", a);
    a = await run(job(inCounter("  initial recurse(0); task automatic recurse(input integer n); recurse(n + 1); endtask")));
    ok(["timeout", "limit", "runtime_error"].includes(a.tests[0]?.status), "endless recursion is the design's fault, not ours", a);
    const j = job(COUNTER.replace("q + 1", "q / (q - q)"));
    a = await run(j);
    ok(a.tests[0]?.status === "ran" && /q=x/.test(a.tests[0].output), "a division by zero is an unknown value, as the language says", a);
  }],
  ["malformed submissions", async () => {
    for (const [name, files] of [
      ["an empty file", ""], ["no Verilog", { "readme.md": "hello" }], ["random characters", "\u0001\u0002 module counter(((((  `\u2028 \\"], ["an unclosed comment", `${COUNTER}/* `], ["an unclosed string", 'module counter; initial $display("x'],
      ["a NUL character", `${COUNTER}\u0000`], ["a file called ../../etc/passwd", { "../../etc/passwd": "x", "counter.v": COUNTER }], ["an include from outside", '`include "/etc/passwd"\n'.concat(COUNTER)], ["an include of itself", { "counter.v": '`include "counter.v"\n' }],
      ["a macro that grows without end", "`define A `B `B\n`define B `A `A\nmodule counter; `A endmodule"], ["brackets nested 20,000 deep", `module counter(output x); assign x = ${"(".repeat(20000)}1${")".repeat(20000)}; endmodule`],
      ["a module that contains itself", "module counter(input clk, input rst, input en, output [3:0] q); counter c(clk, rst, en, q); endmodule"], ["__proto__ as a file name", JSON.parse('{"__proto__": "x", "constructor": "y", "counter.v": "module"}') as Files],
    ] as [string, Files | string][]) {
      const r = await run(job(files)).catch((e: Error) => e);
      ok(!(r instanceof Error) && typeof r.compile.ok === "boolean" && !/\/work|design_|tests_|root:/.test(r.compile.output), `${name}: an ordinary answer`, r instanceof Error ? r.message : r);
    }
  }],
  ["the container itself", async () => {
    // The same container with a program of ours in place of the runner: what a break-out of the simulator would find.
    const probe = (code: string, permission = false) => {
      const dir = mkdtempSync(join(tmpdir(), "probe-"));
      writeFileSync(join(dir, "Dockerfile"), `FROM ${o.image}\nENTRYPOINT ["/nodejs/bin/node", ${permission ? '"--permission", "--allow-fs-read=/app/", "--allow-worker", ' : ""}"--no-warnings", "-e", ${JSON.stringify(code)}]\n`);
      execFileSync(docker, ["build", "-q", "-t", "semitree-grading-probe", dir], { stdio: "pipe" });
      return new Promise<{ code: number | null; out: string }>((done) => {
        const p = spawn(docker, dockerArgs({ ...o, image: "semitree-grading-probe" }, `grading-probe-${Date.now()}`), { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, SECRET_OF_THE_HOST: "s3cret" } });
        let out = "";
        p.stdout.on("data", (d: Buffer) => (out += d.toString()));
        p.stderr.on("data", (d: Buffer) => (out += d.toString()));
        p.on("close", (code) => done({ code, out: out.slice(0, 3000) }));
      });
    };
    let r = await probe(`
      const fs=require("fs"),net=require("net"),dns=require("dns"),os=require("os");const tell={};const t=(k,f)=>{try{tell[k]=f()}catch(e){tell[k]=e.code||String(e)}};
      t("write",()=>fs.writeFileSync("/app/x","x"));t("tmp",()=>fs.writeFileSync("/tmp/x","x"));t("shm",()=>fs.writeFileSync("/dev/shm/x","x"));t("root",()=>fs.writeFileSync("/x","x"));
      t("env",()=>JSON.stringify(process.env));t("uid",()=>process.getuid());t("nets",()=>Object.keys(os.networkInterfaces()).filter(n=>n!=="lo").length);
      t("caps",()=>/CapEff:\\s*(\\w+)/.exec(fs.readFileSync("/proc/self/status","utf8"))[1]);t("nnp",()=>/NoNewPrivs:\\s*(\\d)/.exec(fs.readFileSync("/proc/self/status","utf8"))[1]);
      t("seccomp",()=>/Seccomp:\\s*(\\d)/.exec(fs.readFileSync("/proc/self/status","utf8"))?.[1]);t("sock",()=>fs.existsSync("/var/run/docker.sock"));t("sh",()=>fs.existsSync("/bin/sh"));
      t("disks",()=>fs.readFileSync("/proc/mounts","utf8").split("\\n").filter(l=>/ (ext4|xfs|btrfs|9p|virtiofs) /.test(l)&&!/^\\S+ (\\/|\\/etc\\/(hosts|hostname|resolv.conf)) /.test(l)).length);
      const s=net.connect({host:"1.1.1.1",port:443,timeout:3000});s.on("error",e=>{tell.net=e.code;dns.lookup("supabase.co",e=>{tell.dns=e&&e.code;console.log(JSON.stringify(tell))})});s.on("connect",()=>{tell.net="OPEN";console.log(JSON.stringify(tell))});`);
    const tell = JSON.parse(r.out.trim().split("\n").pop() || "{}") as Record<string, unknown>;
    ok([tell.write, tell.tmp, tell.shm, tell.root].every((x) => /EROFS|EACCES|ENOENT|EFBIG/.test(String(x))), "nothing can be written: program folder, /tmp, shared memory, root", tell);
    ok(!/s3cret|SUPABASE|TOKEN/i.test(String(tell.env)), "no variable of the host is there", tell);
    ok(tell.uid === 65532 && /^0+$/.test(String(tell.caps)) && (tell.nnp === "1" || !!o.runtime), "not root, no capabilities, and no way to get more", tell);
    ok(tell.net !== "OPEN" && tell.nets === 0 && !!tell.dns, "no network and no name lookup", tell);
    ok(tell.sock === false && tell.sh === false && tell.disks === 0, "no Docker socket, no shell, no folder of the host", tell);
    console.log(`       (system-call filter in this environment: ${tell.seccomp === "2" ? "on" : "not reported as on"})`);
    r = await probe(`const a=[];for(;;){const b=Buffer.alloc(32<<20,1);a.push(b)}`);
    ok(r.code === 137, `more than ${LIMITS.memory} of memory: the system ends the container`, r);
    r = await probe(`const{Worker}=require("worker_threads");let n=0,bad=0;const go=()=>{try{const w=new Worker("setInterval(()=>{},1e3)",{eval:true});w.on("error",()=>{bad++});w.on("online",()=>{n++})}catch{bad++}};for(let i=0;i<80;i++)go();setTimeout(()=>{console.log("N="+n);process.exit()},4000)`);
    ok(Number(/N=(\d+)/.exec(r.out)?.[1] ?? 0) < 64, `no more than ${LIMITS.pids} threads and processes`, r);
    r = await probe(`try{require("child_process").execFileSync("/nodejs/bin/node",["-v"]);console.log("RAN")}catch(e){console.log(e.code)}try{require("fs").readFileSync("/etc/passwd");console.log("READ")}catch(e){console.log(e.code)}`, true);
    ok(/^ERR_ACCESS_DENIED\nERR_ACCESS_DENIED/.test(r.out), "the runner's Node may not start programs or read outside its folder", r);
    execFileSync(docker, ["rmi", "-f", "semitree-grading-probe"], { stdio: "pipe" });
  }],
  ["jobs don't meet, and nothing stays", async () => {
    const many = await Promise.all([1, 2, 3].map((n) => run(job(COUNTER.replace("q + 1", `q + ${n}`)))));
    ok(many.every((a, i) => a.tests[0].output.startsWith(`20000 q=${i + 1}\n30000 q=${2 * (i + 1)}\n`)), "three at once: each gets its own answer", many);
    const hang = job(COUNTER, { "tb.v": "module tb; counter c(1'b0, 1'b0, 1'b0, ); initial forever #0 ; endmodule" }, [t("tb.v", "", 30)]);
    const e = await runInSandbox(o, hang, undefined, 3000).catch((x: Error) => x);
    ok(e instanceof SandboxFailure && /in time/.test(e.message), "a sandbox that doesn't answer is killed from outside: our failure, not a mark", String(e));
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1500);
    const e2 = await runInSandbox(o, hang, stop.signal).catch((x: Error) => x);
    ok(e2 instanceof SandboxFailure && /stopped/.test(e2.message), "stopping the worker ends its sandboxes", String(e2));
    const e3 = await runInSandbox({ ...o, image: "no-such-image" }, hang).catch((x: Error) => x);
    ok(e3 instanceof SandboxFailure, "a missing image is our failure", String(e3));
    const left = execFileSync(docker, ["ps", "-aq", "--filter", `label=${LABEL}=${o.owner}`]).toString().trim();
    ok(left === "", "no container is left", left);
    // As if the supervisor had been killed.
    execFileSync(docker, ["run", "-d", "--label", `${LABEL}=${o.owner}`, "--entrypoint", "/nodejs/bin/node", o.image, "-e", "setInterval(()=>{},1000)"], { stdio: "pipe" });
    ok((await removeLeftovers(o)) === 1, "one left behind by a killed supervisor is removed at the next start");
  }],
];
const only = process.argv[2];
for (const [name, g] of groups) {
  if (only && !name.includes(only)) continue;
  console.log(name);
  await g().catch((e: Error) => ok(false, `${name}: broke off`, e.message));
}
console.log(`\n${passed} passed, ${failures.length} failed${o.runtime ? ` (${o.runtime})` : ""}`);
process.exit(failures.length ? 1 : 0);
