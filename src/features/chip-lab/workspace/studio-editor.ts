/**
 * RTL Studio's editor features on top of the shared Chip Lab editor: suggestions and snippets, bracket pairs,
 * multiple cursors, declaration navigation and the preferences that change a running editor (wrap, tab size,
 * suggestions). Everything here reads the project index; nothing talks to a server.
 */
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, snippet, type Completion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { indentLess, indentMore } from "@codemirror/commands";
import { indentUnit, syntaxTree } from "@codemirror/language";
import { Compartment, EditorState, type Extension, type StateEffect } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap, rectangularSelection } from "@codemirror/view";
import { SV_ONLY_KEYWORDS } from "./sv-support";
import { isHdl, isSystemVerilog } from "./project-files";
import { editorTemplate, snippetsFor, snippetText, type HdlSnippet } from "./hdl-snippets";
import { findDeclaration, HDL_KEYWORDS, unitAt, type HdlSymbol, type HdlUnit, type ProjectIndex } from "./hdl-index";
import { indentsWithTabs, type StudioPreferences } from "./studio-preferences";

const wrap = new Compartment();
const tabs = new Compartment();
/** What depends on the file's own path, which a rename or move changes. */
const forFile = new Compartment();

const wrapExt = (p: StudioPreferences): Extension => (p.wordWrap ? EditorView.lineWrapping : []);
const tabExt = (p: StudioPreferences, text: string): Extension => [indentUnit.of(indentsWithTabs(p, text) ? "\t" : " ".repeat(p.tabSize)), EditorState.tabSize.of(p.tabSize)];

/** Effects that bring an open file's editor in line with changed preferences or a new path (text, cursor and undo stay). */
export const preferenceEffects = (path: string, p: StudioPreferences, project: () => ProjectIndex, text: string): StateEffect<unknown>[] => [
  wrap.reconfigure(wrapExt(p)),
  tabs.reconfigure(tabExt(p, text)),
  forFile.reconfigure(fileExt(path, p, project)),
];

// ---------------------------------------------------------------------------------------------- suggestions

const SYSTEM_TASKS = "$display $write $strobe $monitor $finish $stop $time $realtime $dumpfile $dumpvars $random $urandom $urandom_range $readmemh $readmemb $clog2 $signed $unsigned $error $warning $info $fatal $bits $test$plusargs $value$plusargs".split(" ");
const DIRECTIVES = "`timescale `include `define `undef `ifdef `ifndef `elsif `else `endif `default_nettype `resetall".split(" ");

const TYPE_OF: Record<string, string> = { module: "class", interface: "interface", package: "namespace", program: "class", class: "class", port: "property", parameter: "constant", localparam: "constant", "enum value": "enum", type: "type", function: "function", task: "function", macro: "constant" };

const option = (s: HdlSymbol, boost: number): Completion => ({ label: s.name, type: TYPE_OF[s.kind] ?? "variable", detail: s.kind + (s.detail && s.kind !== "instance" ? ` · ${s.detail}` : ""), boost });

/** The instance connection list around `at`: "counter u1 (.|" gives counter and "port". */
export function connectionAt(text: string, at: number): { of: string; what: "port" | "parameter" } | null {
  let depth = 0;
  for (let i = at - 1, seen = 0; i >= 0 && seen < 20000; i--, seen++) {
    const c = text[i];
    if (c === ")") depth++;
    else if (c === ";") return null;
    else if (c === "(") {
      if (depth-- > 0) continue;
      const before = text.slice(Math.max(0, i - 4000), i);
      const param = /([A-Za-z_][A-Za-z0-9_$]*)\s*#\s*$/.exec(before);
      if (param) return { of: param[1], what: "parameter" };
      const inst = /([A-Za-z_][A-Za-z0-9_$]*)\s*(?:#\s*\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)\s*|\s)[A-Za-z_][A-Za-z0-9_$]*\s*(?:\[[^\]]*\]\s*)?$/.exec(before);
      return inst ? { of: inst[1], what: "port" } : null;
    }
  }
  return null;
}

function snippetOption(s: HdlSnippet, sv: boolean): Completion {
  return { label: s.label, displayLabel: s.title, type: "text", detail: "snippet", apply: snippet(editorTemplate(snippetText(s, sv)!)), boost: -20 };
}

/**
 * What can be suggested in a file. `text` is the text up to the cursor (or its last part), `from` is where the word
 * being typed starts in the whole file. Pure, so it is tested without a browser.
 */
export function suggestionsAt(ix: ProjectIndex, path: string, text: string, from: number, prefix: string): Completion[] {
  const sv = isSystemVerilog(path);
  const before = text.slice(0, text.length - prefix.length).slice(-100);
  if (/\.\s*$/.test(before)) {
    const c = connectionAt(text, text.length - prefix.length);
    if (!c) return [];
    const unit = ix.units.find((u) => u.name === c.of);
    const kind = c.what === "port" ? "port" : "parameter";
    return (unit?.symbols ?? []).filter((s) => s.kind === kind).map((s) => ({ ...option(s, 0), apply: `${s.name}(${c.what === "port" ? s.name : ""})` }));
  }
  const scope = /([A-Za-z_][A-Za-z0-9_$]*)::$/.exec(before);
  if (scope) return ix.units.filter((u) => u.name === scope[1]).flatMap((u) => u.symbols.map((s) => option(s, 0)));
  if (prefix.startsWith("$")) return SYSTEM_TASKS.map((label) => ({ label, type: "function", detail: "system task" }));
  if (prefix.startsWith("`")) return [...DIRECTIVES.map((label) => ({ label, type: "keyword" })), ...Object.values(ix.files).flatMap((f) => f.macros.map((m) => ({ ...option(m, 1), label: `\`${m.name}` })))];

  const out: Completion[] = [];
  const seen = new Set<string>();
  const add = (s: HdlSymbol, boost: number) => {
    if (seen.has(s.name)) return;
    seen.add(s.name);
    out.push(option(s, boost));
  };
  const file = ix.files[path];
  const unit = file && unitAt(file, from);
  if (unit) {
    for (const s of unit.symbols) add(s, 10);
    for (const s of unit.instances) add(s, 0);
    for (const u of ix.units) if (u.kind === "package" && unit.imports.includes(u.name)) for (const s of u.symbols) add(s, 5);
  }
  for (const u of ix.units) if (u.kind !== "package" || sv) add(u, 2);
  for (const s of snippetsFor(sv)) out.push(snippetOption(s, sv));
  for (const k of HDL_KEYWORDS) if (sv || !SV_ONLY_KEYWORDS.has(k)) out.push({ label: k, type: "keyword" });
  return out;
}

const source = (path: string, project: () => ProjectIndex) => (cx: CompletionContext): CompletionResult | null => {
  const w = cx.matchBefore(/[`$]?[A-Za-z0-9_$]*/);
  const prefix = w?.text ?? "";
  const from = w ? w.from : cx.pos;
  const prev = cx.state.sliceDoc(Math.max(0, from - 2), from);
  const member = prev.endsWith(".") || prev === "::";
  if (!cx.explicit && !member && prefix.length < 2) return null;
  // Digits, and the base of a sized number (8'hff), aren't names.
  if (/^\d/.test(prefix) || prev.endsWith("'")) return null;
  const at = syntaxTree(cx.state).resolveInner(cx.pos, -1).name;
  if (/comment|string/i.test(at)) return null;
  const options = suggestionsAt(project(), path, cx.state.sliceDoc(Math.max(0, from - 20000), cx.pos), from, prefix);
  // A word already typed in full needs no suggestion, and Enter after "end" must stay a new line.
  if (!cx.explicit && options.some((o) => o.label === prefix)) return null;
  return options.length ? { from, options } : null;
};

function suggestExt(path: string, p: StudioPreferences, project: () => ProjectIndex): Extension {
  return autocompletion({ override: [source(path, project)], activateOnTyping: p.suggestions, icons: false, maxRenderedOptions: 60 });
}

// ---------------------------------------------------------------------------------------------- navigation

/** One line about a declaration, for tooltips and lists. */
export function describe(s: HdlSymbol, unit?: HdlUnit): string {
  const d = s.kind === "port" || s.kind === "signal" ? `${s.detail} ${s.name}`.trim() : s.kind === "parameter" || s.kind === "localparam" ? `${s.kind} ${s.name} ${s.detail}`.trim() : `${s.kind} ${s.name}${s.detail ? ` (${s.detail})` : ""}`;
  return unit && unit.name !== s.name ? `${d} — in ${unit.name}` : d;
}

export interface NavigationActions {
  definition: () => void;
  references: () => void;
  /** Navigation at a clicked place. */
  definitionAt: (at: number) => void;
}

function hover(path: string, project: () => ProjectIndex): Extension {
  return hoverTooltip(
    (view, pos) => {
      const found = findDeclaration(project(), path, pos);
      const word = view.state.wordAt(pos);
      if (found.found !== "symbols" || !word || view.state.sliceDoc(word.from, word.to) !== found.name) return null;
      const s = found.symbols[0];
      return {
        pos: word.from,
        end: word.to,
        above: true,
        create() {
          const dom = document.createElement("div");
          dom.className = "cm-studio-hover";
          const a = dom.appendChild(document.createElement("div"));
          a.className = "cm-studio-hover-code";
          a.textContent = describe(s, found.unit);
          const b = dom.appendChild(document.createElement("div"));
          b.textContent = `${s.file}:${s.line}${found.symbols.length > 1 ? ` and ${found.symbols.length - 1} more` : ""}`;
          return { dom };
        },
      };
    },
    { hoverTime: 500 },
  );
}

const fileExt = (path: string, p: StudioPreferences, project: () => ProjectIndex): Extension => [
  EditorView.contentAttributes.of({ "aria-label": `${path} source` }),
  isHdl(path) ? [suggestExt(path, p, project), hover(path, project)] : [],
];

const studioTheme = EditorView.theme({
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", fontSize: "12px", maxHeight: "16rem" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "2px 8px" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "rgb(var(--brand))", color: "rgb(var(--brand-foreground))" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700" },
  ".cm-completionDetail": { fontStyle: "normal", opacity: "0.8", marginLeft: "1em" },
  ".cm-studio-hover": { padding: "4px 8px", fontSize: "12px", maxWidth: "32rem" },
  ".cm-studio-hover-code": { fontFamily: "var(--font-mono)", fontWeight: "600" },
  ".cm-snippetField": { backgroundColor: "rgb(var(--ring) / 0.18)" },
});

/** The features a file of the project gets in RTL Studio. */
export function studioExtensions(path: string, p: StudioPreferences, project: () => ProjectIndex, nav: NavigationActions, text: string): Extension[] {
  const hdl = isHdl(path);
  return [
    wrap.of(wrapExt(p)),
    tabs.of(tabExt(p, text)),
    EditorState.allowMultipleSelections.of(true),
    // Alt+click adds a cursor (Ctrl+click goes to a declaration); Shift+Alt+drag selects a rectangle.
    EditorView.clickAddsSelectionRange.of((e) => e.altKey && !e.shiftKey),
    rectangularSelection({ eventFilter: (e) => e.altKey && e.shiftKey && e.button === 0 }),
    // No pair for ' because of sized numbers such as 8'hff.
    EditorState.languageData.of(() => [{ closeBrackets: { brackets: ["(", "[", "{", '"'] }, commentTokens: { line: "//", block: { open: "/*", close: "*/" } } }]),
    closeBrackets(),
    studioTheme,
    forFile.of(fileExt(path, p, project)),
    hdl
      ? [
          EditorView.domEventHandlers({
            mousedown(e, view) {
              if (!(e.ctrlKey || e.metaKey) || e.button !== 0 || e.altKey || e.shiftKey) return false;
              const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
              if (at === null) return false;
              e.preventDefault();
              nav.definitionAt(at);
              return true;
            },
          }),
          keymap.of([
            { key: "F12", preventDefault: true, run: () => (nav.definition(), true) },
            { key: "Shift-F12", preventDefault: true, run: () => (nav.references(), true) },
          ]),
        ]
      : [],
    keymap.of([...closeBracketsKeymap, ...completionKeymap, { key: "Tab", run: acceptCompletion }, { key: "Tab", run: indentMore }, { key: "Shift-Tab", run: indentLess }]),
  ];
}

/** Puts a snippet at the cursor, on lines of its own when there is text around it. */
export function insertSnippet(view: EditorView, s: HdlSnippet, sv: boolean): void {
  const text = snippetText(s, sv);
  if (text === null) return;
  const { from, to } = view.state.selection.main;
  const line = view.state.doc.lineAt(from);
  const lead = line.text.slice(0, from - line.from).trim() ? "\n" : "";
  snippet(lead + editorTemplate(text))(view, null, from, to);
  view.focus();
}
