/** Deeply nested code on the real engine, which with the programs' own 64 KB of stack stopped the compiler. */
import { describe, expect, it } from "vitest";
import { nodeSimulator, tools } from "../sim-studio/fixtures/node-engine";
import type { SimulationRequest } from "../simulation/simulation-types";
import { compileWith } from "./compile-core";
import { enlargeStack } from "./wasm-stack";

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const compile = async (files: { name: string; text: string }[], top: string) => (await compileWith(tools, { files, top, generation: "2005" })).outcome;
const elseIf = (n: number) => `module dec (input [15:0] a, output reg [15:0] y);\n  always @* begin\n${range(n).map((i) => `    ${i ? "else " : ""}if (a == ${i}) y = ${i} + 7;`).join("\n")}\n    else y = 0;\n  end\nendmodule\n`;
const chain = (n: number) => range(n).map((i) => ({ name: `d${i}.v`, text: `module d${i} (input a, output y);\n  ${i < n - 1 ? `d${i + 1} u (.a(~a), .y(y));` : "assign y = a;"}\nendmodule\n` }));

describe("nested code", () => {
  it.each([24, 100, 1000])("an else-if chain of %i branches compiles", async (n) => {
    expect(await compile([{ name: "dec.v", text: elseIf(n) }], "dec")).toBe("success");
  });
  it("modules nested as deep as a project has files compile", async () => {
    expect(await compile(chain(63), "d0")).toBe("success");
  });
  it("blocks nested 200 deep compile", async () => {
    const text = `module n (input a, output reg y);\n  always @* begin y = 0; ${range(200).map(() => "if (a) begin ").join("")} y = 1; ${"end ".repeat(200)} end\nendmodule\n`;
    expect(await compile([{ name: "n.v", text }], "n")).toBe("success");
  });
  it("and gives the right answers when it runs", async () => {
    const tb = "module tb;\n  reg [15:0] a; wire [15:0] y; reg b; wire z; integer i, bad;\n  dec u (.a(a), .y(y)); d0 c (.a(b), .y(z));\n  initial begin\n    bad = 0;\n    for (i = 0; i < 300; i = i + 1) begin a = i; #1; if (y !== i + 7) bad = bad + 1; end\n    a = 300; #1; if (y !== 0) bad = bad + 1;\n    b = 0; #1; if (z !== 1'b1) bad = bad + 1; b = 1; #1; if (z !== 1'b0) bad = bad + 1;\n    if (bad == 0) $display(\"PASS\"); else $display(\"FAIL %0d\", bad);\n    $finish;\n  end\nendmodule\n";
    const r = await nodeSimulator().run({ files: [{ name: "dec.v", text: elseIf(300) }, ...chain(60), { name: "tb.v", text: tb }], top: "tb", generation: "2005" } as SimulationRequest, { runTimeoutMs: 15_000 });
    expect(`${r.outcome} ${r.verdict.verdict} ${r.stdout}`).toMatch(/^completed PASS/);
  });
});

it("a program it doesn't recognise is left alone", () => {
  const memory = new WebAssembly.Memory({ initial: 256 });
  const instance = (sp: number) => ({ exports: { m: memory, C: (n: number) => (sp -= n) } }) as unknown as WebAssembly.Instance;
  expect(enlargeStack("ivl", instance(65536))).toBe(false); // the word isn't there
  new Int32Array(memory.buffer)[10] = 65536;
  new Int32Array(memory.buffer)[20] = 65536;
  expect(enlargeStack("ivl", instance(65536))).toBe(false); // there twice
  expect(new Int32Array(memory.buffer)[10]).toBe(65536);
  expect(enlargeStack("vvp", instance(65536))).toBe(false); // no such function
});
