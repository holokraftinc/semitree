import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, indentUnit } from "@codemirror/language";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isTestbenchPath, mergeDesignFiles, sameFiles, splitDesignFiles } from "./design-files";
import { createDraftSaver, draftKey, parseDraft } from "./editor-storage";
import type { EditorDraft } from "./editor-types";
import { planFormat, withoutWhitespace } from "./format";
import { SYMBOLS } from "./MobileSymbolBar";
import { blankFile, starterFile } from "./starter-templates";
import { chipLabLanguage, codeWords, verilogFoldRange } from "./verilog-language";

const state = (doc: string) => EditorState.create({ doc, extensions: [chipLabLanguage("verilog"), indentUnit.of("    "), EditorState.tabSize.of(4)] });

describe("format", () => {
  const messy = ["module m(input a, output reg y);", "always @(*) begin", "if (a) begin", "y = 1'b1;   ", "end else begin", "    y = 1'b0;", "        end", "end", "endmodule", ""].join("\n");

  it("re-indents and trims, changing only whitespace", () => {
    const st = state(messy);
    const plan = planFormat(st);
    expect(typeof plan).toBe("object");
    if (typeof plan !== "object") return;
    const after = plan.changes.apply(st.doc).toString();
    expect(withoutWhitespace(after)).toBe(withoutWhitespace(messy));
    expect(after).toContain("\n    always @(*) begin\n        if (a) begin\n            y = 1'b1;\n        end else begin\n            y = 1'b0;\n        end\n    end\nendmodule");
    expect(plan.trimmed).toBe(1);
    expect(plan.reindented).toBeGreaterThan(3);
  });

  it("reports a tidy file and is idempotent", () => {
    const st = state(messy);
    const plan = planFormat(st);
    if (typeof plan !== "object") throw new Error("expected a plan");
    expect(planFormat(state(plan.changes.apply(st.doc).toString()))).toBe("tidy");
  });

  it("leaves the starter files as they are", () => {
    expect(planFormat(state(starterFile("design", "verilog", "my_design")))).toBe("tidy");
  });
});

describe("folding", () => {
  const doc = ["module m;", "  // begin in a comment", "  always @(*) begin", "    /* end", "    */ x = 1;", "  end", "endmodule"].join("\n");
  it("folds module…endmodule and begin…end, ignoring comments", () => {
    const st = state(doc);
    const mod = verilogFoldRange(st, st.doc.line(1).from);
    expect(mod).toEqual({ from: st.doc.line(1).to, to: st.doc.line(6).to });
    const blk = verilogFoldRange(st, st.doc.line(3).from);
    expect(blk).toEqual({ from: st.doc.line(3).to, to: st.doc.line(5).to });
    expect(verilogFoldRange(st, st.doc.line(2).from)).toBeNull();
  });
  it("doesn't fold a block opened and closed on one line", () => {
    const st = state("if (a) begin x = 1; end\n");
    expect(verilogFoldRange(st, 0)).toBeNull();
  });
  it("strips comments and strings", () => {
    expect(codeWords('a /* b */ "begin" // end', false)).toEqual({ words: ["a"], inBlock: false });
    expect(codeWords("x /* open", false).inBlock).toBe(true);
    expect(codeWords("still */ y", true)).toEqual({ words: ["y"], inBlock: false });
  });
});

describe("design files", () => {
  it("spots testbench paths", () => {
    for (const p of ["adder_tb.v", "tb_adder.sv", "adder-tb.v", "testbench.v", "x/adder_testbench.vhd"]) expect(isTestbenchPath(p)).toBe(true);
    for (const p of ["adder.v", "tbird.v", "stable.v"]) expect(isTestbenchPath(p)).toBe(false);
  });
  it("splits a design, adding a starter testbench when there is none", () => {
    const f = splitDesignFiles({ "adder.v": "module adder; endmodule\n" }, "verilog", "adder");
    expect(f.design).toEqual({ path: "adder.v", text: "module adder; endmodule\n" });
    expect(f.testbench.path).toBe("adder_tb.v");
    expect(f.testbench.text).toContain("module adder_tb;");
  });
  it("merges back without dropping other files", () => {
    const orig = { "a.v": "old", "a_tb.v": "oldtb", "notes.txt": "keep" };
    const f = splitDesignFiles(orig, "verilog", "a");
    const merged = mergeDesignFiles(orig, { design: { ...f.design, text: "new" }, testbench: f.testbench });
    expect(merged).toEqual({ "a.v": "new", "a_tb.v": "oldtb", "notes.txt": "keep" });
    expect(sameFiles(f, splitDesignFiles(orig, "verilog", "a"))).toBe(true);
  });
});

describe("drafts", () => {
  afterEach(() => vi.useRealTimers());
  const draft = (text: string): EditorDraft => ({
    version: 1,
    key: draftKey("u1", "d1"),
    files: { design: { path: "a.v", text }, testbench: { path: "a_tb.v", text: "" } },
    active: "design",
    updatedAt: 1,
    baseUpdatedAt: null,
  });

  it("keys drafts by user and design", () => expect(draftKey("u", "d")).toBe("u:d"));

  it("rejects damaged drafts", () => {
    expect(parseDraft(draft("x"))).toEqual(draft("x"));
    expect(parseDraft({ ...draft("x"), version: 2 })).toBeNull();
    expect(parseDraft({ ...draft("x"), files: { design: { path: "a.v" } } })).toBeNull();
    expect(parseDraft(null)).toBeNull();
  });

  it("debounces writes and keeps only the latest", async () => {
    vi.useFakeTimers();
    const writes: string[] = [];
    const saver = createDraftSaver({ write: async (d) => void writes.push(d.files.design.text), delay: 500 });
    saver.schedule(draft("a"));
    vi.advanceTimersByTime(300);
    saver.schedule(draft("ab"));
    vi.advanceTimersByTime(300);
    expect(writes).toEqual([]);
    vi.advanceTimersByTime(300);
    await vi.runAllTimersAsync();
    expect(writes).toEqual(["ab"]);
  });

  it("flushes at once and cancels", async () => {
    const writes: string[] = [];
    const saver = createDraftSaver({ write: async (d) => void writes.push(d.files.design.text), delay: 10_000 });
    saver.schedule(draft("x"));
    expect(saver.pending).toBe(true);
    await saver.flush();
    expect(writes).toEqual(["x"]);
    saver.schedule(draft("y"));
    saver.cancel();
    await saver.flush();
    expect(writes).toEqual(["x"]);
  });

  it("reports write errors", async () => {
    const onError = vi.fn();
    const saver = createDraftSaver({ write: () => Promise.reject(new Error("quota")), onError });
    saver.schedule(draft("x"));
    await saver.flush();
    expect(onError).toHaveBeenCalled();
  });
});

describe("starters and symbols", () => {
  it("names the module after the design", () => {
    expect(starterFile("design", "verilog", "alu")).toMatch(/module alu \(/);
    expect(starterFile("testbench", "verilog", "alu")).toMatch(/alu dut \(/);
    expect(blankFile("design", "systemverilog", "alu")).toBe("module alu (\n);\n\nendmodule\n");
    expect(starterFile("design", "vhdl", "alu")).toMatch(/entity alu is/);
  });
  it("has the brief's symbols in order", () => expect(SYMBOLS.join(" ")).toBe("; [ ] { } <= = & | ~ ^ ( )"));
});

describe("Verilog and SystemVerilog modes", () => {
  /** Each word of a line of code with the class of token it got. */
  const kinds = (doc: string, lang: "verilog-2005" | "systemverilog") => {
    const st = EditorState.create({ doc, extensions: [chipLabLanguage(lang)] });
    const out: Record<string, string> = {};
    ensureSyntaxTree(st, doc.length, 5000)!.iterate({ enter: (n) => void (n.name !== "Document" && (out[doc.slice(n.from, n.to)] = n.name)) });
    return out;
  };
  it("colours keywords, types, numbers, strings, comments, operators, macros and system tasks apart", () => {
    const k = kinds('module top; wire [3:0] a = 4\'b10x1 & `MAX; // note\n alu u_alu (a);\n initial $display("hi");\nendmodule', "verilog-2005");
    expect(k).toMatchObject({ module: "keyword", top: "variableName.definition", wire: "typeName", "4'b10x1": "number", "&": "operator", "`MAX": "macroName", "// note": "comment", alu: "className", $display: "variableName.standard", '"hi"': "string" });
  });
  it("logic, always_ff and class are keywords in .sv and ordinary names in .v", () => {
    const src = "logic x; always_ff y; class z;";
    expect(kinds(src, "systemverilog")).toMatchObject({ logic: "typeName", always_ff: "keyword", class: "keyword", z: "variableName.definition" });
    expect(kinds(src, "verilog-2005")).toMatchObject({ logic: "variableName", always_ff: "variableName", class: "variableName" });
  });
  it("words that only look like a block don't change SystemVerilog indentation", () => {
    const src = ["module m;", "    virtual interface bus_if vif;", "    initial begin", "        wait fork;", "        disable fork;", "        a = 1;", "    end", "    assert property (@(posedge clk) a);", "    logic b;", "endmodule", ""].join("\n");
    expect(planFormat(EditorState.create({ doc: src, extensions: [chipLabLanguage("systemverilog"), indentUnit.of("    "), EditorState.tabSize.of(4)] }))).toBe("tidy");
  });
});
