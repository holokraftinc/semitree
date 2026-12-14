/**
 * CodeMirror side of source <-> gate cross-probing.
 *
 * - Probe lines: the lines linked to the selected gate(s). Solid when Yosys recorded the location on the cell,
 *   dashed when it was traced through optimisation (approximate).
 * - Mapped lines: a faint mark on every line that has gates, while the diagram is open, so a learner knows where
 *   clicking will find something.
 *
 * Decorations follow edits and are replaced on the next probe. The editor page wires clicks and cursor moves on
 * the Design tab to the diagram through EditorProbe.
 */
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

export interface ProbeLines {
  lines: number[];
  approximate: boolean;
}

export const setProbeLines = StateEffect.define<ProbeLines | null>();
export const setMappedLines = StateEffect.define<number[] | null>();

const exactLine = Decoration.line({ class: "cm-chip-probe-line", attributes: { "data-probe": "exact" } });
const approxLine = Decoration.line({ class: "cm-chip-probe-approx", attributes: { "data-probe": "approx" } });
const mappedLine = Decoration.line({ class: "cm-chip-mapped-line", attributes: { "data-mapped": "true" } });

function lineStarts(state: EditorState, lines: number[]): number[] {
  const out = new Set<number>();
  for (const l of lines) if (Number.isInteger(l) && l >= 1 && l <= state.doc.lines) out.add(state.doc.line(l).from);
  return [...out].sort((a, b) => a - b);
}

const probeField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(setProbeLines)) {
        const v = e.value;
        deco = v ? Decoration.set(lineStarts(tr.state, v.lines).map((from) => (v.approximate ? approxLine : exactLine).range(from))) : Decoration.none;
      }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const mappedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setMappedLines)) deco = e.value ? Decoration.set(lineStarts(tr.state, e.value).map((from) => mappedLine.range(from))) : Decoration.none;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.baseTheme({
  ".cm-chip-mapped-line": { boxShadow: "inset 2px 0 0 rgb(20 184 166 / 0.45)" },
  ".cm-chip-probe-line": { backgroundColor: "rgb(20 184 166 / 0.16)", boxShadow: "inset 4px 0 0 rgb(13 148 136)" },
  ".cm-chip-probe-approx": {
    backgroundImage: "repeating-linear-gradient(135deg, rgb(20 184 166 / 0.14) 0 6px, transparent 6px 12px)",
    boxShadow: "inset 4px 0 0 rgb(13 148 136 / 0.6)",
  },
});

export const crossProbe: Extension = [mappedField, probeField, theme];

/** Scrolls a line into view without moving the cursor or the focus. */
export function scrollToLine(view: EditorView, line: number): void {
  if (!Number.isInteger(line) || line < 1) return;
  const from = view.state.doc.line(Math.min(line, view.state.doc.lines)).from;
  view.dispatch({ effects: EditorView.scrollIntoView(from, { y: "center" }) });
}

/** What the diagram needs from the editor. */
export interface EditorProbe {
  /** Highlights lines of the Design tab (null clears); `reveal` switches to the Design tab and scrolls to the first. */
  show(probe: ProbeLines | null, reveal: boolean): void;
  /** Faint marks on lines that have gates (null clears). */
  mark(lines: number[] | null): void;
  /** Called with a Design-tab line number when the learner clicks a line or moves the cursor to another line. */
  listen(cb: ((line: number) => void) | null): void;
  /** The Design tab's current text, to notice that the code changed since synthesis. */
  designText(): string | null;
}
