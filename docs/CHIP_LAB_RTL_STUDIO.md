# Chip Lab RTL Studio (Core Engineering Platform, Phase 2)

RTL Studio is the project workspace on `/chip-lab/design/?id=…`: the multi-file project of Phase 1
([CHIP_LAB_MULTI_FILE_PROJECTS.md](CHIP_LAB_MULTI_FILE_PROJECTS.md)) with a full engineering layout, a stronger editor and
navigation across files. It is not a second editor or a second kind of project: files are still one `chip_lab_designs` row,
saved through `chip_lab_save_design`, and there is no database change.

## Decisions

**The existing editor was kept and extended.** It already handled the project's largest files, touch and screen readers, the
site's design tokens and error marks, and it has separate Verilog and SystemVerilog modes. Replacing it would have meant a much
larger download and rebuilding those. One package from the same family was added, for suggestions and snippets
(`@codemirror/autocomplete` 6.20.4, MIT, credited on `/chip-lab/licences/`).

**Compile and Run testbench stay on.** The brief asks for them to be shown as not available until Phases 3 and 4, and also not to
remove existing functions. Both already work with the real engines, so they work from the new toolbar. Nothing was added to either
engine in this phase.

## Layout

| Part | What it has | Code |
| --- | --- | --- |
| Toolbar | Project, Save and save state, source control, Compile, Run testbench, Stop; file, language mode, top module and whether it compiled; panel, settings, preferences and full-window buttons | `StudioToolbar.tsx` |
| Left | Files (the Phase 1 explorer) and Search | `ProjectExplorer.tsx`, `StudioPanels.tsx` |
| Centre | Tabs and the editor | `HdlWorkspace.tsx`, `studio-editor.ts` |
| Bottom | Engineering console: problems, compile output, simulation output, report, waveforms, coverage, run history. Only real results | `WorkspaceOutput.tsx` |
| Right | Project (details, checks, compile and simulation settings), Outline, Editor (preferences, shortcuts) | `WorkspaceInspector.tsx`, `StudioPanels.tsx` |

Panels are resized with the mouse or the arrow keys and closed from the toolbar. While a divider moves only a CSS variable changes.
Below 1024 px (tablets in portrait, phones) the editor has the full width, and Files and Details open one at a time.

Preferences (font, tab size, wrap, editor colours, suggestions, autosave pause, panel sizes) and the list of open files are kept in the
browser's local storage. Paths only; no file contents. Unsaved text is in the browser draft (IndexedDB), as before.

## Reading the code: `hdl-index.ts`

A scan of the text, one file at a time and cached, that finds modules, interfaces, packages, programs and classes with their ports,
parameters, signals, types, functions, tasks and instances, plus `` `include `` and `` `define `` lines. Suggestions, the outline, tooltips, Go to
declaration (F12 or Ctrl+click) and Find uses (Shift+F12) all come from it. When it can't tell, it says why instead of guessing.

### Not supported

RTL Studio has no language server, and doesn't claim one. In particular:

- **No elaboration.** Parameter values, generate loops and widths aren't worked out. Compile has the last word.
- **`` `ifdef ``**: both branches are read, whichever the compiler would use.
- **Macros**: names made by a macro, and the text inside a `` `define ``, aren't read.
- **Names after a dot** other than ports and parameters in an instance: `dut.u1.count`, struct members and class members aren't followed.
- **Names local to a function or task** aren't followed. A name declared again in an inner `begin … end` or generate block isn't told apart from the
  module's own name.
- **Wildcard and implicit connections** (`.*`, `.clk`): `.clk` counts as the port, not as the signal it also connects.
- **Checking while typing**: none. Errors are marked by Compile.
- **Rename a signal everywhere**: not offered. Find uses, or find and replace in a file, are the ways to do it.
- **Search across files** finds plain text (500 places at most). Replace works in one file at a time.
- **Format** changes indentation and trailing spaces only.
- VHDL files have colours and folding, no navigation.

A language server (for example one compiled to run in a worker) could be added later behind the same functions: `findDeclaration`,
`findReferences` and `suggestionsAt`.

## Languages

`.v` and `.vh` use Verilog-2005 and `.sv` and `.svh` use SystemVerilog; the toolbar and the status bar say which. SystemVerilog-only words are not keywords in a
Verilog file and aren't suggested there. In SystemVerilog, `assert property (…)`, `disable fork`, `virtual interface` and `typedef class` no longer start an indented
block.

## Snippets

Twelve (`hdl-snippets.ts`), in a Verilog and a SystemVerilog form; packages and interfaces exist only in SystemVerilog. `rtl-studio.test.ts` compiles every one with the
real engine, as inserted, and checks that Format would leave it as it is. The ten starter templates are separate and unchanged; New file can start from a copy of any of them.

## Saving

- Autosave waits for the chosen pause (2, 4, 10 or 30 seconds), or saves after 30 seconds of steady typing.
- Closing a tab with unsaved changes asks: save and close, close and keep the changes, or discard them.
- On coming back to the window (at most every 30 seconds) the account is asked for a newer copy. It is loaded if nothing here is unsaved. If something is,
  the page shows the conflict choices. A save never replaces a newer copy.

## Tests

- `rtl-studio.test.ts`: index, navigation, suggestions, search, preferences, modes, snippets.
- `npm run e2e:chip-lab-rtl-studio`: the brief's 18 scenarios, navigation, panels, a second session, tablets and speed (`PERF_JSON=<file>` keeps the numbers).
