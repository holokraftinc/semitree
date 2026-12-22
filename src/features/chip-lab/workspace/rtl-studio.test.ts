/**
 * RTL Studio's logic: the project index (declarations, references), suggestions, project search, stored preferences,
 * the language modes, and the snippets, each compiled with the real browser engine.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ensureSyntaxTree, indentUnit, syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { planFormat } from "@/components/chip-lab/editor/format";
import { chipLabLanguage, verilogFoldRange } from "@/components/chip-lab/editor/verilog-language";
import { compileWith, type ModuleFactory } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { TEMPLATES } from "../templates/template-registry";
import { classifyCompile } from "./project-build";
import { findDeclaration, findReferences, indexFile, indexProject, maskText, searchProject } from "./hdl-index";
import { editorTemplate, plainSnippet, SNIPPETS, snippetsFor, snippetText } from "./hdl-snippets";
import { connectionAt, suggestionsAt } from "./studio-editor";
import { DEFAULT_PREFERENCES, readPreferences, readTabs } from "./studio-preferences";

const COUNTER = `// counter: module fake (a);
\`include "defs.vh"
module counter #(
    parameter WIDTH = 8,
    parameter [3:0] STEP = 4'd1
) (
    input  wire             clk, rst_n,
    input  wire             en,
    output reg  [WIDTH-1:0] count
);
    localparam MAX = {WIDTH{1'b1}};
    wire [WIDTH-1:0] next = count + STEP; // next counter
    always @(posedge clk or negedge rst_n) begin : ff
        if (!rst_n) count <= 0;
        else if (en) count <= next;
    end
    function [7:0] twice(input [7:0] next);
        twice = next * 2;
    endfunction
endmodule
`;
const TOP = `module top (input clk, input rst_n, output [7:0] led);
    wire en = 1'b1;
    counter #(.WIDTH(8)) u_count (
        .clk(clk),
        .rst_n(rst_n),
        .en(en),
        .count(led)
    );
    genvar i;
    generate
        for (i = 0; i < 2; i = i + 1) begin : g
            missing u_missing (.a(clk));
        end
    endgenerate
    initial $display("counter en");
endmodule
`;
const PKG = `package bus_pkg;
    parameter int W = 16;
    typedef enum logic [1:0] {IDLE, BUSY = 2'd2} state_t;
    typedef logic [W-1:0] word_t;
    function automatic int half(input int x); return x / 2; endfunction
endpackage
`;
const SV = `interface bus_if (input logic clk);
    logic valid;
    modport master (input clk, output valid);
endinterface
module fsm import bus_pkg::*; (input logic clk, bus_if.master bus, output state_t state);
    state_t next;
    bus_pkg::word_t data;
    always_comb begin
        unique case (state)
            IDLE: next = BUSY;
            default: next = IDLE;
        endcase
    end
    always_ff @(posedge clk) state <= next;
    assert property (@(posedge clk) state != next);
endmodule
class item; int id; endclass
`;
const files = { "rtl/counter.v": COUNTER, "rtl/top.v": TOP, "include/defs.vh": "`define LIMIT 5 // five\n`define LONG a \\\n  module x;\n", "rtl/bus_pkg.sv": PKG, "rtl/fsm.sv": SV, "README.md": "counter notes" };
const ix = indexProject(files, ["include"]);
const at = (p: keyof typeof files, needle: string, nth = 0) => {
  let i = -1;
  for (let n = 0; n <= nth; n++) i = files[p].indexOf(needle, i + 1);
  return i;
};
const names = (path: string, kind: string) => ix.files[path].units.flatMap((u) => [...u.symbols, ...u.instances]).filter((s) => s.kind === kind).map((s) => s.name);

describe("reading files", () => {
  it("blanks comments, strings and macro bodies without moving anything", () => {
    const m = maskText('a // "x\n"b//c" /* d\ne */ f\n`define Q module \\\n z\ng');
    expect(m).toHaveLength('a // "x\n"b//c" /* d\ne */ f\n`define Q module \\\n z\ng'.length);
    expect(m.replace(/ +/g, " ")).toBe("a \n \n f\n \n \ng");
  });
  it("finds modules, ports, parameters, signals, functions and instances", () => {
    expect(ix.units.map((u) => `${u.kind} ${u.name}`).sort()).toEqual(["class item", "interface bus_if", "module counter", "module fsm", "module top", "package bus_pkg"]);
    expect(names("rtl/counter.v", "port")).toEqual(["clk", "rst_n", "en", "count"]);
    expect(names("rtl/counter.v", "parameter")).toEqual(["WIDTH", "STEP"]);
    expect(names("rtl/counter.v", "localparam")).toEqual(["MAX"]);
    expect(names("rtl/counter.v", "signal")).toEqual(["next"]);
    expect(names("rtl/counter.v", "function")).toEqual(["twice"]);
    expect(ix.files["rtl/top.v"].units[0].instances.map((i) => `${i.of} ${i.name} ${i.line}`)).toEqual(["counter u_count 3", "missing u_missing 12"]);
    expect(names("rtl/top.v", "genvar")).toEqual(["i"]);
  });
  it("reads SystemVerilog packages, interfaces, types and interface ports", () => {
    expect(names("rtl/bus_pkg.sv", "type")).toEqual(["state_t", "word_t"]);
    expect(names("rtl/bus_pkg.sv", "enum value")).toEqual(["IDLE", "BUSY"]);
    expect(names("rtl/bus_pkg.sv", "function")).toEqual(["half"]);
    expect(names("rtl/fsm.sv", "port")).toEqual(["clk", "clk", "bus", "state"]);
    expect(names("rtl/fsm.sv", "modport")).toEqual(["master"]);
    expect(names("rtl/fsm.sv", "signal")).toEqual(["valid", "next", "data", "id"]);
    expect(ix.units.find((u) => u.name === "fsm")?.imports).toEqual(["bus_pkg"]);
  });
  it("reads old-style port lists as one port each", () => {
    const f = indexFile("old.v", "module m(a, y);\n input [3:0] a;\n output y;\n reg y;\nendmodule\n");
    expect(f.units[0].symbols.map((s) => `${s.kind} ${s.name}|${s.detail}|${s.line}`)).toEqual(["port a|input [3:0]|2", "port y|output|3"]);
  });
  it("finds every unit of the ten templates and doesn't invent instances", () => {
    for (const t of TEMPLATES) {
      const p = indexProject({ "d.v": t.design, "tb.v": t.testbench });
      expect(p.units.some((u) => u.name === t.top), t.id).toBe(true);
      const known = new Set(p.units.map((u) => u.name));
      const inst = p.units.flatMap((u) => u.instances);
      expect(inst.length, t.id).toBeGreaterThan(0);
      for (const i of inst) expect(known.has(i.of), `${t.id}: ${i.of} ${i.name}`).toBe(true);
    }
  });
  it("survives half-written code", () => {
    for (const src of ["module", "module m", "module m (", "module m; counter #(", "endmodule end )", "`define", '"open', "/* open", "typedef enum {", "function f", "module m; wire [", "import ", "class"]) expect(() => indexFile("x.sv", src)).not.toThrow();
  });
});

describe("go to declaration", () => {
  const go = (p: keyof typeof files, needle: string, nth = 0, off = 0) => findDeclaration(ix, p, at(p, needle, nth) + off);
  const where = (l: ReturnType<typeof go>) => (l.found === "symbols" ? l.symbols.map((s) => `${s.kind} ${s.file}:${s.line}`) : l.found === "file" ? l.file : l.why);
  it("follows instances, ports, parameters, signals, macros, includes, imports", () => {
    expect(where(go("rtl/top.v", "counter #"))).toEqual(["module rtl/counter.v:3"]);
    expect(where(go("rtl/top.v", ".rst_n(", 0, 2))).toEqual(["port rtl/counter.v:7"]);
    expect(where(go("rtl/top.v", ".WIDTH", 0, 1))).toEqual(["parameter rtl/counter.v:4"]);
    expect(where(go("rtl/top.v", "(rst_n)", 0, 1))).toEqual(["port rtl/top.v:1"]);
    expect(where(go("rtl/counter.v", "count <= next", 0, 9))).toEqual(["signal rtl/counter.v:12"]);
    expect(where(go("rtl/counter.v", "defs.vh"))).toBe("include/defs.vh");
    expect(where(go("rtl/fsm.sv", "state_t next"))).toEqual(["type rtl/bus_pkg.sv:3"]);
    expect(where(go("rtl/fsm.sv", "word_t"))).toEqual(["type rtl/bus_pkg.sv:4"]);
    expect(where(go("rtl/fsm.sv", "bus_if.master"))).toEqual(["interface rtl/fsm.sv:1"]);
  });
  it("says why when it can't tell", () => {
    expect(where(go("rtl/top.v", "missing u"))).toMatch(/No declaration of missing/);
    expect(where(go("rtl/counter.v", "fake"))).toMatch(/comment/);
    expect(where(go("rtl/counter.v", "twice = next", 0, 8))).toMatch(/local to the function/);
    expect(where(go("rtl/top.v", "$display", 0, 2))).toMatch(/built-in/);
    expect(where(go("rtl/top.v", "generate"))).toMatch(/keyword/);
  });
});

describe("references", () => {
  const refs = (p: keyof typeof files, needle: string, off = 0) => {
    const r = findReferences(ix, p, at(p, needle) + off);
    return "why" in r ? r.why : r.places.map((x) => `${x.file}:${x.line}`);
  };
  it("lists a module's uses, not comments, strings or notes", () => {
    expect(refs("rtl/counter.v", "counter #")).toEqual(["rtl/counter.v:3", "rtl/top.v:3"]);
  });
  it("keeps a signal inside its module and out of functions that have their own", () => {
    expect(refs("rtl/counter.v", "next =")).toEqual(["rtl/counter.v:12", "rtl/counter.v:15"]);
  });
  it("includes named connections of a port", () => {
    expect(refs("rtl/counter.v", "rst_n,")).toEqual(["rtl/counter.v:7", "rtl/counter.v:13", "rtl/counter.v:14", "rtl/top.v:5"]);
  });
  it("follows package names through imports", () => {
    expect(refs("rtl/bus_pkg.sv", "state_t")).toEqual(["rtl/bus_pkg.sv:3", "rtl/fsm.sv:5", "rtl/fsm.sv:6"]);
    expect(refs("rtl/bus_pkg.sv", "word_t")).toEqual(["rtl/bus_pkg.sv:4", "rtl/fsm.sv:7"]);
  });
});

describe("suggestions", () => {
  const labels = (p: string, text: string, prefix: string) => suggestionsAt(indexProject({ ...files, [p]: text }, []), p, text, text.length - prefix.length, prefix).map((o) => o.displayLabel ?? o.label);
  it("offers signals, modules, snippets and keywords of the right language", () => {
    const v = labels("a.v", "module a; wire alpha; al", "al");
    expect(v).toEqual(expect.arrayContaining(["alpha", "counter", "always", "Module declaration"]));
    expect(v).not.toContain("always_ff");
    expect(v).not.toContain("Interface declaration");
    expect(v).not.toContain("bus_pkg");
    expect(labels("a.sv", "module a; al", "al")).toEqual(expect.arrayContaining(["always_ff", "Interface declaration", "bus_pkg"]));
  });
  it("offers a module's ports and parameters in its instance", () => {
    expect(labels("a.v", "module a; counter u (.clk(c), .", "")).toEqual(["clk", "rst_n", "en", "count"]);
    expect(labels("a.v", "module a; counter #(.", "")).toEqual(["WIDTH", "STEP"]);
    expect(labels("a.v", "module a; assign x = u.", "")).toEqual([]);
    expect(connectionAt("counter #(.WIDTH(4)) u (.", 25)).toEqual({ of: "counter", what: "port" });
    expect(connectionAt("always @(posedge ", 17)).toBeNull();
  });
  it("offers package members after ::", () => expect(labels("a.sv", "module a; bus_pkg::", "")).toContain("word_t"));
});

describe("project search", () => {
  it("finds text in every file, with case and whole-word choices", () => {
    const r = searchProject(files, "counter", { matchCase: false, wholeWord: false });
    expect(r.files).toBe(3);
    expect(r.hits.every((h) => h.preview.slice(h.from, h.from + h.length).toLowerCase() === "counter")).toBe(true);
    expect(searchProject(files, "COUNTER", { matchCase: true, wholeWord: false }).hits).toEqual([]);
    expect(searchProject(files, "count", { matchCase: true, wholeWord: true }).hits.every((h) => h.file !== "README.md")).toBe(true);
    expect(searchProject(files, "a(b*", { matchCase: false, wholeWord: false }).hits).toEqual([]);
    expect(searchProject({ "a.v": "x\n".repeat(900) }, "x", { matchCase: false, wholeWord: false })).toMatchObject({ more: true, files: 1 });
  });
  it("gives the right line and offset", () => {
    const [h] = searchProject(files, "u_missing", { matchCase: true, wholeWord: true }).hits;
    expect([h.file, h.line, files["rtl/top.v"].slice(h.at, h.at + h.length)]).toEqual(["rtl/top.v", 12, "u_missing"]);
  });
});

describe("preferences", () => {
  it("replaces anything missing, unknown or out of range", () => {
    expect(readPreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences("not json")).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences('{"fontSize":900,"tabSize":2,"theme":"pink","leftWidth":9999,"wordWrap":"yes","autosaveDelay":10}')).toEqual({ ...DEFAULT_PREFERENCES, tabSize: 2, leftWidth: 480, autosaveDelay: 10 });
    expect(readTabs('[{"id":"a","open":["x.v",3],"active":7},{"open":[]},null]')).toEqual([{ id: "a", open: ["x.v"], active: null }]);
  });
});

describe("language modes", () => {
  const st = (doc: string, lang: "systemverilog" | "verilog-2005") => EditorState.create({ doc, extensions: [chipLabLanguage(lang), indentUnit.of("    "), EditorState.tabSize.of(4)] });
  const styles = (doc: string, lang: "systemverilog" | "verilog-2005") => {
    const s = st(doc, lang);
    const out: Record<string, string> = {};
    (ensureSyntaxTree(s, doc.length, 5000) ?? syntaxTree(s)).iterate({ enter: (n) => void (n.name !== "Document" && (out[doc.slice(n.from, n.to)] = n.name)) });
    return out;
  };
  it("tells keywords, comments, strings, numbers, operators and system tasks apart", () => {
    const s = styles('always_ff x <= 8\'hFF; // note\ninitial $display("hi");', "systemverilog");
    expect(s).toMatchObject({ always_ff: "keyword", "<=": "operator", "8'hFF": "number", "// note": "comment", $display: "meta", '"hi"': "string" });
    const v = styles("always_ff logic reg", "verilog-2005");
    expect(v.reg).toBe("keyword");
    expect(v.always_ff).not.toBe("keyword");
    expect(v.logic).not.toBe("keyword");
  });
  it("doesn't open a block for SystemVerilog words that open none", () => {
    const code = ["module m;", "    assert property (@(posedge clk) a);", "    virtual interface bus_if vif;", "    typedef class item;", "    initial begin", "        fork", "            a = 1;", "        join_none", "        disable fork;", "        b = 1;", "    end", "endmodule", ""].join("\n");
    expect(planFormat(st(code, "systemverilog"))).toBe("tidy");
    const s = st(code, "systemverilog");
    expect(verilogFoldRange(s, 0)).toEqual({ from: s.doc.line(1).to, to: s.doc.line(11).to });
    expect(verilogFoldRange(s, s.doc.line(3).from)).toBeNull();
    expect(verilogFoldRange(s, s.doc.line(9).from)).toBeNull();
  });
  it("indents every snippet the way Format would", () => {
    for (const sv of [false, true]) for (const s of snippetsFor(sv)) expect(planFormat(st(plainSnippet(snippetText(s, sv)!), sv ? "systemverilog" : "verilog-2005")), `${s.id} ${sv}`).toBe("tidy");
  });
});

describe("snippets", () => {
  it("cover the twelve kinds, as numbered fields", () => {
    expect(SNIPPETS).toHaveLength(12);
    expect(snippetsFor(false)).toHaveLength(10);
    expect(editorTemplate("a ${8}\n    ${x} ${8}")).toBe("a ${1:8}\n\t${2:x} ${1:8}");
  });
  const dir = resolve(__dirname, `../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
  const load = (name: string): ModuleFactory => async (opts) => (await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href)).default(opts);
  const cases = [false, true].flatMap((sv) => snippetsFor(sv).map((s) => [`${s.id} as ${sv ? "SystemVerilog" : "Verilog"}`, s, sv] as const));
  it.skipIf(!existsSync(resolve(dir, "ivl.wasm"))).each(cases)("%s compiles", async (_, s, sv) => {
    const t = plainSnippet(snippetText(s, sv)!);
    const text = s.place === "file" ? `${t}\n` : `module check;\n${s.uses ?? ""}\n${t}\nendmodule\n`;
    const r = await compileWith({ ivlpp: load("ivlpp"), ivl: load("ivl") }, { files: [{ name: sv ? "s.sv" : "s.v", text: s.id === "package" ? `${text}module check; import name_pkg::*; data_t d; endmodule\n` : text }], generation: sv ? "2012" : "2005" });
    expect([classifyCompile(r), r.diagnostics.map((d) => d.message)]).toEqual(["success", []]);
  });
});
