/**
 * The editor extensions RTL Studio adds to the workspace's: suggestions and snippets, several cursors, preferences
 * that can change while files are open, and Ctrl/Cmd+click to a declaration.
 */
import { acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, completionStatus, moveCompletionSelection, selectedCompletionIndex, type CompletionSource } from "@codemirror/autocomplete";
import { indentUnit } from "@codemirror/language";
import { Compartment, EditorState, Prec, type Extension } from "@codemirror/state";
import { crosshairCursor, EditorView, keymap, rectangularSelection } from "@codemirror/view";
import type { StudioPrefs } from "./studio-prefs";

/** One compartment for everything a preference changes; each file's state is reconfigured when one does. */
export const prefsCompartment = new Compartment();

const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);
export const MOD = isMac ? "⌘" : "Ctrl";

export function prefsExtensions(p: StudioPrefs, source: CompletionSource): Extension {
  return [
    EditorState.tabSize.of(p.tabSize),
    indentUnit.of(p.indentWith === "tabs" ? "\t" : " ".repeat(p.tabSize)),
    p.wrap ? EditorView.lineWrapping : [],
    p.closeBrackets ? [closeBrackets(), keymap.of(closeBracketsKeymap)] : [],
    // Nothing is preselected, so Enter always starts a new line; Tab (or an arrow key, then Enter) takes a suggestion.
    autocompletion({ override: [source], activateOnTyping: p.suggest, selectOnOpen: false, icons: false, maxRenderedOptions: 60 }),
  ];
}

const takeSuggestion = (view: EditorView): boolean => {
  if (completionStatus(view.state) !== "active") return false;
  if (selectedCompletionIndex(view.state) === null || selectedCompletionIndex(view.state)! < 0) moveCompletionSelection(true)(view);
  return acceptCompletion(view);
};

/** The parts that never change. `onFollow` is told where Ctrl/Cmd+click landed. */
export function studioExtensions(onFollow: (pos: number) => boolean): Extension {
  return [
    EditorState.allowMultipleSelections.of(true),
    // Alt+click adds a cursor, Alt+drag selects a column; Ctrl/Cmd+click follows a name.
    EditorView.clickAddsSelectionRange.of((e) => e.altKey),
    rectangularSelection(),
    crosshairCursor(),
    EditorView.domEventHandlers({
      mousedown: (e, view) => {
        if (e.button !== 0 || !(isMac ? e.metaKey : e.ctrlKey) || e.altKey || e.shiftKey) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos === null || !onFollow(pos)) return false;
        e.preventDefault();
        return true;
      },
    }),
    Prec.high(keymap.of([{ key: "Tab", run: takeSuggestion }, ...completionKeymap])),
  ];
}
