/**
 * Execution security of the Chip Lab simulator (Phase 6 audit). Runs the real toolchain (as simulate-core.test.ts
 * does) with Verilog that tries to reach outside its sandbox: read host files, climb out of the work folder, run a
 * shell command, leave a file behind for the next run, or exhaust memory and output. Each attempt must fail closed.
 * Skipped, with a note, when the WebAssembly files are not built.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import type { ModuleFactory } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { simulateWith, type SimToolchain, type VvpFactory } from "./simulate-core";

const dir = process.env.IVL_WASM_DIR || resolve(__dirname, `../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
const built = ["ivl", "ivlpp", "vvp"].every((n) => existsSync(resolve(dir, `${n}.wasm`)));
if (!built) console.warn(`[execution-security.test] Icarus Verilog wasm not found in ${dir}; tests skipped.`);

const load = (name: string): ModuleFactory => async (opts) => (await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href)).default(opts);
let vvpBytes: Uint8Array<ArrayBuffer> | null = null;
const vvp: VvpFactory = async (opts, adjust) => {
  const mod = await import(/* @vite-ignore */ pathToFileURL(resolve(dir, "vvp.mjs")).href);
  vvpBytes ??= new Uint8Array(readFileSync(resolve(dir, "vvp.wasm")));
  return mod.default({
    ...opts,
    instantiateWasm(imports: WebAssembly.Imports, receive: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) {
      adjust?.(imports);
      WebAssembly.instantiate(vvpBytes!, imports).then((r) => receive(r.instance, r.module));
      return {};
    },
  });
};
const tools: SimToolchain = { ivlpp: load("ivlpp"), ivl: load("ivl"), vvp };
const sim = (tb: string, limits = {}) => simulateWith(tools, { files: [{ name: "tb.v", text: tb }], top: "tb", generation: "2012" }, { limits });
const tb = (body: string, decls = "") => `module tb;\n${decls}\n  initial begin\n${body}\n    $finish;\n  end\nendmodule\n`;

describe.skipIf(!built)("simulator sandbox (real engine)", () => {
  it("can't open host files, by absolute path or by climbing out of the work folder", async () => {
    const { result } = await sim(
      tb(
        `    fd = $fopen("/etc/passwd", "r"); $display("ABS=%0d", fd);\n    fd = $fopen("../../../../etc/hostname", "r"); $display("UP=%0d", fd);\n    fd = $fopen("${resolve(__dirname, "execution-security.test.ts")}", "r"); $display("REPO=%0d", fd);`,
        "  integer fd;",
      ),
    );
    expect(result.outcome).toBe("completed");
    expect(result.stdout).toMatch(/ABS=0\b/);
    expect(result.stdout).toMatch(/UP=0\b/);
    expect(result.stdout).toMatch(/REPO=0\b/);
  }, 60_000);

  it("$readmemh can't load a host file: memory stays unknown", async () => {
    const { result } = await sim(tb(`    $readmemh("/etc/hostname", m);\n    $display("M0=%h", m[0]);`, "  reg [7:0] m [0:3];"));
    expect(result.stdout).toMatch(/M0=xx/);
  }, 60_000);

  it("$system is not available: no shell command runs", async () => {
    const { result } = await sim(tb(`    $system("echo PWNED > /tmp/pwned");\n    $display("after");`));
    // vvp refuses the program ("$system() is not defined"): nothing in it runs, so "after" is never printed either.
    expect(result.outcome).not.toBe("completed");
    expect(`${result.stdout}\n${result.message ?? ""}`).toMatch(/\$system\(\) is not defined/);
    expect(result.stdout).not.toContain("after");
    expect(result.stdout).not.toContain("PWNED");
    expect(existsSync("/tmp/pwned")).toBe(false);
  }, 60_000);

  it("a file written by one run is gone in the next (each run gets a fresh in-memory file system)", async () => {
    const a = await sim(tb(`    fd = $fopen("left_behind.txt", "w"); $fwrite(fd, "secret"); $fclose(fd);\n    fd = $fopen("left_behind.txt", "r"); $display("SAME_RUN=%0d", fd);`, "  integer fd;"));
    expect(a.result.stdout).toMatch(/SAME_RUN=-?[1-9]/);
    const b = await sim(tb(`    fd = $fopen("left_behind.txt", "r"); $display("NEXT_RUN=%0d", fd);`, "  integer fd;"));
    expect(b.result.stdout).toMatch(/NEXT_RUN=0\b/);
  }, 60_000);

  it("a design that tries to take gigabytes of memory is stopped at the memory limit, never PASS", async () => {
    const { result } = await sim(tb(`    big[0] = 1; big[(1<<27)-1] = 1;\n    $display("PASS: allocated");`, "  reg [63:0] big [0:(1<<27)-1];"));
    expect(result.outcome).toBe("limit");
    expect(result.limit).toBe("memory");
    expect(result.verdict.verdict).not.toBe("PASS");
  }, 120_000);

  it("a print flood is stopped at the output limit, never PASS", async () => {
    const { result } = await sim(tb(`    forever $display("PASS: spam spam spam spam spam spam spam spam");`));
    expect(result.outcome).toBe("limit");
    expect(result.limit).toBe("output");
    expect(result.verdict.verdict).not.toBe("PASS");
  }, 120_000);
});
