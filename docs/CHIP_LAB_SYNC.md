# One project on the website and on the Mac: synchronization

How Chip Lab on the website and Semitree Chip Lab for macOS work on the same projects in the same Semitree account, without
overwriting each other. Both use the existing Supabase project, its sign-in and its users. There is no second database and no second identity.

Nothing here has been run on the production database. [Section 9](#9-setting-it-up-in-production) is the list of what Ankur does.

1. [Synchronization protocol](#1-synchronization-protocol)
2. [Migration scripts](#2-migration-scripts)
3. [Storage](#3-storage)
4. [Access rules and database functions](#4-access-rules-and-database-functions)
5. [Changes in the website](#5-changes-in-the-website)
6. [Test evidence](#6-test-evidence)
7. [Projects from before: migration results](#7-projects-from-before-migration-results)
8. [Undoing it](#8-undoing-it)
9. [Setting it up in production](#9-setting-it-up-in-production)
10. [Known limits and open decisions](#10-known-limits-and-open-decisions)

## 1. Synchronization protocol

### What was there, and why it was extended and not replaced

| Existing | What it does | Kept? |
| --- | --- | --- |
| `chip_lab_designs` | One row per project: name, settings, the current text of all files (`files`, up to 64 files and about 1 MB), and `revision`, which goes up with each change | Yes. The row **is** the project, and its id is the project id everywhere |
| `chip_lab_design_versions` | Up to 30 whole copies the person can restore | Yes, unchanged |
| `chip_lab_save_design` and others | Save only if the revision is still the expected one | Yes. Pages that are still open go on using them |
| `chip_lab_runs`, shares, specifications, reports | Refer to the project's id | Yes, links stay valid |
| Buckets for logs, waveforms, inputs, documents | Private, under the user's id | Yes |

The expected revision already protected a whole project. Two things were missing for a second device. Files had only names, so a rename
looked like a deletion and a new file. And a conflict was about the whole project, so work on two different files could not be
put together. Migration 25 adds file identity, file revisions, manifests, devices and operations **beside** the row.

### Identities

| Thing | Id | Made by |
| --- | --- | --- |
| Project | `chip_lab_designs.id` | The device that makes it. The same on every device |
| File | `chip_lab_files.id` | The device that adds it. A rename or a deletion doesn't change it |
| File revision | `chip_lab_file_revisions.id` | The device that changes the file |
| Project revision | `revision` (1, 2, 3…) and `chip_lab_manifests.id` | The database |
| Installation | `chip_lab_devices.id` with the account | The browser or the Mac app, once. The same browser under two accounts is two devices |
| Operation | `chip_lab_sync_operations.id` | The device, before it sends the request |
| Compile and simulation runs | `chip_lab_runs.id` | As before, now with `tree_sha256` and `manifest_id` |

File names are never an identity. Times are recorded for people to read, and nothing is decided by them.

### Revisions and manifests

A **file revision** is never edited. It holds the file id, project id, parent revision, SHA-256 of the bytes, size, path at that revision, time,
user, device, client (`web`, `macos`, `other`), the operation, and an optional Git commit. `path_changed` and `content_changed` tell a rename from
an edit.

A **manifest** is one project revision: the exact file revisions, name, description, language, top module, and `tree_sha256`. Folders, include
directories, macros, parameters and simulation settings are in the project's own `chiplab.project.json`, which is one of the files, so they are
versioned with the rest. `chip_lab_sync_manifest` also returns that file parsed.

`tree_sha256` is the SHA-256 of `<path>\n<sha256>\n` for every live file, in byte order of the paths. A run keeps the hash of the tree it ran on.
The database links it to a manifest only if a saved revision has that very tree.

### Committing

1. The device hashes each changed file.
2. A large file is uploaded to a path that is never reused (section 3). Text goes in the request.
3. The device writes down the operation id and the exact request, then calls `chip_lab_sync_commit` with the revision it started from.
4. In one transaction the database checks who is asking, that the device is theirs, that the project is at the expected revision, that each file
   is at its expected revision, and the hashes of all text. Then it writes the files, their revisions, the manifest, the project row and the operation.
5. The device marks the project as synchronized only after the answer.

If the project has moved on, nothing is written:

```json
{ "status": "conflict", "code": "stale_base", "base_revision": 7, "revision": 9, "manifest_id": "…",
  "changes": [{ "file_id": "…", "revision_id": "…", "path": "rtl/top.sv", "sha256": "…", "deleted": false, "previous": { "revision_id": "…" } }] }
```

`stale_file` is the same for a request that names the right project revision and a wrong file revision.

### Conflicts

The device compares three states: what both had, its own, and the account's. The website's rules are in `src/features/chip-lab/sync/merge.ts`, the Mac's
in `desktop/src-tauri/src/sync/merge.rs`. Both are tested with the same 21 cases in `merge-cases.json`.

| Here | There | Result |
| --- | --- | --- |
| Changed A | Changed B | Both, without asking |
| Changed | Renamed | One file with the new name and the new text |
| Changed A | Changed A differently | Conflict. Nobody's lines are mixed and no date decides |
| Changed | Deleted | Conflict. The edit stays |
| Deleted | Changed | Conflict |
| Renamed to X | Renamed to Y | Conflict |
| New file X | Another new file X | Conflict |

Until the person chooses, both copies stay as they are. On the website the text stays in the editor. On the Mac the choice is made per file: this Mac's, the
account's, or both side by side. The copy that wasn't chosen can still be found: in the account's file revisions, and in the version history.

### Deleting and renaming

A deleted file stays in `chip_lab_files` with `deleted_at`, and gets a revision with `change = 'deleted'` that names the revision it was deleted from,
the user, device and time. Choosing "keep mine" afterwards brings the same file id back (`restored`). A project moved to the trash is a revision too. Deleting a project
forever removes its history, as it did before; a Mac that has a copy keeps it and says so.

### The service

All are database functions called through Supabase's API with the person's own session. Types: `src/features/chip-lab/sync/contract.ts` and `desktop/src-tauri/src/sync/api.rs`.

| Need | Call |
| --- | --- |
| Register an installation | `chip_lab_sync_register_device(p_device, p_platform, p_name, p_app_version)` |
| Make a project with its files | `chip_lab_sync_create(p_operation, p_device, p_id, p_project, p_files)` |
| Project manifest, now or at a revision | `chip_lab_sync_manifest(p_project, p_revision)` |
| Changes since a revision | `chip_lab_sync_changes(p_project, p_since)` |
| Download file revisions | `chip_lab_sync_download(p_project, p_revisions)`, 64 files or 4 MB at a time. Large files come from Storage |
| Upload large content | Supabase Storage, resumable (TUS), bucket `chip-lab-sources` |
| Commit files, rename, delete, settings, trash, restore a version | `chip_lab_sync_commit(p_operation, p_device, p_project, p_base_revision, p_changes, p_settings)` |
| Resolve a conflict | The same commit, from the revision the person saw. If it moved again, they are asked again |
| What changed in all projects | `chip_lab_sync_reconcile(p_known)` with `{ project: revision }` |
| Confirm how far a device is | `chip_lab_sync_ack(p_device, p_project, p_revision)` |
| Was my operation carried out? | `chip_lab_sync_operation(p_operation)` |
| Versions, results | The existing tables `chip_lab_design_versions` and `chip_lab_runs`, readable by their owner |

Each change in `p_changes` has `file_id`, `revision_id` (new, chosen by the device) and `base_revision_id` (null for a new file), and one of:

```json
{ "op": "put", "path": "rtl/top.sv", "sha256": "…", "content": "module top; …" }
{ "op": "put", "path": "rtl/rom.sv", "sha256": "…", "bytes": 1400000, "storage_path": "<user>/<project>/<file>/<revision>" }
{ "op": "rename", "path": "rtl/core.sv" }
{ "op": "delete" }
```

For developers of a client:

- After a commit with `restore_version` the answer's `files` is empty, because the database chose the files. Read the manifest.
- `chip_lab_sync_create` takes text only. A project with large files is made first, and they follow in a commit.
- The database computes the hash of text itself. It **can't** hash a stored object, only check that it exists with the stated size. A client must check the
  SHA-256 of what it downloads. The Mac app does.

| Code | Meaning | What a client does |
| --- | --- | --- |
| `not_found` | No such project for this person | Stop. The local copy stays |
| `not_synced` | A student's working copy for a course or an examination | The website saves it with the older functions. The Mac app never lists it |
| `project_deleted` | In the trash | Read the manifest, then ask |
| `project_exists`, `id_taken` | That id is used | Read the manifest and compare |
| `unknown_device`, `device_mismatch` | Not registered, or as another kind | Register, send again |
| `operation_mismatch` | That operation id was used for something else | A mistake in the client |
| `revision_unknown` | The base was thinned out | Compare with the present copy |
| `invalid_change`, `invalid_path`, `path_taken`, `hash_mismatch` | The request is wrong | Don't repeat it |
| `content_missing` | The upload isn't there | Upload again |
| `limit_exceeded`, `rate_limited` | Too large, or over 1,500 commits in an hour | Say so; wait |

### Interruptions

| What happens | What makes it safe |
| --- | --- |
| The request is lost | The same operation is sent again |
| It was carried out and the answer is lost | The same operation answers with the first result and `replayed: true`. No second revision |
| Sent twice at once | The database lets one through at a time per operation id |
| Upload breaks off | It goes on from the last byte the service has, also after the app was restarted |
| The upload address expired (24 hours) | It starts again, to the same path |
| Upload finished, commit refused | The object is named by nothing and can be removed after a day |
| Session expires in the middle | Renewed once, and the same request sent again |
| The app or page is closed | The Mac keeps the pending request in its database; the page keeps its draft |

### Notices

The database sends `{ project_id, revision, device_id }` to the private channel `chip-lab:<user id>`. It has no name, path or code. A notice only says when to look.
After connecting, reconnecting or starting, a client compares revisions with `chip_lab_sync_reconcile`. The Mac also looks once a minute. A missed notice loses time, never data.

### On the Mac

A project is sent only after the person turns Sync on for it, or copies it from the account. Until then nothing leaves the Mac. Pause keeps both copies and remembers where
they last agreed. The website's results can be read on the Mac. The Mac's own results stay there (section 10). Tokens stay in the native part, as in
[CHIP_LAB_MAC_ACCOUNTS.md](CHIP_LAB_MAC_ACCOUNTS.md). The Mac's queue, long offline times, the conflict screen and storage are in [CHIP_LAB_MAC_SYNC.md](CHIP_LAB_MAC_SYNC.md).

## 2. Migration scripts

| File | What |
| --- | --- |
| `supabase/migrations/20261227002500_chip_lab_sync.sql` | Everything above. Needs migration 24. Safe to run twice |
| `supabase/verify/verify_chip_lab_sync.sql` | Read-only. Each row should say OK |
| `supabase/rollback/20261227002500_chip_lab_sync_rollback.sql` | Section 8 |
| `supabase/tests/020_chip_lab_sync.sql` | The checks of rules, conflicts and isolation |

The Mac's own database gets its new tables by itself when the app starts (`desktop/src-tauri/src/schema.rs`), after a copy of the file is made.

## 3. Storage

Text stays in the database: in the project's row as before, and once per content and project in `chip_lab_file_contents`. This keeps a text commit in one transaction.

Files that don't fit the website's editor limits go to the private bucket `chip-lab-sources`:

- Path `<user id>/<project id>/<file id>/<revision id>`, so no upload replaces another. There is no update rule at all.
- 10 MB a file, `application/octet-stream`, 128 files in a project. It counts towards the account's 500 MB.
- Uploads are resumable, in parts of 6 MB, as [Supabase asks](https://supabase.com/docs/guides/storage/uploads/resumable-uploads).
- An object can be deleted only by its owner, and only while no revision names it.

**Saving never deletes an earlier revision.** `private.chip_lab_sync_cleanup(p_days, p_apply)` thins out old history, and only an administrator can run it in the SQL Editor.
Without `p_apply` it only counts. It never takes the newest state, anything a version, run or report refers to, or a state a device last confirmed, and nothing
younger than 30 days.

## 4. Access rules and database functions

- All seven new tables have Row Level Security, one rule each (the owner reads), and no right to write for anyone. Only the functions and the trigger write.
- The functions take the user from the session (`auth.uid()`). None takes a user id. Another person's project answers `not_found`, the same as one that doesn't exist.
- A device id belongs to the account that registered it. Naming someone else's gives `unknown_device`.
- An operation can be asked about only by the account that made it.
- The trigger `zz_sync_record` records **every** change of a project row, so an older page, or a client that writes the table directly, is in the history too, as `other` or `web`.
- Notices can be received only on one's own channel (rule on `realtime.messages`).
- Visitors can call none of it. Helpers in the schema `private` can't be called from outside.
- No Edge Function was needed. The service-role key is in neither client. The public key both use is the one every visitor of the website gets.

The device id says which installation made a change. It isn't proof: a person can register any id in their own account. It never gives access to anything.

## 5. Changes in the website

`src/features/chip-lab/platform/cloud-store.ts` sends all of these through one client (`sync/sync-client.ts`): save, autosave, rename, delete and import of files, making a project, settings,
restoring a version, renaming a project, trash. Each states the revision it was made from.

- When another device changed other files, they are taken in and the save goes through. The person sees a short note.
- When the same file changed, the page asks, as it did before, and says which files.
- A change elsewhere appears in an open page by itself if nothing unsaved is in the way.
- Pages, addresses, share links and the look are the same.
- **If the database doesn't have the migration yet, or it was undone, the site saves with the older functions.** So the order of deploying can't break saving.

## 6. Test evidence

All of this ran against a local PostgreSQL with the real migrations, and stand-ins for Supabase's sign-in, storage and realtime (`scripts/e2e/mock-supabase.cjs`). The live project was not touched.

| Test | Result |
| --- | --- |
| `npm run db:test` | 775 checks |
| `npm run db:test-sync-concurrency` | 12 checks, below |
| `npm run db:test-upgrade` | All pass, section 7 |
| `npm run e2e:chip-lab-sync`, two browsers on one account | 18 of 18 |
| The other 21 Chip Lab browser suites | All pass |
| `npm test` | 1,291 |
| `node desktop/test-accounts.mjs`, the Mac's native side with the website's own code as the other device | 80 of 80 |
| `node desktop/test-accounts.mjs --app …`, the real app through its buttons (Linux build) | 28 of 28 and 8 of 8 |

**Many devices at the same moment** (24 connections, PostgreSQL 16):

| What | Result |
| --- | --- |
| Everyone saves the same file from the same revision, 10 rounds | Each round 1 saved and 23 told of the conflict. 11 revisions in total, none from a refused save |
| Everyone changes a file of their own and tries again after a conflict | All 24 changes there, after about 120 requests |
| One commit sent 24 times at once | 1 revision, 24 equal answers |
| One new project sent 24 times at once | 1 project |
| Half delete a file, half change it, 10 rounds | One wins each round, the others are told |
| The old save function against the new one | One saved, whichever way it came |
| Afterwards | Text, manifest and history agree, and no revision has two successors |

**The scenarios of the brief:**

| | Website (`chip-lab-sync.e2e.cjs`) | Mac (`desktop/src-tauri/src/sync/tests.rs`) |
| --- | --- | --- |
| A. Web, then Mac | Two browsers | ✓ Same project id, no second copy |
| B. Mac, then web | Two browsers | ✓ |
| C. Different files | ✓ Both kept | ✓ Both kept |
| D. Same file | ✓ Conflict, both recoverable | ✓ Each choice, and either device first |
| E. Deleted there, edited here | ✓ | ✓ |
| F. Renamed there, edited here | ✓ | ✓ Also the other way round, and twice |
| G. Large upload interrupted | The website has no large uploads (1 MB a project). A save that never arrived is kept and goes through | ✓ Broken twice, app restarted, continued; expired address; lost answer |
| H. Sent twice | ✓ | ✓ |
| I. Another account | Database tests | ✓ Reading, writing, device and storage refused |
| J. Older design | ✓ | ✓ Old text and versions usable |

**Not tested**: the live Supabase project (its real storage, realtime and sign-in), and a Mac and a browser of a real person against it. Section 9 ends with that check.

## 7. Projects from before: migration results

`npm run db:test-upgrade` builds a database at migration 22 with made-up students' data, and upgrades it. Before migration 25 it held 33 projects, 63 versions, 60 runs, 30 stored files
and a share link.

- Every project, version, run, share link and file unchanged, with the same dates and revisions.
- Every project has one manifest, at the revision it had, and every file one id and one revision with the hash of its bytes.
- Running the migration again changes nothing, and every file keeps its id.
- After undoing it, every project is unchanged and saving works. After applying it again, saves made in between are included.

No id changes, so addresses and links stay. Only the present text becomes a first file revision. The 30 older versions stay what they were, whole copies that can be restored.

This was made-up data. Try it on a copy of the real database first (section 9, step 2).

## 8. Undoing it

Run `supabase/rollback/20261227002500_chip_lab_sync_rollback.sql` in the SQL Editor. The website goes back to the older save functions by itself; nothing has to be deployed.

- Kept: projects with their current files, versions, runs, share links.
- Lost: file ids, the history of single files, manifests, devices.
- It stops before changing anything if someone has stored large files, because only the new tables know them. The note at the top says how to go on.
- Macs keep their copies and say that the account can't synchronize.

To undo only the website: deploy the version before. The older functions are still there, and what they save is recorded.

## 9. Setting it up in production

Nothing runs by itself. In this order:

1. **Back up.** Supabase, Database, Backups. On a plan without backups, export with `pg_dump`.
2. **Try it on a copy** if possible: restore the backup to a local PostgreSQL or a temporary branch database, and run the migration and the check there.
3. **Migration.** Migrations 23 and 24 must be in place. It can run before or after the college migrations (26 to 36); both orders give the same database, which `npm run db:test-upgrade` checks. The command `supabase db push` needs `--include-all` if later ones are in already. In the SQL Editor run `20261227002500_chip_lab_sync.sql`. It locks each project's row until it is done, so choose a quiet moment.
4. **Check.** Run `verify_chip_lab_sync.sql`. Every row should say OK. `select * from private.chip_lab_sync_report();` shows how much was recorded.
5. **Storage.** The bucket `chip-lab-sources` should be there and private. The project's own file size limit (Storage, Settings) must be 10 MB or more.
6. **Realtime.** It must be on for the project. The migration adds the rule for the [private channel](https://supabase.com/docs/guides/realtime/authorization). If nothing else uses public channels, turn off "Allow public access".
7. **Website.** Merge and deploy. The site works before and after the migration, so nothing breaks if this comes first.
8. **Mac app.** Build it from this branch. It needs the migration.
9. **Look at it live**, with a test account: make a project on the website, copy it to the Mac, edit each side, then edit the same file on both with the Mac offline.
10. **Now and then** run `select private.chip_lab_sync_cleanup(180);`, which only counts.

## 10. Known limits and open decisions

- **History grows.** Each autosave that changes a file stores its new text. 1,000 autosaves of a 20 kB file are about 20 MB before compression. Nothing thins it out by itself. Decide how long to keep it.
- **Course work isn't synchronized.** A student's working copy for an assignment or an examination (`origin = 'assignment'`) is for the website only. It gets no file history, no notices and no place in the Mac app's list, and every function here answers `not_synced`. The website goes on saving it with the older functions, which check its revision. The editor offers no duplicate of it.
- **Direct writes stay possible.** A client can still update `chip_lab_designs` directly, because the Windows app may do so. It is recorded, but such a write needn't state a base revision. Once it is known which tables that app uses, this can be closed.
- **The Mac's results aren't sent.** The account's tables have no place for synthesis or the execution record. The website's results can be read on the Mac.
- **Large files don't open on the website.** They are kept, renamed and synchronized between Macs; the website's editor doesn't show them.
- **Text on the Mac has plain line ends.** A file with Windows line ends keeps them in the account until it is edited on a Mac.
- **Git isn't synchronized.** The repository stays on the Mac. Use a remote for it.
- **Specifications and reports** are still only on the website.
