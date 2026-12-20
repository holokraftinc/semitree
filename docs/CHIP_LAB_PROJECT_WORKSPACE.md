# Chip Lab project workspace

Phase 5 of the Chip Lab design and verification environment (2026-12-20). Each saved design now has a **project
page** (`/chip-lab/project/#id=<design id>`, the **Project** button on a design or in the saved-designs list) that
gathers its specifications, files, results, traceability and exports in one place.

A "project" is one existing `chip_lab_designs` row. It already owns the files, saved versions, runs, waveforms,
coverage and Git link, so no separate projects table was added. Everything below is added by migration
`20261220002200_chip_lab_project_workspace.sql` (needs migration 21, the Git one, first).

## Tabs

| Tab | What it shows and does |
|---|---|
| Overview | Name, description, created and modified dates, owner, linked repository and branch, latest saved version, the latest compile, simulation and verification results, a coverage summary per category (never one combined number), and recent activity. |
| Specifications | Create a written spec or upload PDF, Markdown, text or Word (.docx). Folder, status (draft, in review, approved, obsolete), every edit is a new immutable version with its SHA-256, history with a diff between versions, links to design files and testbenches. |
| Files | The project's HDL sources, headers, testbenches and includes (upload, edit, rename, delete, download one or all as a .zip), plus documents and generated outputs kept in private storage. Compare any two saved versions file by file. |
| Results | Every run with the saved version, Git commit and testbench that produced it; filter by kind, testbench, outcome and version; compare two runs; open the waveform; keep a run as evidence; make a verification report. |
| Traceability | Spec → design files → saved version → testbench → simulation → assertions → coverage → report, one row per spec, with what is missing. |
| Exports | Compilation, simulation, verification, coverage and traceability reports and project metadata as PDF, CSV, JSON or text, and selected design files as a .zip. |

The home page has a **Trash** section: restore, or delete forever.

## Honesty rules built in

- **A passing simulation never verifies a specification.** Traceability states per spec are "No evidence" (no
  linked testbench), "Not run", "Failing", "Incomplete", "Passing, not reviewed" and "Reviewed"; the strongest
  automatic state is only *Passing, not reviewed*, and "Reviewed" means a reviewer accepted the recorded evidence in
  a report. Every verification report carries the fixed sentence "...do not show that a
  specification is fully verified." A reviewer's judgement is limited to *not reviewed*, *evidence missing*,
  *partly covered* or *reviewer accepts*, and is shown as the reviewer's opinion.
- Coverage stays per category (toggle, assertion); categories the browser engine can't measure are shown as
  "not available", as in Phase 3.
- Pass/fail totals come only from recorded run results and assertion counters. Nothing is estimated.

## Uploaded files: never executed

- Allowed types are checked by extension, by the file's first bytes (a PDF must start `%PDF-`, a .docx must be a
  ZIP, text must be valid UTF-8 without NUL bytes), by the bucket's MIME list and again in SQL. 10 MB per file;
  200 files and 200 MB of documents per project.
- **PDF:** text is read in the browser in a separate worker using PDF.js (`pdfjs-dist` 6.5.438, Apache-2.0, pinned).
  Only `getTextContent` is called; scripts, forms and attachments are never run. The worker is terminated after
  30 seconds; at most 500 pages and 500,000 characters. Password-protected or unreadable PDFs are kept as files
  with "No text could be taken".
- **Word (.docx):** Semitree's own reader opens only `word/document.xml` (ZIP read with the browser's
  `DecompressionStream`, at most 2,000 parts and 30 MB unpacked) and pulls the text with a tokenizer. No DTDs or
  entities are expanded, no macros, no external links are followed.
- Old Word (.doc), RTF and anything else are refused.
- Text taken from a file is stored as a spec version and shown as plain text (React escapes it). The original file
  stays downloadable.

## Storage and permissions

- Bucket `chip-lab-documents`: **private**, 10 MB, MIME allow-list. Object names must be
  `<user id>/<design id>/<random uuid>`; the storage policies check that the design is the caller's and not in the
  trash. Files are read with the signed-in session (no public URLs, no long-lived signed links).
- New tables, all with RLS (owner reads only; writes go through checked `security definer` functions):
  `chip_lab_specs`, `chip_lab_spec_versions` (immutable), `chip_lab_spec_links`, `chip_lab_artifacts`,
  `chip_lab_verification_reports`. `chip_lab_designs.deleted_at` (trash) and `chip_lab_runs.kept` (evidence) are new
  columns.
- Functions check ownership and refuse a trashed project. Rate limits per hour: 120 specs, 300 spec versions,
  300 documents, 60 reports; row caps per user 2,000 / 4,000 / 2,000.
- Concurrent edits: adding a spec version passes the version you edited; if someone saved since, it is refused
  ("Your text was not saved over it") instead of overwriting.

## Deletion keeps the evidence

- **Delete** moves a project to the trash. It disappears from the list, its share link stops working, and nothing
  can be changed, but everything is still there. **Restore** brings it back.
- **Delete forever** needs the project's name typed. It removes the project, its versions, specs, documents, runs,
  logs and waveforms. **Verification reports are kept by default** ("Keep its verification reports", ticked): they
  hold a frozen copy of their evidence and stay readable from the Trash section ("Verification reports kept from deleted projects").
- Runs cited by a report are marked *kept* and are skipped when old runs are pruned (newest 100). At most 20 kept
  runs per project.
- Deleting never touches the GitHub repository or the GitHub App installation, only the project's link row.

## Tests

- `supabase/tests/016_chip_lab_project_workspace.sql` (in `npm run db:test`): specs and versions, conflicts,
  immutability, uploads checked against storage metadata, refused types and names, links, documents, report snapshot
  and statement, kept runs surviving the prune, activity, another student refused everywhere, visitors refused,
  private bucket, trash, share link off in the trash, restore, delete forever with and without reports, GitHub
  installation untouched, data export. `supabase/verify/verify_chip_lab_project_workspace.sql` checks the installed
  objects.
- `src/features/chip-lab/project-workspace/project-workspace.test.ts`: file checks, .docx reading, CSV formula
  guard, PDF writer, traceability states.
- `npm run e2e:chip-lab-project-workspace` (16 checks): create a project, upload PDF, Markdown and Word specs, edit and
  link them, upload, edit, rename and delete HDL files, documents, run testbenches, results history and comparison,
  reports in every format, compare revisions, activity, another student refused, trash, restore, delete forever.

## Setting it up on the hosted database

Run `9_chip_lab_project_workspace.sql` then `10_verify_chip_lab_project_workspace.sql` in the Supabase SQL Editor
(copies of the migration and verify script), after file 7 (Git). `0_check_what_is_installed.sql` shows what is
already there. No new secrets or flags; the page is part of Chip Lab and appears once deployed.

## Limits

- Word files: text only (no tables layout, images, tracked changes). PDFs: text only, no OCR for scanned pages.
- Reports are generated in the browser; PDF reports use the standard Helvetica and Courier fonts, so characters
  outside Western European text are replaced with "?" in PDF (CSV, JSON and text keep them).
- "Compare revisions" compares saved versions. Comparing Git commits is done in Source control.
