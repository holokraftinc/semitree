/**
 * The editor's look, from the site's design tokens (CSS variables in globals.css): same surfaces, borders, brand
 * teal and mono font as the rest of Semitree, in light and dark. No new palette.
 */
import { EditorView } from "@codemirror/view";

export const chipLabEditorTheme = EditorView.theme({
  "&": {
    // Fill the host box exactly, so the editor's own scroller scrolls (and the box around it never does).
    // CodeMirror's base theme pins position: relative, so this is a height, not an absolute inset.
    height: "100%",
    maxHeight: "100%",
    backgroundColor: "rgb(var(--background))",
    color: "rgb(var(--foreground))",
    // 16px on touch screens stops iPhone Safari from zooming when the editor gets focus.
    fontSize: "var(--chip-editor-font, 14px)",
  },
  "&.cm-focused": { outline: "none" },
  // No ligatures: a font that draws "<=" as one "≤" glyph would hide that it is Verilog's non-blocking assignment.
  ".cm-scroller": { fontFamily: "var(--chip-editor-family, var(--font-mono))", lineHeight: "1.6", overscrollBehavior: "contain", fontVariantLigatures: "none", fontFeatureSettings: '"liga" 0, "calt" 0' },
  ".cm-content": { caretColor: "rgb(var(--brand))", paddingBottom: "2rem" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "rgb(var(--brand))", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "rgb(var(--ring) / 0.25)" },
  ".cm-activeLine": { backgroundColor: "rgb(var(--muted) / 0.6)" },
  ".cm-gutters": {
    backgroundColor: "rgb(var(--muted) / 0.5)",
    color: "rgb(var(--muted-foreground))",
    borderRight: "1px solid rgb(var(--border))",
  },
  ".cm-activeLineGutter": { backgroundColor: "rgb(var(--muted))", color: "rgb(var(--foreground))" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 10px", minWidth: "2.5em" },
  ".cm-foldGutter .cm-gutterElement": { padding: "0 4px", cursor: "pointer" },
  ".cm-foldPlaceholder": {
    backgroundColor: "rgb(var(--muted))",
    border: "1px solid rgb(var(--border))",
    color: "rgb(var(--muted-foreground))",
    borderRadius: "4px",
    padding: "0 6px",
  },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "rgb(var(--ring) / 0.3)", outline: "1px solid rgb(var(--ring) / 0.6)" },
  "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: "rgb(var(--danger) / 0.2)" },
  ".cm-searchMatch": { backgroundColor: "rgb(var(--warning) / 0.25)", outline: "1px solid rgb(var(--warning) / 0.5)" },
  ".cm-searchMatch.cm-searchMatch-selected": { backgroundColor: "rgb(var(--ring) / 0.35)" },
  ".cm-selectionMatch": { backgroundColor: "rgb(var(--ring) / 0.15)" },
  // Find/replace panel: site inputs and buttons.
  ".cm-panels": { backgroundColor: "rgb(var(--card))", color: "rgb(var(--card-foreground))" },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid rgb(var(--border))" },
  ".cm-panels.cm-panels-bottom": { borderTop: "1px solid rgb(var(--border))" },
  ".cm-search": { fontFamily: "var(--font-sans)", fontSize: "14px", padding: "8px 10px", display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" },
  ".cm-search br": { display: "none" },
  ".cm-search label": { display: "inline-flex", alignItems: "center", gap: "4px", color: "rgb(var(--muted-foreground))", fontSize: "13px" },
  ".cm-textfield": {
    backgroundColor: "rgb(var(--background))",
    color: "rgb(var(--foreground))",
    border: "1px solid rgb(var(--input))",
    borderRadius: "calc(var(--radius) - 2px)",
    padding: "4px 8px",
    fontSize: "var(--chip-editor-font, 14px)",
    margin: "0",
  },
  ".cm-textfield:focus": { outline: "2px solid rgb(var(--ring))", outlineOffset: "1px" },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "rgb(var(--muted))",
    color: "rgb(var(--foreground))",
    border: "1px solid rgb(var(--border))",
    borderRadius: "calc(var(--radius) - 2px)",
    padding: "4px 10px",
    margin: "0",
    fontSize: "13px",
  },
  ".cm-button:hover": { backgroundColor: "rgb(var(--muted) / 0.7)" },
  ".cm-panel.cm-search [name=close]": { color: "rgb(var(--muted-foreground))", fontSize: "18px", right: "8px", top: "6px" },
  ".cm-tooltip": { backgroundColor: "rgb(var(--card))", border: "1px solid rgb(var(--border))", color: "rgb(var(--card-foreground))" },
});
