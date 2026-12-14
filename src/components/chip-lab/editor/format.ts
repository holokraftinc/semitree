/**
 * Format for the Chip Lab editor: re-indent only.
 *
 * Formatting never changes code silently. It only touches whitespace: the indentation at the start of each line
 * (from the language's own indentation rules) and spaces at the end of lines. The plan is shown to the user
 * first, applied only when they confirm, and lands as one change that Undo takes back. A final check refuses any
 * plan that would change a non-whitespace character.
 */
import { indentRange } from "@codemirror/language";
import { ChangeSet, type EditorState } from "@codemirror/state";

export interface FormatPlan {
  changes: ChangeSet;
  /** Lines whose indentation changes. */
  reindented: number;
  /** Lines that lose trailing spaces or tabs. */
  trimmed: number;
}

/** Non-whitespace content, used to prove a plan changes only whitespace. */
export const withoutWhitespace = (s: string) => s.replace(/\s+/g, "");

/**
 * Works out what Format would change: a plan, "tidy" when nothing would change, or "unsafe" if the plan would
 * touch anything but whitespace (a safety net; the indenter only edits leading whitespace).
 */
export function planFormat(state: EditorState): FormatPlan | "tidy" | "unsafe" {
  const doc = state.doc;
  const indent = indentRange(state, 0, doc.length);
  const lines = new Set<number>();
  indent.iterChanges((fromA) => lines.add(doc.lineAt(fromA).number));

  // Trailing whitespace, on the original document; mapped through the indent changes below.
  const trim: { from: number; to: number }[] = [];
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const m = /[ \t]+$/.exec(line.text);
    // A whitespace-only line is the indenter's business; skip it here so the two edits never overlap.
    if (m && m.index > 0) trim.push({ from: line.from + m.index, to: line.to });
  }
  const trimSet = ChangeSet.of(trim, doc.length);
  const changes = indent.compose(trimSet.map(indent));
  if (changes.empty) return "tidy";

  const after = changes.apply(doc).toString();
  if (withoutWhitespace(after) !== withoutWhitespace(doc.toString())) return "unsafe"; // never change real code
  return { changes, reindented: lines.size, trimmed: trim.length };
}
