# Chip Lab multi-file projects

A Chip Lab design is a project: any number of files in folders (64 at most), with settings. This page covers creating,
importing, organising and saving projects. Compiling, runs and logs are in `CHIP_LAB_WORKSPACE.md`.

## Where a project is stored

No table, bucket, policy or migration was added. One project is one `chip_lab_designs` row:

| What | Where |
| --- | --- |
| Name, description, owner, language, created and saved dates | Columns of the row. `user_id` defaults to the signed-in user; the page never sends it. |
| Every file with its folder path | `files` (jsonb, `{ "rtl/alu.sv": "<text>" }`) |
| Project type, top module, include folders, left-out files, empty folders, macros, run settings | `chiplab.project.json`, one more entry in `files`, so versions, duplicates, shares, Git and ZIP exports carry it |
| Earlier versions (newest 30) | `chip_lab_design_versions` |
| Run records and logs | `chip_lab_runs`, private bucket `chip-lab-logs` |
| Unsaved work | A draft in the browser's IndexedDB. The account's copy is the source of truth. |

Access is the existing Row Level Security: owners only, plus read-only share links the owner makes and can revoke.
A save goes through `chip_lab_save_design` with the revision it started from, and all files are saved together, so a
project is never half saved. Designs saved before this change open as they are; opening one doesn't rewrite it.

## Creating and importing

The New design form asks for a name, project type (Verilog, SystemVerilog or mixed), primary language, a starting
point (empty module, blank project with folders, or a starter template), an optional top module and a description.

**Import a ZIP or files** (home page) makes a new project; **Upload** (explorer) adds to the open one. Both show every
file first: added, name in use (keep both, replace or skip), or left out with the reason. Nothing changes until the
learner accepts. Rules (`workspace/project-import.ts`, limits in `IMPORT_LIMITS`):

* Accepted: `.v .vh .sv .svh .txt .md .json .tcl`, and `.vhd .vhdl` (edit only). `.tcl` is text; nothing is ever run.
* The contents must be UTF-8 text without NUL bytes or a known binary signature, whatever the name says.
* Absolute paths, drive letters and `..` are refused, not rewritten. Other characters become `_`.
* Two entries with the same path (ignoring case): the first is used, the second is reported.
* 500,000 characters a file, 64 files and 1,000,000 bytes a project, 10 MB a ZIP. Unpacking stops at the limit even if
  the archive claims a smaller size.

Export (toolbar, "Whole project as a ZIP") writes every file at its path plus a README. Importing that ZIP gives the
same files, folders and settings.

## Top module

* Chosen from the modules found in the files, or typed. The name is used as given: if it doesn't exist, the compile
  fails and says so. (Before, another module was silently compiled instead and reported as a success.)
* Automatic: the module no other design module instantiates. The design row's `top_module` is preferred if it is still
  such a module. (Before: the first module in file-name order.)
* "Found by reading the files" and "compiled as the top" are shown separately; only a successful compile gives the
  second.

## Project checks

Read from the text, shown in the settings panel, and never a substitute for compiling: missing top or testbench top,
a module declared twice (with files and lines), include files that share a name (and which one is used), settings that
name something missing, several possible tops. "Leave out of compile" on a file is the project-level source selection.

Renaming or moving keeps tabs, undo history and settings. If a move would break an `` `include `` that worked, the
file's new folder is added to the include folders and the page says so. Deleting first lists what uses the file.

`projectChecks`, `rootModules`, `includesOf` and `resolveInclude` in `project-build.ts` are the starting point for
dependency analysis.

## Saving

* Autosave (on by default), Save, and conflict handling are as before.
* A save that fails says so, keeps the draft, and is tried again: with growing pauses, and at once when the browser is
  back online.
* If the connection drops after the account stored a save but before the answer came, the next save recognises that
  copy as its own instead of reporting a conflict.
* Closing or reloading with unsaved work: the browser asks. Following a link: saved first; asked only if that fails or
  autosave is off.

## Limits

* No per-file dates; the version history shows what changed when.
* The checks are text-based: a module made by a macro isn't found by them (the compiler does find it).
* One top module at a time. VHDL can be kept but not compiled.
* Live editing by several people at once isn't supported; the second save is refused and the learner chooses.

## Tests

* `workspace/multi-file.test.ts`: 17 tests (top module and duplicates on the real engine, moves, deletes, imports, ZIP
  safety).
* `npm run e2e:chip-lab-multi-file` (after `npm run build:accounts-e2e`): the 18 scenarios in the browser against the
  real migrations and RLS, including a second user, a second session and a connection lost during a save.
