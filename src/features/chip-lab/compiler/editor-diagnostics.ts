/**
 * CodeMirror support for compiler messages: marks the lines with errors and warnings, and highlights the line a
 * learner jumps to from the output panel. Marks follow edits (they are mapped through every change), and are
 * replaced by the next compile.
 */
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

export interface LineMark {
  line: number;
  severity: "error" | "warning";
}

/** Replaces the error/warning marks of this file. */
export const setLineMarks = StateEffect.define<LineMark[]>();
/** Highlights one line (the one jumped to), or clears the highlight with null. */
export const setFocusLine = StateEffect.define<number | null>();

const errorLine = Decoration.line({ class: "cm-chip-error-line", attributes: { "data-diagnostic": "error" } });
const warningLine = Decoration.line({ class: "cm-chip-warning-line", attributes: { "data-diagnostic": "warning" } });
const focusLine = Decoration.line({ class: "cm-chip-focus-line", attributes: { "data-focus-line": "true" } });

function lineStart(state: EditorState, line: number): number | null {
  if (!Number.isInteger(line) || line < 1) return null;
  return state.doc.line(Math.min(line, state.doc.lines)).from;
}

const marksField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setLineMarks)) {
        const byLine = new Map<number, LineMark["severity"]>();
        for (const m of e.value) if (byLine.get(m.line) !== "error") byLine.set(m.line, m.severity);
        const ranges = [...byLine.entries()]
          .map(([line, sev]) => ({ from: lineStart(tr.state, line), sev }))
          .filter((r): r is { from: number; sev: LineMark["severity"] } => r.from !== null)
          .sort((a, b) => a.from - b.from)
          .map((r) => (r.sev === "error" ? errorLine : warningLine).range(r.from));
        deco = Decoration.set(ranges, true);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const focusField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setFocusLine)) {
        const from = e.value === null ? null : lineStart(tr.state, e.value);
        deco = from === null ? Decoration.none : Decoration.set([focusLine.range(from)]);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.baseTheme({
  ".cm-chip-error-line": { backgroundColor: "rgb(220 38 38 / 0.10)", boxShadow: "inset 3px 0 0 rgb(220 38 38)" },
  ".cm-chip-warning-line": { backgroundColor: "rgb(217 119 6 / 0.10)", boxShadow: "inset 3px 0 0 rgb(217 119 6)" },
  ".cm-chip-focus-line": { outline: "2px solid rgb(59 130 246 / 0.8)", outlineOffset: "-2px" },
});

export const compilerDiagnostics: Extension = [marksField, focusField, theme];

/** Puts the cursor at the start of `line`, scrolls it to the middle and highlights it. */
export function revealLine(view: EditorView, line: number, focus = true): void {
  const from = lineStart(view.state, line);
  if (from === null) return;
  view.dispatch({
    selection: { anchor: from },
    effects: [setFocusLine.of(line), EditorView.scrollIntoView(from, { y: "center" })],
  });
  if (focus) view.focus();
}
