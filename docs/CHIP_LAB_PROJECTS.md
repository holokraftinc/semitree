# Chip Lab Phase 7: design storage, version history and share links

Signed-in students can save, reopen, duplicate, rename, delete, export and share their Verilog designs. Every
design has a version history, autosave writes to the account with conflict checks, and a design can be shared
through an **unlisted, read-only link** that works without signing in.

Chip Lab is still behind `NEXT_PUBLIC_CHIP_LAB_ENABLED` (off on the live site). **Ankur must review migration 15 and
its access rules before it is applied to the production Supabase project** (see "Manual tasks").

## Chip Lab home layout

Since 2026-12-16 the Chip Lab home page (`src/components/chip-lab/ChipLabWorkspace.tsx`, `ChipLabHome`) shows, in
order: **Saved designs** (list or empty state, with the New design form beside it on wide screens and below it on
phones), then **Your chip design workspace** (the four tool cards), then the ten starter templates. Only the order
changed: the designs are still loaded once with `listDesigns`. `scripts/e2e/chip-lab-auth.e2e.cjs` and
`scripts/e2e/chip-lab-projects.e2e.cjs` check the order.

## What a student can do

| Action | Where | What happens |
| --- | --- | --- |
| New (optionally from a template) | Chip Lab home | Empty module, or one of the simulator's examples (AND gate, half adder, counter, X/Z). Stores `template_id`. Version 1. |
| Save | Editor toolbar, Ctrl/⌘+S | Writes both files and adds a version to the history. |
| Autosave (on by default, per device) | Checkbox on the design page | Writes to the account ~4 s after typing stops (at least every 30 s while typing). Adds a history entry at most every 10 minutes. |
| Save as… | Design page | Saves what is in the editor now as a new design and opens it; the original stays as last saved. |
| Open… | Design page | Lists the student's designs and opens one. |
| Duplicate | Design page and home list | Server-side copy of the saved design (`Copy of …`), its own history starting at version 1. |
| Rename | Design page and home list | Name and description. |
| Delete | Design page and home list | Deletes the design, its history and its share links (links stop working at once). Asks first. |
| History | Design page | Newest 30 versions; look at any version read-only, download it as a ZIP, or restore it. |
| Export | Design page | Design `.v`, Testbench `.v`, or the whole project (every file and folder, plus a README) as a ZIP. Exports what is in the editor now. |
| Share | Design page | Unlisted read-only link, with chosen parts, optional name, optional expiry. Turn off any time. |

The editor's Phase 2 "Open" button (load a file from the device into a tab) is still there, renamed **Open file** so
it isn't confused with opening a saved design.

## Data model (migration `20261213001500_chip_lab_projects.sql`)

Reuses Phase 1's `chip_lab_designs` (one row per design, owner-only by RLS) rather than adding a parallel table.

**`chip_lab_designs`** (existing) gains:

| Column | Meaning |
| --- | --- |
| `description` | Up to 2,000 characters. Private unless the student includes it in a share link. |
| `template_id` | The template a design started from (`and_gate`, …), or null. |
| `version_number` | Number of the latest history entry (1 when created). Autosaves that don't add an entry leave it. |
| `simulation_summary` | Optional: verdict, check counts, simulated time, when it ran, and a SHA-256 of the two files it ran on. No output, no waveform. Kept only while the code still matches (cleared on the next save after the code changes). |

Already there and reused: `name`, `files` (`{ path: text }`, the Verilog source and the testbench), `top_module`,
`user_id` (owner), `created_at`, `updated_at`, `revision` (bumped on every write; used for conflict checks).
Phase 7 adds `'shared-copy'` to `origin`.

**`chip_lab_design_versions`**: one row per history entry (files, name, description, top module, template,
simulation summary, the design revision it came from, why it exists, optional label). The newest **30 per design**
are kept; older ones are deleted as new ones arrive. Students can read and delete their entries; only the database
functions write them. Reasons: `created`, `save`, `autosave`, `restore`, `before-restore`, `before-overwrite`,
`duplicate`, `shared-copy`.

**`chip_lab_shares`**: one row per link: the SHA-256 **hash** of its token (never the token), the token's last 4
characters (so the owner can tell links apart), which parts were chosen, an optional display name typed by the
owner, a **frozen copy** of exactly the chosen parts, the design version it came from, `expires_at`, `revoked_at`.
At most 10 working links per design and 200 per student.

### Functions

| Function | Who | Does |
| --- | --- | --- |
| `chip_lab_save_design(id, expected_revision, mode, …)` | signed in | Saves only if the design is still at `expected_revision`; otherwise returns `conflict` and writes nothing. Modes: `save` (adds a version), `autosave` (adds one if the last is >10 min old), `overwrite` ("keep my version" after a conflict: first keeps the stored copy as `before-overwrite`). Validates file names and the summary's shape. |
| `chip_lab_rename_design(id, name, description)` | signed in | Rename without a revision check. |
| `chip_lab_restore_version(version_id, expected_revision)` | signed in | Brings back a version's files, top module and summary as a new version; first keeps the current copy (`before-restore`) if it isn't already in the history. Name and description stay. |
| `chip_lab_duplicate_design(id, name)` | signed in | Copies the saved design. |
| `create_chip_lab_share(id, include_testbench, include_description, include_simulation, author_label, expires_in_days)` | signed in | Makes the token (32 random bytes from `gen_random_bytes`, 43 URL-safe characters), stores its hash and the frozen copy, returns the token once. |
| `revoke_chip_lab_share(id)` | signed in | Turns a link off at once. |
| `get_chip_lab_share(token)` | **anyone** | The frozen copy for a working token, or null for a malformed, unknown, turned-off or expired token alike. |
| `chip_lab_copy_shared_design(token, name)` | signed in | The viewer keeps their own copy (`origin = 'shared-copy'`). The owner's design and the share are untouched. |

All are `security definer` with `search_path = ''`, check `auth.uid()` themselves, and give the same answer for
"no such design" and "someone else's design". Internal helpers (`chip_lab_add_version`, `chip_lab_next_version`)
can't be called through the API. `export_my_data()` now includes the history and the share rows.

### Access rules (RLS)

- Visitors (`anon`) have **no** rights on any Chip Lab table. The only thing they can call is `get_chip_lab_share`.
- Students read/write only their own designs (Phase 1 policy), read/delete only their own history entries and
  links, and can't insert or update either directly (no chosen tokens, no forged history).
- Ownership is never trusted from the browser: `user_id` is never sent, and every function checks it again.

## Autosave and conflicts

Every keystroke still goes to the Phase 2 browser draft (IndexedDB). Autosave (`createAutosaver` in
`DesignStorage.ts`) then saves to the account a few seconds after typing stops, one save at a time, retrying with
back-off after a network error. Each save sends the revision the editor is based on.

If another tab or device saved in between, the database answers `conflict` and nothing is written. Autosave stops,
the status says "Not saved · changed on another device or tab", the edits stay in the browser draft, and the page
offers:

- **Keep my version**: saves over it; the other copy is kept in the history (`before-overwrite`).
- **Load the other version**: puts the saved copy in the editor as undoable edits (Undo brings the student's back).
- **Save mine as a new design**: Save As.

A browser draft keeps the revision it was written from (`editor/draft-base.ts`). If the account has a different one when
the draft is restored, the same choices appear at once, and saves keep carrying the draft's own revision, so they are
refused until the student chooses. Drafts from before this (24 December 2026) are compared by `updated_at`.

## Share links

**Decision (Ankur's brief): unlisted, public, read-only links for the beta.**

- **Token**: 32 bytes from the database's CSPRNG (256 bits), base64url, 43 characters. The browser never makes
  tokens. Only the SHA-256 hash is stored, so a database read can't recover working links; the owner copies the link
  once, when it is made, and can make another at any time.
- **Link shape**: `https://semitree.in/chip-lab/shared/#t=<token>`. The token is in the URL **fragment**, which
  browsers never send to the web server or in `Referer`; the page also sets `referrer: no-referrer`. No source code
  or private data goes in a query string anywhere.
- **No login** to view. **Read-only**: the viewer is CodeMirror with `readOnly` and `editable(false)`, the page has no
  save controls, and the database gives visitors nothing that writes (tested straight against the API).
- **Only the chosen parts**: the design code always; testbench, description and last simulation result only if
  ticked; a display name only if typed. The link shows a frozen copy, so later edits don't leak into it. No email,
  user id, username or profile field is ever returned (tested in SQL and in the browser).
- **Revocable** (Turn off) and **optional expiry** (1, 7, 30 or 90 days, or none). Deleting the design deletes its
  links.
- **Not indexed**: the Chip Lab layout and the page set `noindex, nofollow`; `/chip-lab/shared` is classified in
  `SEO_EXCLUDED_ROUTES` and never in the sitemap; the content is loaded by the browser from the fragment, so a crawler
  sees nothing anyway. There is no gallery or search of shared designs.
- **Wording**: the dialog says "Anyone who has this link can view what it shows … it is unlisted … but it is not
  private", and the student must tick "I understand that anyone with the link can view what it shows" before a link
  is made. The shared page says "Anyone with this link can view this design." Links are never called private or
  confidential.

A signed-in viewer can **Keep a copy in my Chip Lab**; signed-out viewers are told to sign in and open the link again
(the fragment isn't carried through sign-in, on purpose).

## Code

| File | What |
| --- | --- |
| `supabase/migrations/20261213001500_chip_lab_projects.sql` | Migration 15. |
| `supabase/tests/009_chip_lab_projects.sql` | 87 database checks (owner, other user, visitor). |
| `supabase/verify/verify_chip_lab_projects.sql` | Catalog checks to run after applying it (also run by `npm run db:test`). |
| `src/features/chip-lab/projects/DesignRepository.ts` | All Supabase calls for designs, versions and shares. |
| `src/features/chip-lab/projects/DesignStorage.ts` | Autosave scheduler, simulation summary, export helpers. |
| `src/features/chip-lab/projects/zip.ts` | Tiny stored-ZIP writer (no dependency). |
| `src/features/chip-lab/projects/DesignList.tsx` | Designs list with Open, Rename, Duplicate, Delete. |
| `src/features/chip-lab/projects/VersionHistory.tsx` | History dialog: preview, download, restore. |
| `src/features/chip-lab/projects/DesignDialogs.tsx`, `Dialog.tsx` | Rename, Save As, confirm; native `<dialog>`. |
| `src/features/chip-lab/sharing/share-token.ts` | Token format, link building/reading, expiry options, wording. |
| `src/features/chip-lab/sharing/ShareDialog.tsx` | Make, copy, list and turn off links. |
| `src/features/chip-lab/sharing/SharedDesignPage.tsx`, `ReadOnlyCode*.tsx` | The public viewer. |
| `src/app/chip-lab/shared/page.tsx` | Route (noindex, no-referrer). The only Chip Lab page outside the sign-in guard. |
| `src/components/chip-lab/ChipLabDesign.tsx`, `ChipLabWorkspace.tsx` | Design page and home, wired to the above. |
| `src/components/chip-lab/editor/VerilogEditor.tsx` | `onSave(files, mode)`, `autosave`, `controllerRef`, `onSimulationResult`, conflict status. |

**Simulator (PR #17)**: this branch merges #17's branch (one trivial conflict in `VerilogEditor.tsx`: both panels kept)
so the simulation summary works end to end. `SimulatePanel` gained an optional `onResult` prop. Without a simulator
the summary is simply never set; everything else works.

## Tests

- `npm run db:test`: migrations, verify scripts, and all SQL tests (009 adds 87 checks).
- `npx vitest run src/features/chip-lab/projects`: 18 unit tests (tokens, links, ZIP, summary, autosave timing).
- `npm run build:accounts-e2e && npm run e2e:chip-lab-projects` (26 checks; `ONLY=<regex>`, `SHOTS_DIR=<dir>`):
  save and reopen, autosave, simulation summary kept and cleared, conflicts (both choices), rename, restore, export,
  Save As, duplicate and rename from the list, Open…, share dialog wording, logged-out viewer (read-only, chosen parts
  only, no email or id in the page or responses, noindex, no-referrer), API writes refused for visitors, ZIP from the
  shared page, another student gets "not found" for the private design, signed-in viewer keeps a copy without
  touching the original, revoke, bad tokens, sitemap, delete, and Pixel 7 + iPhone 14 emulation.
- `e2e:chip-lab-editor` now turns autosave off (its "no server writes while typing" check is about drafts).

## Manual tasks (Ankur)

1. **Review migration 15 and its policies before production** (`supabase/migrations/20261213001500_chip_lab_projects.sql`):
   especially `get_chip_lab_share` (the one function visitors can call), the `security definer` functions, and the
   30-version / 10-link / 200-link limits.
2. Apply it in the Supabase SQL Editor (copy in `/mnt/project-files/chip-lab-phase-7/sql/24_chip_lab_projects.sql`),
   then run `25_verify_chip_lab_projects.sql`: every row must say OK. Phase 1's migration 14 must be applied first.
3. On a real phone and laptop: save, autosave, a two-tab conflict, share a link, open it in a private window, turn it
   off. The browser tests use Chromium's device emulation, not real Safari.
4. Decide later whether owners should be able to re-copy an existing link (that would mean storing tokens, not
   hashes) and whether to add "update this link to the latest version".
