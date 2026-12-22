/**
 * Multi-file projects: top module choice, duplicate modules, include repair after a move, delete warnings, and
 * importing files and ZIP archives (preview, unsafe paths, clashes, limits). Compiles use the real browser engine.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { compileWith, type ModuleFactory } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { designZip } from "../projects/DesignStorage";
import { makeZip } from "../projects/zip";
import { automaticTop, buildProjectRequest, classifyCompile, deleteWarnings, designTop, duplicateDeclarations, includeDirsAfterMove, projectChecks, resolveInclude, rootModules, type ProjectView } from "./project-build";
import { configAfterDelete, DEFAULT_CONFIG, freePath, languageOf, movedConfig, parseConfig, PROJECT_FILE, projectTypeOf, renamePath, roleOf, serializeConfig, type ProjectConfig } from "./project-files";
import { applyImport, cleanPath, IMPORT_LIMITS, isWrapperFolder, planImport, readFiles, readText, readZip } from "./project-import";

const dir = resolve(__dirname, `../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
const built = ["ivl", "ivlpp"].every((n) => existsSync(resolve(dir, `${n}.wasm`)));
const load = (name: string): ModuleFactory => async (opts) => (await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href)).default(opts);
const view = (files: Record<string, string>, config: Partial<ProjectConfig> = {}, extra: Partial<ProjectView> = {}): ProjectView => ({ files, config: { ...DEFAULT_CONFIG, ...config }, ...extra });
const compile = async (p: ProjectView) => {
  const b = buildProjectRequest(p, "compile");
  const r = await compileWith({ ivlpp: load("ivlpp"), ivl: load("ivl") }, b.request);
  return { b, r, cls: classifyCompile(r) };
};
const enc = (s: string) => new TextEncoder().encode(s);

const SOC = {
  "include/defs.vh": "`define W 4\n",
  "rtl/alu.v": '`include "defs.vh"\nmodule alu (input [`W-1:0] a, b, output [`W-1:0] y);\n  assign y = a + b;\nendmodule\n',
  "rtl/core/regs.v": "module regs (input clk, input [3:0] d, output reg [3:0] q);\n  always @(posedge clk) q <= d;\nendmodule\n\nmodule spare (input a, output b);\n  assign b = a;\nendmodule\n",
  "rtl/top.v": "// alu u_old (a, b);\nmodule soc_top #(parameter N = 1) (input clk, input [3:0] a, b, output [3:0] q);\n  wire [3:0] y;\n  wire s;\n  alu u_alu (.a(a), .b(b), .y(y));\n  regs u_regs [0:0] (.clk(clk), .d(y), .q(q));\n  spare u_s (.a(clk), .b(s));\nendmodule\n",
  "tb/top_tb.v": "module top_tb;\n  reg clk = 0; reg [3:0] a = 1, b = 2; wire [3:0] q;\n  soc_top #(.N(1)) dut (.clk(clk), .a(a), .b(b), .q(q));\n  initial #10 $finish;\nendmodule\n",
};

describe("top module", () => {
  it("automatic: the module nothing else instantiates, whatever the files are called", () => {
    const p = view(SOC, { includeDirs: ["include"] });
    expect(rootModules(p).map((m) => m.name)).toEqual(["soc_top"]);
    expect(designTop(p)).toBe("soc_top");
    // The row's top is only a hint: once another module instantiates it, it isn't the top any more.
    expect(automaticTop(view(SOC, {}, { rowTop: "alu" }))).toBe("soc_top");
    expect(automaticTop(view({ "a.v": "module a; endmodule", "b.v": "module b; endmodule" }, {}, { rowTop: "b" }))).toBe("b");
  });

  it("a chosen top is never swapped for another module", () => {
    const p = view(SOC, { top: "old_top", includeDirs: ["include"] });
    expect(designTop(p)).toBe("old_top");
    expect(buildProjectRequest(p, "compile").request.top).toBe("old_top");
    expect(projectChecks(p, []).map((c) => c.id)).toContain("top-missing");
  });

  it.runIf(built)("compiles the example tree, and fails for a top that doesn't exist (real engine)", async () => {
    const ok = await compile(view(SOC, { includeDirs: ["include"] }));
    expect(ok.cls).toBe("success");
    expect(ok.b.request.top).toBe("soc_top");
    const bad = await compile(view(SOC, { includeDirs: ["include"], top: "old_top" }));
    expect(bad.cls).toBe("elaboration-error");
    expect(bad.r.stderr).toMatch(/root module "old_top"/);
    // A lower-level module can be chosen as the top.
    expect((await compile(view(SOC, { includeDirs: ["include"], top: "alu" }))).cls).toBe("success");
  });
});

describe("source selection and checks", () => {
  const two = { "rtl/a.v": "module m; endmodule\n", "rtl/old/a.v": "module m; endmodule\n" };
  it.runIf(built)("two files declaring one module: reported before and by the compile; leaving one out fixes it", async () => {
    const p = view(two);
    const c = await compile(p);
    expect(c.cls).not.toBe("success");
    expect(duplicateDeclarations(two, c.b.compiled)[0].places.map((x) => x.file)).toEqual(["rtl/a.v", "rtl/old/a.v"]);
    expect(projectChecks(p, c.b.compiled).map((x) => x.id)).toContain("duplicate-module");
    const fixed = await compile(view(two, { exclude: ["rtl/old/a.v"] }));
    expect(fixed.b.compiled).toEqual(["rtl/a.v"]);
    expect(fixed.cls).toBe("success");
  });

  it("warns about include files that share a name, naming the one that is used", () => {
    const files = { "rtl/x.v": '`include "d.vh"\nmodule x; endmodule', "a/d.vh": "", "b/d.vh": "" };
    const c = projectChecks(view(files, { includeDirs: ["b", "a"] }), ["rtl/x.v"]).find((x) => x.id === "ambiguous-include");
    expect(c?.text).toContain("rtl/x.v gets b/d.vh");
  });

  it("project type: the chosen one, else from the files", () => {
    expect(projectTypeOf(DEFAULT_CONFIG, ["a.v", "b.sv"])).toBe("mixed");
    expect(projectTypeOf(DEFAULT_CONFIG, ["b.sv"])).toBe("systemverilog");
    expect(projectTypeOf(DEFAULT_CONFIG, [], "systemverilog")).toBe("systemverilog");
    expect(projectTypeOf({ ...DEFAULT_CONFIG, projectType: "mixed" }, ["a.v"])).toBe("mixed");
    expect(parseConfig('{"projectType":"evil"}').projectType).toBe("");
    expect(languageOf("run.tcl")).toBe("tcl");
    expect(roleOf("run.tcl")).toBe("other");
  });
});

describe("move, duplicate, delete", () => {
  it("moving a header keeps its includes working by adding its new folder", () => {
    const files = { "rtl/x.v": '`include "d.vh"\nmodule x; endmodule', "rtl/d.vh": "`define A 1\n" };
    const r = renamePath(files, [], "rtl/d.vh", "include/d.vh", "file");
    if (typeof r === "string") throw new Error(r);
    expect(resolveInclude(r.files, "rtl/x.v", "d.vh", [])).toBeNull();
    const add = includeDirsAfterMove({ files, dirs: [] }, { files: r.files, dirs: [] });
    expect(add).toEqual(["include"]);
    expect(resolveInclude(r.files, "rtl/x.v", "d.vh", add)).toBe("include/d.vh");
    // Nothing to repair when the include was already broken.
    expect(includeDirsAfterMove({ files: r.files, dirs: [] }, { files: r.files, dirs: [] })).toEqual([]);
  });

  it("settings follow a moved folder, and forget deleted paths", () => {
    const c: ProjectConfig = { ...DEFAULT_CONFIG, testbench: "tb/a_tb.v", testbenchTop: "a_tb", includeDirs: ["tb", "include"], exclude: ["tb/old.v"], folders: ["tb"] };
    const m = movedConfig(c, "tb", "sim/tb", "folder", ["sim/tb"]);
    expect([m.testbench, m.includeDirs, m.exclude]).toEqual(["sim/tb/a_tb.v", ["sim/tb", "include"], ["sim/tb/old.v"]]);
    const d = configAfterDelete(c, "tb", "folder");
    expect([d.testbench, d.testbenchTop, d.includeDirs, d.exclude, d.folders]).toEqual(["", "", ["include"], [], []]);
  });

  it("delete warnings name what still depends on the file", () => {
    const p = view(SOC, { top: "alu", includeDirs: ["include"], testbench: "tb/top_tb.v" });
    expect(deleteWarnings(p, "rtl/alu.v", "file")).toEqual(["It declares alu, the project's top module.", "rtl/top.v uses alu."]);
    expect(deleteWarnings(p, "include", "folder")).toEqual(["include is one of the project's include folders.", "rtl/alu.v includes include/defs.vh (line 1)."]);
    expect(deleteWarnings(p, "tb/top_tb.v", "file")).toEqual(["tb/top_tb.v is the testbench chosen in the settings."]);
  });

  it("a duplicate gets a free name and stays a testbench if it was one", () => {
    expect(freePath("rtl/alu.v", ["rtl/alu.v"])).toBe("rtl/alu_copy.v");
    expect(freePath("rtl/alu.v", ["rtl/ALU_copy.v"])).toBe("rtl/alu_copy2.v");
    expect(roleOf(freePath("tb/alu_tb.v", []))).toBe("testbench");
    expect(freePath(`${"a".repeat(126)}.v`, []).length).toBeLessThanOrEqual(128);
  });
});

describe("importing files", () => {
  it("checks contents, not just the extension", () => {
    expect(readText("a.v", enc("module a;\r\nendmodule\r\n"))).toEqual({ text: "module a;\nendmodule\n" });
    expect(readText("a.exe", enc("x"))).toHaveProperty("problem");
    expect(readText("a", enc("x"))).toHaveProperty("problem");
    expect(readText("a.v", new Uint8Array([0x4d, 0x5a, 0, 1]))).toHaveProperty("problem");
    expect(readText("a.v", new Uint8Array([0xff, 0xfe, 0x41]))).toHaveProperty("problem");
    expect(readText("a.md", enc("%PDF-1.7 text only"))).toHaveProperty("problem");
    expect(readText("a.v", enc("x".repeat(20)), { ...IMPORT_LIMITS, maxFileChars: 10 })).toHaveProperty("problem");
    expect(readText("a.v", enc("x".repeat(20)), { ...IMPORT_LIMITS, maxFileBytes: 10 })).toHaveProperty("problem");
  });

  it("refuses paths that point outside the project, and tidies the rest", () => {
    for (const bad of ["../a.v", "rtl/../../a.v", "/etc/a.v", "C:\\x\\a.v", "..\\a.v", "a\u0000.v", "", "./"]) expect(cleanPath(bad), bad).toHaveProperty("problem");
    expect(cleanPath("rtl\\my file(1).v")).toEqual({ path: "rtl/my_file_1_.v", renamed: true });
    expect(cleanPath("./rtl//a.v")).toMatchObject({ path: "rtl/a.v" });
  });

  it("several files: each to its folder, clashes never replace anything unless asked", async () => {
    const files = [new File(["module a; endmodule\n"], "a.v"), new File(["module a_tb; endmodule\n"], "a_tb.v"), new File(["`define X\n"], "x.vh"), new File(["puts hi\n"], "run.tcl"), new File([new Uint8Array([0, 1])], "bad.sv")];
    const existing = { "rtl/a.v": "module old; endmodule\n", "keep.v": "module keep; endmodule\n" };
    const plan = planImport(await readFiles(files), { existing, folders: [], folder: null });
    expect(plan.rows.map((r) => [r.path, r.status])).toEqual([["rtl/a.v", "clash"], ["tb/a_tb.v", "add"], ["include/x.vh", "add"], ["config/run.tcl", "add"], ["", "left-out"]]);
    const both = applyImport(existing, plan, "keep-both");
    expect(both.files["rtl/a.v"]).toBe(existing["rtl/a.v"]);
    expect(both.files["rtl/a_new.v"]).toBe("module a; endmodule\n");
    expect(applyImport(existing, plan, "skip").files["rtl/a.v"]).toBe(existing["rtl/a.v"]);
    const rep = applyImport(existing, plan, "replace");
    expect(rep.replaced).toEqual(["rtl/a.v"]);
    expect(rep.files["keep.v"]).toBe(existing["keep.v"]);
    expect(applyImport(existing, plan, "skip", { ...IMPORT_LIMITS, maxProjectFiles: 3 }).problem).toMatch(/3 is the most/);
    expect(applyImport(existing, plan, "skip", { ...IMPORT_LIMITS, maxProjectBytes: 10 }).problem).toMatch(/bytes/);
  });
});

describe("ZIP import and export", () => {
  it("an exported project imports back exactly: folders, files and settings", async () => {
    const cfg = { ...DEFAULT_CONFIG, projectType: "verilog" as const, top: "soc_top", includeDirs: ["include"], folders: ["docs"] };
    const files = { ...SOC, [PROJECT_FILE]: serializeConfig(cfg) };
    const z = await readZip(designZip({ name: "SoC", top: "soc_top", language: "Verilog", files }));
    expect(z.outerFolder).toBeNull();
    const plan = planImport(z.candidates, { existing: {}, folders: [], folder: "", takeSettings: true });
    expect(applyImport({}, plan, "skip").files).toEqual(files);
    expect(plan.rows.find((r) => r.source === "README.txt")?.status).toBe("left-out");
  });

  it("unsafe names, duplicates, wrong types and clutter are left out with a reason", async () => {
    // makeZip cleans names, so an unsafe archive is made by patching the bytes.
    const zip = makeZip([
      { name: "cpu/rtl/a.v", text: "module a; endmodule\n" },
      { name: "cpu/rtl/A.v", text: "module b; endmodule\n" },
      { name: "xx/xx/evil.v", text: "module evil; endmodule\n" },
      { name: "cpu/run.sh", text: "rm -rf /\n" },
      { name: "__MACOSX/cpu/._a.v", text: "junk" },
    ]);
    const s = Buffer.from(zip);
    for (let i = s.indexOf("xx/xx/evil.v"); i >= 0; i = s.indexOf("xx/xx/evil.v", i + 1)) s.write("../../evil.v", i);
    const z = await readZip(new Uint8Array(s));
    expect(z.outerFolder).toBe("cpu");
    expect(isWrapperFolder("cpu")).toBe(true);
    expect(isWrapperFolder("rtl")).toBe(false);
    const plan = planImport(z.candidates, { existing: {}, folders: [], folder: "", strip: "cpu" });
    expect(plan.rows.map((r) => [r.source, r.path, r.status])).toEqual([
      ["cpu/rtl/a.v", "rtl/a.v", "add"],
      ["cpu/rtl/A.v", "", "left-out"],
      ["../../evil.v", "", "left-out"],
      ["cpu/run.sh", "", "left-out"],
    ]);
    expect(plan.rows[2].note).toMatch(/outside the project/);
    expect(Object.keys(applyImport({}, plan, "replace").files)).toEqual(["rtl/a.v"]);
  });

  it("a file that unpacks to more than the limit is refused, not read into memory", async () => {
    const small = makeZip([{ name: "a.v", text: "x" }]);
    const bomb = deflateRawSync(Buffer.alloc(8 * 1024 * 1024, 0x20));
    // One deflated entry whose directory claims it is tiny.
    const name = Buffer.from("a.v");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(bomb.length, 18);
    local.writeUInt32LE(10, 22);
    local.writeUInt16LE(3, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(bomb.length, 20);
    cd.writeUInt32LE(10, 24);
    cd.writeUInt16LE(3, 28);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(49, 12);
    end.writeUInt32LE(33 + bomb.length, 16);
    const z = await readZip(new Uint8Array(Buffer.concat([local, name, bomb, cd, name, end])));
    expect(z.candidates[0].problem).toMatch(/more than the allowed size/);
    await expect(readZip(small, { ...IMPORT_LIMITS, maxZipBytes: 10 })).rejects.toThrow(/too big/);
    await expect(readZip(enc("not a zip at all, just text"))).rejects.toThrow();
  });

  it("into an existing project: its settings stay its own", async () => {
    const z = await readZip(makeZip([{ name: PROJECT_FILE, text: serializeConfig({ ...DEFAULT_CONFIG, top: "other" }) }, { name: "rtl/n.v", text: "module n; endmodule\n" }]));
    const plan = planImport(z.candidates, { existing: { [PROJECT_FILE]: "{}" }, folders: [], folder: "" });
    expect(plan.rows.map((r) => r.status)).toEqual(["left-out", "add"]);
  });
});
