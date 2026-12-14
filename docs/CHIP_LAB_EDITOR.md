# Chip Lab Verilog editor (Phase 2)

The editor on `/chip-lab/design/?id=…`. It sits inside the signed-in Chip Lab guard from Phase 1 and replaces the
plain text box. It is not a desktop IDE: no autocomplete, no linting, no extra panels.

## Where things are

`src/components/chip-lab/editor/`

| File | What it does |
| --- | --- |
| `ChipLabEditor.tsx` | `next/dynamic` wrapper: CodeMirror loads only on a design page (about 68 KB gzipped, two chunks). |
| `VerilogEditor.tsx` | The editor: Design and Testbench tabs, toolbar actions, drafts, mobile keyboard mode. |
| `EditorToolbar.tsx` | New, Open, Save, Undo, Redo, Format, Reset, plus Find and Download. Site `Button`s. |
| `MobileSymbolBar.tsx` | `; [ ] { } <= = & \| ~ ^ ( )` and Tab. Taps never take focus from the editor. |
| `verilog-language.ts` | Verilog/SystemVerilog (and VHDL) colouring, indentation, begin/end and module/endmodule folding. |
| `format.ts` | Format: re-indent and trim trailing spaces only. |
| `editor-storage.ts` | IndexedDB drafts with a debounced, ordered writer. |
| `design-files.ts` | Maps a saved design's `{path: text}` files to the two tabs and back. |
| `starter-templates.ts` | Starter files (with comments) and blank skeletons. |
| `editor-theme.ts` | Look of the editor, from the site's CSS variables (light and dark). No new palette. |
| `useVisualViewport.ts` | Tracks the on-screen keyboard through `window.visualViewport`. |

## Behaviour worth knowing

- **Drafts are browser-only.** Every edit is written to IndexedDB (`semitree-chip-lab-editor`) 700 ms after typing
  stops, and at once when the tab is hidden or closed. Nothing is sent to a server until the user presses Save.
  Keys are `<user id>:<design id>`, so two accounts on one browser never share a draft.
- **Status** next to the tabs: "Saved to your account", "Unsaved · draft kept in this browser", "Saving…", or
  "Unsaved · couldn't keep a browser draft" (private mode or storage off).
- **Restore.** After a refresh or accidental close the draft comes back with a notice and a Discard draft button.
  If the design was saved again elsewhere since the draft began, the notice says so; Save then replaces that version.
- **Save** writes both files in one request (`saveDesign`, Phase 1), keeping any other files of the design. It uses
  the Phase 1 stale-write check. Ctrl/Cmd+S works.
- **Tabs** each keep their own text, cursor and Undo history.
- **New, Open, Reset, Format, Discard draft** are each one Undo step and never merge with typing.
- **Format never changes code.** It shows how many lines it will re-indent, waits for Apply, changes only leading
  and trailing whitespace, and refuses (changes nothing) if a plan would touch any other character.
- **Phones.** 16 px text (stops iPhone Safari zooming on focus), line wrapping, symbol bar. While the keyboard is open the
  editor is pinned to the visible area (`visualViewport`), so the active line and the symbol bar sit above the
  keyboard; a Done button closes the keyboard.

## Dependencies (all MIT, pinned)

`@codemirror/state 6.7.6`, `view 6.44.3`, `commands 6.11.2`, `language 6.13.1`, `search 6.7.3`,
`legacy-modes 6.5.5`, `@lezer/highlight 1.2.5`. Transitive: `@lezer/common`, `@lezer/lr`, `style-mod`, `w3c-keyname`,
`crelt`, `@codemirror/streamparser`: all MIT (checked from each package's `license` field).
Not added: autocomplete, lint, language-server, collaboration, minimap, Vim mode.

## Tests

- `npx vitest run src/components/chip-lab` — format, folding, file mapping, draft saver.
- `npm run build:accounts-e2e && npm run e2e:chip-lab-editor` — 24 browser checks: laptop (100-line edit, colours,
  line numbers, undo/redo, find/replace, folding, Format, Open/Download, tabs, refresh restore, per-user drafts, no
  server write while autosaving, CodeMirror absent from public pages) and iPhone 13 and Pixel 7 viewports (symbol
  bar inserts at the cursor and keeps focus, keyboard mode keeps the active line and bar visible).
  The keyboard is **simulated** (a fake `visualViewport`), so it checks our layout logic, not real keyboards.

## Manual checks on real devices (needs a person)

Run on `/chip-lab/design/?id=…` while signed in, on **Android Chrome** and **iPhone Safari**:

1. Tap into the editor: keyboard opens, the editor pins above it, the symbol bar sits right above the keyboard.
2. Type 30+ lines: the line you are typing stays visible above the symbol bar.
3. Tap each symbol: it lands at the cursor, the keyboard stays open, the caret doesn't jump.
4. Tap `<=`: it shows as two characters, not a single `≤`.
5. Select a word, tap `(`: the word is replaced by `(` (CodeMirror's standard behaviour).
6. Tap Done: keyboard closes and the toolbar returns.
7. Rotate the phone with the keyboard open.
8. Switch Design / Testbench: text and undo history are kept.
9. Type, swipe the browser away or close the tab, reopen the design: the draft is restored.
10. Safari private tab: you should see the "won't keep drafts" notice, and Save still works.
11. Long-press a word, use the platform's paste/select handles: no page zoom on focus.
12. Dark mode: colours stay readable.
