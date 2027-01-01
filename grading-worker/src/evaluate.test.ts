/** The checks on a student's code and the two steps of an evaluation, with the real compiler and simulator but without the sandbox (test/sandbox.mts has that). */
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { COMPILER_VERSION } from "../../src/features/chip-lab/compiler/compiler-types";
import { prepareDesign, runTest, testbenchFiles, type Files, type Job } from "./evaluate";
import { LIMITS, dockerArgs } from "./sandbox";
import { Refused, lex, privateNames, scanDesign, silence } from "./scan";
import { loadTools } from "./tools";

const none = { scopes: new Set<string>(), plain: new Set<string>() };
const scan = (body: string, hidden = none, own: Files = { "a.v": "" }) => scanDesign(`\`line 1 "d/a.v" 0\nmodule top(input a, output y);\n${body}\nendmodule\n`, "d", "top", own, hidden).text;

describe("reading a student's code", () => {
  it("blanks comments, keeps strings and lines", () => {
    expect(lex('a // $fopen\n/* x\n */ b "// no"').text).toBe('a          \n    \n    b "// no"');
    expect(() => lex('"open\n"')).toThrow(Refused);
    expect(() => lex('"""x"""')).toThrow(Refused);
  });
  it("isn't misled by what only looks forbidden", () => {
    expect(scan('// $fopen tb.x\n assign y = a; initial $display("$fopen tb.x `line");', { scopes: new Set(["tb"]), plain: new Set() })).toContain("$fopen tb.x `line");
    // Ports connected by name, parts of numbers, and the student's own scopes.
    scan("sub tb_1 (.tb(a), .y(y)); assign y = g[0].x; wire z = 1.5 > 1;", { scopes: new Set(["tb"]), plain: new Set() });
  });
  it("finds the start of a name behind indexes, spaces and escapes", () => {
    const hidden = { scopes: new Set(["tb"]), plain: new Set(["check"]) };
    for (const s of ["assign y = tb.a;", "assign y = tb . a;", "assign y = tb[3][1].a;", "assign y = \\tb .a;", "assign y = tb::a;", "initial check(1);", "assign y = genblk1.x;"]) expect(() => scan(s, hidden), s).toThrow(Refused);
    // One of their own with the same name is theirs.
    scan("task check; input b; begin end endtask initial check(1);", hidden);
  });
  it("leaves out modules the top module doesn't use, and keeps the line numbers", () => {
    const src = '`line 1 "d/a.v" 0\nmodule top(input a); u x(a); endmodule\nmodule junk; initial $fopen("x");\nendmodule : junk\nmodule u(input a); endmodule\n';
    const { text } = scanDesign(src, "d", "top", { "a.v": "" }, none);
    expect(text).not.toMatch(/junk|fopen/);
    expect(text.split("\n")[4]).toBe("module u(input a); endmodule");
  });
  it("points $readmemh at the student's own copy of the file", () => {
    const r = scanDesign('module top; reg m [0:1]; initial $readmemb("./m.txt", m); endmodule', "d", "top", { "m.txt": "0 1" }, none);
    expect(r).toMatchObject({ reads: ["m.txt"] });
    expect(r.text).toContain('$readmemb("d/m.txt"');
    expect(() => scan('initial $readmemh("vectors.hex", m);')).toThrow(/your own files/);
  });
  it("knows every scope a testbench has", () => {
    const n = privateNames({ "t.v": "module tb; dut u1(a); task automatic [3:0] go(input b); endtask function f; input x; endfunction initial begin : main end endmodule" });
    for (const s of ["tb", "u1", "go", "f", "main"]) expect(n.scopes.has(s), s).toBe(true);
  });
  it("silences the student's calls only, and drops what they took from the stacks", () => {
    const program = (f: number) => `    %vpi_call/w ${f} 6 "$display", "a%0d", S<0,vec4,u32> {1 0 2};\n`;
    const files = ':file_names 4;\n    "N/A";\n    "<interactive>";\n    "d/a.v";\n    "tests/tb.v";\n';
    expect(silence(program(2) + program(3) + files, "d")).toBe(`    %pop/vec4 1;\n    %pop/str 2;\n${program(3)}${files}`);
    expect(() => silence("no table", "d")).toThrow();
  });
});

describe("the private side", () => {
  it("compiles a testbench with the private files it needs, and no other testbench", () => {
    const files = { "a_tb.v": "module a_tb; model m(); endmodule", "b_tb.v": "module b_tb; endmodule", "model.v": "module model; leaf l(); endmodule", "leaf.v": "module leaf; endmodule" };
    expect(testbenchFiles(files, "a_tb.v")).toEqual({ files: ["leaf.v", "model.v", "a_tb.v"], top: "a_tb" });
  });
  it("starts the sandbox with every restriction", () => {
    const a = dockerArgs({ docker: "docker", image: "img", runtime: "runsc", owner: "h" }, "n").join(" ");
    for (const x of ["--network none", "--read-only", "--cap-drop ALL", "no-new-privileges", "--user 65532", `--memory ${LIMITS.memory}`, `--memory-swap ${LIMITS.memory}`, "--pids-limit", "--cpus", "--rm", "--runtime runsc"]) expect(a).toContain(x);
    expect(a).not.toMatch(/--volume|-v |--mount|--env|-e |--privileged|docker\.sock/);
  });
});

describe("with the real engine", () => {
  const tools = () => loadTools(resolve(__dirname, `../../public/chip-lab/iverilog/${COMPILER_VERSION}`));
  const job = (code: string, tb: string): Job => ({ top_module: "inv", files: { "inv.v": code }, testbenches: { "t.v": tb }, tests: [{ n: 1, testbench: "t.v", args: "", seconds: 5 }] });
  const TB = 'module t; reg a = 0; wire y; inv u(a, y); initial begin #1 $display("y=%b", y); $finish; end endmodule\n';
  const run = async (j: Job) => {
    const p = await prepareDesign(tools(), j, "abc");
    return p.ok ? { ...p, test: await runTest(tools(), j, p.design, j.tests[0], "abc") } : p;
  };
  it("runs a design, without its own printing and ending", async () => {
    expect(await run(job('module inv(input a, output y); assign y = ~a; initial begin $display("y=1"); $finish; end endmodule', TB))).toMatchObject({ ok: true, test: { status: "ran", output: "y=1\n" } });
    expect(await run(job('module inv(input a, output y); assign y = a; initial $display("y=1"); endmodule', TB))).toMatchObject({ ok: true, test: { status: "ran", output: "y=0\n" } });
  }, 60_000);
  it("tells the student's errors from the tests' errors", async () => {
    expect(await run(job("module inv(input a, output y) assign y = ~a; endmodule", TB))).toMatchObject({ ok: false, stage: "compile", output: expect.stringMatching(/^inv\.v:1: syntax error/) });
    const broken = await run(job("module inv(input a, output y); assign y = ~a; endmodule", TB.replace("wire y;", "wire y")));
    expect(broken).toMatchObject({ ok: true, output: "", test: { status: "link_error", output: "" } });
  }, 60_000);
});
