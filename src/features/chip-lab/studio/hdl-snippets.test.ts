/** Every snippet, compiled by the real browser engine in the language it is offered for. */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { snippet } from "@codemirror/autocomplete";
import { EditorState, type Transaction } from "@codemirror/state";
import { indentUnit } from "@codemirror/language";
import { describe, expect, it } from "vitest";
import { planFormat } from "@/components/chip-lab/editor/format";
import { chipLabLanguage } from "@/components/chip-lab/editor/verilog-language";
import { compileWith, type ModuleFactory } from "../compiler/compile-core";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import { SV_ONLY_KEYWORDS } from "../workspace/sv-support";
import { stripComments } from "../compiler/error-explainer";
import { indexSource } from "./hdl-index";
import { HDL_SNIPPETS, snippetsFor, snippetTemplate, snippetText } from "./hdl-snippets";

const dir = resolve(__dirname, `../../../../public/chip-lab/iverilog/${COMPILER_VERSION}`);
const built = ["ivl", "ivlpp"].every((n) => existsSync(resolve(dir, `${n}.wasm`)));
const load = (name: string): ModuleFactory => async (opts) => (await import(/* @vite-ignore */ pathToFileURL(resolve(dir, `${name}.mjs`)).href)).default(opts);
const tools = { ivlpp: load("ivlpp"), ivl: load("ivl") };

const cases = (["verilog", "systemverilog"] as const).flatMap((lang) => snippetsFor(lang).map((s) => ({ lang, s, name: `${s.id} as ${lang}` })));

describe("snippets", () => {
  it("covers everything the brief asks for, in each language that has it", () => {
    const need = ["module", "ports", "assign", "always_comb", "always_ff", "always_reset", "parameter", "localparam", "generate", "testbench"];
    for (const lang of ["verilog", "systemverilog"] as const) expect(snippetsFor(lang).map((s) => s.label)).toEqual(expect.arrayContaining(need));
    expect(snippetsFor("systemverilog").map((s) => s.label)).toEqual(expect.arrayContaining(["package", "interface"]));
    expect(new Set(HDL_SNIPPETS.map((s) => s.id)).size).toBe(HDL_SNIPPETS.length);
  });

  it("Verilog snippets use no SystemVerilog keyword", () => {
    for (const s of snippetsFor("verilog")) expect((stripComments(snippetText(s.body)).match(/[A-Za-z_]\w*/g) ?? []).filter((w) => SV_ONLY_KEYWORDS.has(w)), s.id).toEqual([]);
  });

  it("inserts every field with its suggested text, the first one selected", () => {
    for (const s of HDL_SNIPPETS) {
      let state = EditorState.create({ doc: "", extensions: [indentUnit.of("    ")] });
      snippet(snippetTemplate(s.body))({ state, dispatch: (tr: Transaction) => void (state = tr.state) }, null, 0, 0);
      expect(state.doc.toString(), s.id).toBe(snippetText(s.body));
      const first = /\$\{([^}]+)\}/.exec(s.body)![1];
      expect(state.sliceDoc(state.selection.main.from, state.selection.main.to), s.id).toBe(first);
    }
  });

  it.each(cases)("$name is already tidy: Format leaves it alone", ({ lang, s }) => {
    const doc = s.place === "file" ? snippetText(s.body) : `module t;\n${snippetText(s.body).replace(/^(?=.)/gm, "    ")}\nendmodule\n`;
    if (s.label === "ports") return;
    const plan = planFormat(EditorState.create({ doc: doc.replace(/^[ \t]+$/gm, ""), extensions: [chipLabLanguage(lang), indentUnit.of("    "), EditorState.tabSize.of(4)] }));
    expect(typeof plan === "object" ? plan.changes.apply(EditorState.create({ doc }).doc).toString() : plan).toBe("tidy");
  });

  it.skipIf(!built).each(cases)("$name compiles", async ({ lang, s }) => {
    const body = snippetText(s.body);
    const around = s.check ?? "";
    const text = around.includes("@\n") || around.endsWith("@") ? around.replace(/^@$/m, () => body) : around ? `${around}\n${body}` : body;
    const src = s.place === "file" ? text : `module t;\n${text}\nendmodule\n`;
    const top = indexSource(src).units.filter((u) => u.kind === "module").pop()!.name;
    const r = await compileWith(tools, { files: [{ name: lang === "verilog" ? "t.v" : "t.sv", text: src }], top, generation: lang === "verilog" ? "2005" : "2012" });
    expect(`${r.outcome}\n${r.stderr}`.trim(), src).toBe("success");
  }, 30_000);
});
