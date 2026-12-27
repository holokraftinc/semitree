import { describe, expect, it } from "vitest";
import { buildTree, DEFAULT_CONFIG, isHeader, languageOf, newFileText, parseConfig, pathProblem, PROJECT_FILE, renamePath, roleOf, serializeConfig } from "./project-files";
import { buildProjectRequest, designTop, testbenchTop } from "./project-build";
import { editorModeFor } from "./HdlWorkspace";
import { parseWorkspaceDraft, sameFileMap } from "./workspace-storage";
import { checkFile } from "./sv-support";
import { splitDesignFiles } from "@/components/chip-lab/editor/design-files";

describe("file types", () => {
  it("keeps Verilog and SystemVerilog apart, headers included", () => {
    expect(languageOf("a.v")).toBe("verilog");
    expect(languageOf("a.vh")).toBe("verilog");
    expect(languageOf("a.sv")).toBe("systemverilog");
    expect(languageOf("a.svh")).toBe("systemverilog");
    expect(editorModeFor("a.v")).toBe("verilog-2005");
    expect(editorModeFor("inc/a.vh")).toBe("verilog-2005");
    expect(editorModeFor("a.sv")).toBe("systemverilog");
    expect(editorModeFor("a.svh")).toBe("systemverilog");
    expect(editorModeFor("spec.md")).toBe("markdown");
    expect(isHeader("x.svh") && isHeader("x.vh") && !isHeader("x.sv")).toBe(true);
  });

  it("gives each file a role by its name", () => {
    expect(roleOf("rtl/alu.sv")).toBe("source");
    expect(roleOf("tb/alu_tb.sv")).toBe("testbench");
    expect(roleOf("tb_alu.v")).toBe("testbench");
    expect(roleOf("inc/defs.svh")).toBe("include");
    expect(roleOf("docs/spec.md")).toBe("spec");
    expect(roleOf(PROJECT_FILE)).toBe("config");
  });

  it("warns when a .v file uses SystemVerilog keywords", () => {
    const issues = checkFile("a.v", "module a; logic x; always_ff @(posedge x) x <= 1; endmodule\n");
    expect(issues.some((i) => i.level === "warn")).toBe(true);
    expect(checkFile("a.sv", "module a; logic x; endmodule\n")).toEqual([]);
  });

  it("starts SystemVerilog files with SystemVerilog and headers with include guards", () => {
    expect(newFileText("rtl/fifo.sv")).toMatch(/always_ff/);
    expect(newFileText("rtl/fifo.v")).not.toMatch(/always_ff|logic/);
    expect(newFileText("inc/defs.svh")).toMatch(/`ifndef DEFS_SVH/);
  });
});

describe("settings file", () => {
  it("round-trips and falls back to defaults for anything malformed", () => {
    const c = { ...DEFAULT_CONFIG, top: "alu", includeDirs: ["inc"], parameters: { N: "8" }, simParameters: { "dut.N": "8" }, simTimeLimit: { value: 5, unit: "us" as const } };
    expect(parseConfig(serializeConfig(c))).toEqual(c);
    expect(parseConfig("{nope")).toEqual(DEFAULT_CONFIG);
    expect(parseConfig(JSON.stringify({ runTimeoutSec: 9999, generation: "1995", folders: ["../x", "ok"] }))).toMatchObject({ runTimeoutSec: 1800, generation: "auto", folders: ["ok"] });
  });
});

describe("paths, tree and rename", () => {
  it("refuses unsafe, duplicate and reserved names", () => {
    expect(pathProblem("../x.v", [], [], "file")).toBeTruthy();
    expect(pathProblem("A.v", ["a.v"], [], "file")).toMatch(/already exists/);
    expect(pathProblem(PROJECT_FILE, [], [], "file")).toMatch(/reserved/);
    expect(pathProblem("rtl/x", [], [], "file")).toMatch(/extension/);
    expect(pathProblem("rtl/x.v", ["rtl"], [], "file")).toMatch(/is a file/);
    expect(pathProblem("rtl/alu.sv", [], ["rtl"], "file")).toBeNull();
  });

  it("builds a tree with folders first and hides the settings file", () => {
    const t = buildTree(["z.v", "rtl/a.v", PROJECT_FILE], ["docs"]);
    expect(t.map((n) => n.name)).toEqual(["docs", "rtl", "z.v"]);
  });

  it("renames a folder with everything in it", () => {
    const r = renamePath({ "rtl/a.v": "1", "rtl/sub/b.v": "2", "c.v": "3" }, ["rtl/empty"], "rtl", "src", "folder");
    expect(typeof r).toBe("object");
    if (typeof r === "object") {
      expect(Object.keys(r.files).sort()).toEqual(["c.v", "src/a.v", "src/sub/b.v"]);
      expect(r.folders).toContain("src/empty");
    }
    expect(renamePath({ "a.v": "", "b.v": "" }, [], "a.v", "b.v", "file")).toMatch(/already exists/);
  });
});

describe("project requests", () => {
  const files = {
    "rtl/alu.sv": "module alu(input logic a, output logic y); assign y = a; endmodule\n",
    "tb/alu_tb.sv": "module alu_tb; alu dut(.a(1'b1), .y()); endmodule\n",
    "tb/other_tb.sv": "module alu_tb; endmodule\n",
    "inc/defs.svh": "`define X 1\n",
    "docs/spec.md": "# spec\n",
  };
  const p = { files, config: { ...DEFAULT_CONFIG, testbench: "tb/alu_tb.sv", parameters: { W: "1" }, simParameters: { "dut.W": "2" } } };

  it("compiles every source plus only the selected testbench, with headers alongside", () => {
    const b = buildProjectRequest(p, "simulate");
    expect(b.compiled).toEqual(["rtl/alu.sv", "tb/alu_tb.sv"]);
    expect(b.request.headers?.map((h) => h.name)).toEqual(["inc/defs.svh"]);
    expect(b.request.top).toBe("alu_tb");
    expect(b.request.generation).toBe("2012");
    expect(b.request.parameters).toEqual({ "dut.W": "2" });
    expect(buildProjectRequest(p, "compile").request.parameters).toEqual({ W: "1" });
    expect(designTop(p)).toBe("alu");
    expect(testbenchTop(p)).toBe("alu_tb");
  });

  it("explains when there is nothing to run", () => {
    expect(buildProjectRequest({ files: { "docs/a.md": "" }, config: DEFAULT_CONFIG }, "compile").problem).toMatch(/no Verilog or SystemVerilog source/);
    expect(buildProjectRequest({ files: { "a.v": "module a; endmodule" }, config: DEFAULT_CONFIG }, "simulate").problem).toMatch(/no testbench/);
  });
});

describe("drafts and the simple view", () => {
  it("ignores damaged drafts and keeps only open tabs that exist", () => {
    expect(parseWorkspaceDraft({ version: 2 })).toBeNull();
    const d = parseWorkspaceDraft({ version: 1, key: "u:d", updatedAt: 1, files: { "a.v": "x", bad: 3 }, open: ["a.v", "gone.v"], active: "gone.v" });
    expect(d).toMatchObject({ files: { "a.v": "x" }, open: ["a.v"], active: "a.v" });
    expect(sameFileMap({ a: "1", b: "2" }, { b: "2", a: "1" })).toBe(true);
    expect(sameFileMap({ a: "1" }, { a: "1", b: "" })).toBe(false);
  });

  it("the simple view never picks the settings file, a header or a note as the design file", () => {
    const f = splitDesignFiles({ [PROJECT_FILE]: "{}", "a_defs.vh": "", "README.md": "", "z.v": "module z; endmodule", "z_tb.v": "module z_tb; endmodule" }, "verilog", "z");
    expect(f.design.path).toBe("z.v");
    expect(f.testbench.path).toBe("z_tb.v");
  });
});
