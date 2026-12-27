# Working offline on the Mac: the sync engine, conflicts and storage

How Semitree Chip Lab for macOS keeps projects in step with the account after hours or days without a connection. What is said between a device
and the account is the shared protocol of [CHIP_LAB_SYNC.md](CHIP_LAB_SYNC.md), unchanged: this phase adds no migration and changes nothing on the server.

1. [Sync engine](#1-sync-engine)
2. [Local queue](#2-local-queue)
3. [Conflicts](#3-conflicts)
4. [Uploads and downloads: reliability tests](#4-uploads-and-downloads-reliability-tests)
5. [Interrupted connections: test results](#5-interrupted-connections-test-results)
6. [Storage manager](#6-storage-manager)
7. [Accounts stay apart: tests](#7-accounts-stay-apart-tests)
8. [Known limits](#8-known-limits)

## 1. Sync engine

The engine is a thread of the app's native part (`desktop/src-tauri/src/sync/`). No page has to be open for it, and no page can hold it up. It only decides
**when** to do something. **What** there is to do is on the disk, so the app may end at any moment.

| Part | File | What it does |
| --- | --- | --- |
| Service | `service.rs` | The thread: when to send, ask and compare. The commands the pages may call |
| Queue | `queue.rs` | One row per change and per download, repair, deletions, each project's state |
| Records | `records.rs` | What both sides last agreed on, taking in the account's changes, conflicts and choices |
| Merge rules | `merge.rs` | Which files conflict. The same rules and test cases as the website's `merge.ts` |
| Text merge | `text_merge.rs` | Three texts of one file, line by line. Only offers |
| Requests | `api.rs`, `upload.rs`, `notices.rs` | The protocol, resumable uploads, live notices |
| Connection | `account/health.rs` | What each service last answered |
| Storage | `storage.rs` | What is on the disk, and what may go |

### When it works

| Occasion | What happens |
| --- | --- |
| Something is saved | It is sent after 3 seconds without another save, at the latest after 30 seconds. A stretch of typing is one revision |
| A project is closed | Its changes are sent at once |
| The app starts, the Mac wakes, the connection is back | Folders are compared with the records, revisions with the account's |
| A live notice arrives | The account's revisions are compared. The notice itself changes nothing |
| No notice | The same comparison once a minute: one request for all projects |
| **Sync Now** (Shift+Cmd+Y), or on one project | At once, past all waiting times |
| Something fails | It is tried again after longer and longer waits, up to 15 minutes. The service as a whole is asked at least every 5 minutes |

Changes made by other programs are found by watching the folders, and by comparing them with the records at the start, after sleep and every 5 minutes, because
file system events can be missed.

### Connection

The state comes from what sign-in, the database and file storage really answered. Whether the Mac has Wi-Fi is not used. If Semitree doesn't answer, one
small request to semitree.in tells a missing connection from trouble at Semitree.

| Shown | When |
| --- | --- |
| Offline | Nothing can be reached and nothing waits |
| Offline, with work to send | Nothing can be reached and changes wait |
| Connecting | The first answer isn't there yet |
| Online and signed in | The services answer |
| Syncing | A project is being sent or received |
| Sync is paused | The person paused it. Changes are still written down |
| Some of it couldn't be synced | The connection is fine and a project has an error |
| Sign in again | The session ended |
| Semitree's service has a problem | The internet works, and a service answers with errors or not at all |

None of them stops editing, saving, compiling or simulating.

### Project states

The Sync Centre shows for each project: **On this Mac only**, **In your account only**, **Synced**, **Changes to send**, **Changes to receive**, **Conflict** or **Sync error**.
Beside it: **Available offline** (or **Always kept here**), **Archived**, **In the trash**, **Sync paused**. A project that is only in the account says that it needs
a connection until it is copied.

## 2. Local queue

The queue is the table `sync_operations` in the account's own database on the Mac (`accounts/<id>/chip-lab.sqlite3`). The tables are made at the first start of this
version, after a copy of the database.

| Column | |
| --- | --- |
| `id` | Operation. The same through all tries |
| `type` | `create-project`, `settings`, `trash`, `restore`, `add`, `update`, `rename`, `move`, `delete`, `download` |
| `project_id`, `file_id`, `path`, `previous_path`, `folder` | What it is about. `folder` tells of a whole folder that moved |
| `base_revision`, `base_revision_id` | The account's revision it was made from |
| `revision_id`, `local_revision` | The revision it becomes, chosen here so that a repeated request is recognized; the project's revision on this Mac |
| `payload`, `bytes` | SHA-256 of the content. The text is in `texts` once, whatever needs it |
| `device_id`, `source`, `modified_at` | Who changed it, how (in the app, outside, Git), when |
| `batch` | The request it was sent with |
| `held` | `confirm`: a deletion that waits for the person |
| `status` | `pending`, `uploading`, `downloading`, `committed`, `conflict`, `retry`, `failed`, `cancelled` |
| `tries`, `created_at`, `attempted_at`, `finished_at`, `last_error` | |

Other tables: `sync_state` (cursor, status and choices per project), `sync_files` (the common state per file), `sync_pending` (the request on its way), `downloads` (contents that arrived and
were checked), `conflicts`, `deleted_files`, `sync_settings`. No password, token or privileged key is in any of them.

- **The rows follow from the files.** What is to be sent is the difference between the project's files and `sync_files`. When the app starts, the queue is checked against that. A damaged or missing row is made again, and the Sync Centre says so.
- **Together.** The rows of a project go out as one commit: all of it is in the account, or nothing.
- **Once.** A request is written down before it is sent. If the answer is lost, the same request is sent again and the account answers what it did the first time.
- **Done means confirmed.** A row becomes `committed` only when the account's answer to that commit is there.
- **One refused file doesn't stop the rest.** If a commit is refused, its changes are sent one by one. The refused one stays as `failed`, with the reason and Try Again. The others go on, and so do the other projects.
- Finished rows are kept for 30 days, 500 at most.

### Deletions

- A deletion leaves a marker in the account, and the versions stay there.
- The text of a deleted file stays on the Mac for 30 days. The Sync Centre lists it under **Deleted in the last 30 days**, with **Bring back**.
- A folder or disk that can't be read is an error, never a deletion.
- If all files, or at least three and more than half of them, disappear outside the app at once, nothing is deleted in the account until the person says so. If they come back, the question goes away.
- One deleted file never deletes a project. If a project was moved to the trash elsewhere and has unsent changes here, it stays here and the person is asked.

## 3. Conflicts

A file is in conflict when this Mac and another device both changed it since they last agreed. Both copies are kept, neither is replaced, and the project's other files go on
syncing. If names are part of the disagreement, the whole project waits, because other files could depend on the name.

The conflict screen (Sync Centre, or the Sync panel beside an open project) shows the path, both times, the local, cloud and base revision, both contents and the differences.

| Option | What it does |
| --- | --- |
| **Keep Local** | This Mac's copy becomes a new revision on top of the cloud's. The cloud's stays in the history |
| **Keep Cloud** | The cloud's copy is used here. This Mac's stays in the project's version history |
| **Compare and Merge** | See below |
| **Save Both as Separate Files** | The cloud's keeps the name, this Mac's is saved beside it as `name_this_mac.v` |
| **Resolve Later** | Nothing changes, for as long as you like, over restarts too |

A choice can be made without a connection. It is written down with the two copies it was about, and is carried out only if both are still the same. If one has changed, the person is asked again.

### Merging

Lines are compared with the last common revision.

| Situation | What is offered |
| --- | --- |
| Changes in different places | A merged text, to be read and confirmed |
| Both changed the same or touching lines | A choice for each place: local, cloud, both in either order, or as it was. The merged text shows only when each has an answer |
| No common revision | No automatic merge. The person can write the merged text, starting from either copy |
| Binary, generated by a tool, deleted on one side, or too large | No merge |

The merged file is always shown whole and can be edited. **Check the merged file** looks for left-over conflict marks, checks the JSON of project settings, and compiles the whole project with a Verilog
file. The file can be used only after that check and after the person ticks that they have read it. Text that doesn't compile can be kept, but the tick then says so.
A merge is committed as a new revision on top of the cloud's revision; the replaced copies stay as versions. That a project compiles doesn't show that the design is right, and the screen says that too.

## 4. Uploads and downloads: reliability tests

`node desktop/test-accounts.mjs` runs the app's native part against the real migrations and access rules in a local PostgreSQL. The other device is the website's own code. **103 of 103 pass** (80 before this phase).

| Requirement | Test | |
| --- | --- | --- |
| Every kind of change is in the queue with ids, hash, base, revision, time and device | `every_change_is_queued_on_the_disk…` | ✓ |
| Hours of saves become one revision, and only the changed file is sent | `a_long_time_offline…` | ✓ 15 saves, 1 revision |
| Content is checked by SHA-256 after a download; a changed answer never becomes a file | `downloads_are_checked…` | ✓ |
| An interrupted download goes on, and nothing is downloaded twice | `downloads_are_checked…` | ✓ 91 files |
| An interrupted upload of a large file goes on where it stopped (TUS) | `tests.rs`, Phase 5 | ✓ |
| Lost answers make no second revision | `a_damaged_queue…`, `tests.rs` | ✓ |
| A damaged queue is made again (six kinds of damage, a lost text) | `a_damaged_queue…` | ✓ |
| One refused file doesn't hold up the others | `one_file_that_is_refused…` | ✓ |
| Nothing is "synced" before the account has confirmed it | all | ✓ |
| Records of the last version are taken over | `records_from_before…` | ✓ |

## 5. Interrupted connections: test results

| Situation | How it was tested | |
| --- | --- | --- |
| Connection gone, later back | The app, with its connection really closed | ✓ |
| Restart while offline | The app, closed and started without a connection | ✓ The queue is as it was |
| Several projects changed offline | Native: four projects, three restarts. The app: three projects | ✓ |
| Overnight or longer | Native, with the times in the records moved back by months. Sleep is recognized by the clock. **Simulated** | ✓ |
| Another network | The connections are closed and made anew. A real change of network was **not tested** | ✓ as far as simulated |
| The session ended meanwhile | The app and native | ✓ Work goes on, and is sent after signing in |
| The project changed elsewhere meanwhile | The app and a real browser | ✓ |
| Interrupted while sending, before and after the account did it | The app and native | ✓ |
| The internet works, Semitree doesn't | The app: the server answers 503 | ✓ Called a service problem, not offline |

### The app itself

`node desktop/test-accounts.mjs --app` drives the real app through its own buttons, in three launches: **50 of 50**. New are the 14 steps of the second launch: start
offline, Sync Centre, service trouble, conflict screen, merge, deleted files, removing a copy and getting it back.

### The app and the website in a real browser

`npm run build:accounts-e2e && node desktop/test-accounts.mjs --browser <app> <folder>` runs the app and the built website in Chromium on one account: **19 of 19**. A project made in the browser opens in the app under
the same id. Typing on either side shows on the other. Then renames, work on different files offline, the same file on both, a merge that shows in the browser, a file deleted there and changed
here, a lost answer, and a session that ends. This run needs both builds, so it is run by hand and is not in the GitHub checks.

The scenarios A to J of Phase 5 still pass on the new engine (`tests.rs`).

## 6. Storage manager

Sync Centre, **Storage**. It shows the number of projects that are only here and of copies from the account, source files, waveforms, other results, other files and Git history, the app's
records, unsent changes, the total, what is free on the disk, and the size of each project.

| Action | Rule |
| --- | --- |
| **Remove from this Mac** | Sends what waits, then compares each file with the account. If only this Mac has something (unsent changes, Git history, other files), it says what, and the project's name has to be typed. Not possible for a project of this Mac only, one in a folder of your own, one that is open, or one whose copy in the account is gone or in the trash |
| **Always keep on this Mac** | The copy can't be removed until this is turned off |
| **Remove waveforms and other results** | Older than 7, 30 or 90 days, or all. Each project's newest run of each kind keeps everything, and the list of runs stays |
| **Clear caches** | Half-finished downloads, old undo states and finished rows of the queue |

None of them changes anything in the account, and none deletes from a folder of yours.

## 7. Accounts stay apart: tests

| Requirement | Test | |
| --- | --- | --- |
| Each account has its own database, queue and folder | `the_session_ends_while_working_offline_and_accounts_stay_apart` | ✓ |
| Work begun for one account can't go out with another's session | same | ✓ |
| Unsent work of one account waits until that account signs in again | same | ✓ |
| Another account gets "not found" for the project, from the server's own rules | same, and `supabase/tests/020_chip_lab_sync.sql` | ✓ |
| In the app: two accounts, switching between them, neither sees the other's projects | `--app`, first launch | ✓ |
| No token or code in any file the app writes | `--app` and `--browser`, after each launch | ✓ |
| A page of the app can't reach files or a shell | `--app`, first launch | ✓ |

## 8. Known limits

- **Not tested live.** The sandbox can't reach the live Supabase project. Storage, notices and sign-in there, a real night offline and a real change of network need a Mac. The steps are below.
- **Archive is only on this Mac.** The account has no such mark, so an archived project isn't archived on the website. The trash is shared.
- **Empty folders aren't synced.** The account keeps files. Moving or renaming a folder moves its files.
- **A project in the account keeps at least one file.** The last one can't be deleted there; move the project to the trash.
- **A name in dispute holds the whole project** until each choice is made.
- **A download that arrives damaged holds that project** until it is right. The files here stay as they were.
- **Merging goes by lines.** Two changes in different places can still not fit together. That is why the file is compiled and shown before it is used.
- **Clocks.** Times are shown as the devices gave them. No decision depends on them.
- **The app has to be open.** Nothing is sent after it is closed. What waits goes out at the next start.
- **Storage** doesn't count what macOS's WebKit keeps for the app's pages.
- The Mac's results stay on the Mac unless the person chooses otherwise under Runs, for a project or one run: compiles and simulations with their log, and waveforms up to
  8 MB. A run sent later carries the time it was sent. Syntheses can't be sent. Git always stays on the Mac ([CHIP_LAB_SYNC.md, section 10](CHIP_LAB_SYNC.md#10-known-limits-and-open-decisions)).

### Looking at it live

This needs migration 25 in the database first ([CHIP_LAB_SYNC.md, section 9](CHIP_LAB_SYNC.md#9-setting-it-up-in-production)). With a test account:

1. Turn Sync on for a project. Open it on the website.
2. Turn Wi-Fi off, edit two projects, quit the app and restart the Mac. The Sync Centre should list the changes as waiting.
3. On the website, edit one of the same files.
4. The next morning, connect through a phone's hotspot. One project should sync by itself, the other should ask.
5. Merge, and look at the file on the website.
