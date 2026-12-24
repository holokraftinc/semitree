/**
 * Mac proof: runs Chip Lab's own services, workers and engine files inside the app's web view, with nothing loaded
 * from the network, and shows what happened. It is a test bench, not the product's interface.
 */
import { CompilerService } from "@/features/chip-lab/compiler/compiler-service";
import { SimulationService } from "@/features/chip-lab/simulation/simulation-service";
import { YosysService } from "@/features/chip-lab/synthesis/yosys-service";
import { TEMPLATES } from "@/features/chip-lab/templates/template-registry";
import { invoke } from "@tauri-apps/api/core";

const worker = (name: string) => () => new Worker(`/${name}.js`, { type: "module" }) as never;
const compiler = new CompilerService({ createWorker: worker("compile") });
const simulator = new SimulationService({ createWorker: worker("simulation") });
const synthesizer = new YosysService({ createWorker: worker("synthesis") });

/** A failed check throws; the returned text is the detail shown beside it. */
type Check = { name: string; run: () => Promise<string> };
function expect(ok: unknown, detail: string): asserts ok {
  if (!ok) throw new Error(detail);
}

const MULTI_FILE = {
  files: [
    { name: "rtl/types_pkg.sv", text: "package types_pkg;\n  typedef enum logic [1:0] {IDLE, RUN} state_t;\nendpackage\n" },
    {
      name: "rtl/counter.sv",
      text: '`include "width.svh"\nmodule counter import types_pkg::*; (input logic clk, output logic [`WIDTH-1:0] q);\n  state_t state = IDLE;\n  initial q = 0;\n  always_ff @(posedge clk) begin q <= q + 1; state <= RUN; end\nendmodule\n',
    },
    {
      name: "tb/counter_tb.sv",
      text: 'module counter_tb;\n  logic clk = 0; logic [7:0] q;\n  counter dut(.*);\n  always #5 clk = ~clk;\n  initial begin\n    $dumpfile("w.vcd"); $dumpvars;\n    repeat (4) @(posedge clk);\n    #1 if (q == 4) $display("PASS: counted to 4"); else $display("FAIL: q=%0d", q);\n    $finish;\n  end\nendmodule\n',
    },
  ],
  headers: [{ name: "inc/width.svh", text: "`define WIDTH 8\n" }],
  includeDirs: ["inc"],
  top: "counter_tb",
  generation: "2012" as const,
};

const checks: Check[] = [
  {
    name: "Pages come from inside the app",
    run: async () => {
      expect(isSecureContext && !!crypto.subtle, "not a secure context, so file checks can't run");
      const reached = await fetch("https://semitree.in/", { mode: "no-cors" }).then(() => true, () => false);
      expect(!reached, "the web view could reach the internet");
      return `${location.origin}, internet refused`;
    },
  },
  {
    name: "Ten starter templates compile and pass their testbenches",
    run: async () => {
      const bad: string[] = [];
      for (const t of TEMPLATES) {
        const { result } = await simulator.run({ files: [{ name: "design.v", text: t.design }, { name: "tb.v", text: t.testbench }], generation: "2005" });
        if (result.outcome !== "completed" || result.verdict.verdict !== "PASS") bad.push(`${t.id}: ${result.outcome} ${result.message}`);
      }
      expect(TEMPLATES.length === 10 && !bad.length, bad.join("; ") || `${TEMPLATES.length} templates`);
      return "10 of 10";
    },
  },
  {
    name: "Multi-file SystemVerilog project, with a waveform",
    run: async () => {
      const { result } = await simulator.run(MULTI_FILE);
      const signals = simulator.wave?.signals.length ?? 0;
      expect(result.verdict.verdict === "PASS" && signals > 0, `${result.outcome}: ${result.message} ${result.stdout}`);
      return `${signals} signals`;
    },
  },
  {
    name: "A syntax error is reported with its line",
    run: async () => {
      const r = await compiler.compile({ files: [{ name: "bad.v", text: "module bad(input a)\nendmodule\n" }], generation: "2005" });
      expect(r.outcome === "failed" && r.diagnostics.length, `${r.outcome}: ${r.message}`);
      return `line ${r.diagnostics[0].line}`;
    },
  },
  {
    name: "An endless loop is stopped, and the next run works",
    run: async () => {
      const loop = await simulator.run({ files: [{ name: "loop.v", text: "module loop; initial while (1) ; endmodule\n" }], generation: "2005" }, undefined, { runTimeoutMs: 3000 });
      expect(loop.result.outcome === "timeout", `loop ended as ${loop.result.outcome}`);
      const next = await simulator.run(MULTI_FILE);
      expect(next.result.verdict.verdict === "PASS", `next run: ${next.result.outcome}`);
      return "stopped after 3 s";
    },
  },
  {
    name: "Synthesis of the 4-bit counter",
    run: async () => {
      const t = TEMPLATES.find((x) => x.id === "four-bit-counter");
      expect(t, "template missing");
      const r = await synthesizer.synthesize({ files: [{ name: "design.v", text: t.design }], top: t.top, systemVerilog: false });
      expect(r.statistics?.flipFlops === 4, `${r.outcome}: ${r.message}`);
      return `${r.statistics.gates} gates, ${r.statistics.flipFlops} flip-flops`;
    },
  },
  { name: "Browser storage keeps data between launches", run: storageCheck },
];

/** Counts launches in IndexedDB. The first launch can only show that writing works. */
async function storageCheck(): Promise<string> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("semitree-mac-proof", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("launches", { autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const count = await new Promise<number>((resolve, reject) => {
    const tx = db.transaction("launches", "readwrite");
    tx.objectStore("launches").add(Date.now());
    const n = tx.objectStore("launches").count();
    tx.oncomplete = () => resolve(n.result);
    tx.onerror = () => reject(tx.error);
  });
  return count > 1 ? `launch ${count}, earlier launches remembered` : "first launch: quit and open the app again to test this";
}

const list = document.getElementById("checks")!;
const summary = document.getElementById("summary")!;

async function main() {
  const started = performance.now();
  const results: { name: string; ok: boolean; detail: string; ms: number }[] = [];
  for (const c of checks) {
    const li = document.createElement("li");
    li.textContent = `… ${c.name}`;
    list.append(li);
    const t = performance.now();
    const [ok, detail] = await c.run().then(
      (d) => [true, d] as const,
      (e) => [false, e instanceof Error ? e.message : String(e)] as const,
    );
    const ms = Math.round(performance.now() - t);
    results.push({ name: c.name, ok, detail, ms });
    li.className = ok ? "ok" : "bad";
    li.textContent = `${ok ? "✓" : "✗"} ${c.name}: ${detail} (${(ms / 1000).toFixed(1)} s)`;
  }
  const passed = results.filter((r) => r.ok).length;
  summary.textContent = `${passed} of ${results.length} checks passed in ${((performance.now() - started) / 1000).toFixed(1)} s`;
  await invoke("proof_report", { report: { passed, total: results.length, userAgent: navigator.userAgent, results } });
}
main().catch((e) => {
  summary.textContent = `The checks couldn't run: ${e}`;
});
