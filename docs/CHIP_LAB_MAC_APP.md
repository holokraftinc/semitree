# Semitree Chip Lab for macOS

A standalone app that works without the internet. Projects, Finder and Git: [CHIP_LAB_MAC_PROJECTS.md](CHIP_LAB_MAC_PROJECTS.md).
Compiling, simulating, synthesizing and waveforms: [CHIP_LAB_MAC_OFFLINE.md](CHIP_LAB_MAC_OFFLINE.md).
Signing in to a Semitree account is optional: [CHIP_LAB_MAC_ACCOUNTS.md](CHIP_LAB_MAC_ACCOUNTS.md).

| | |
| --- | --- |
| Name | Semitree Chip Lab |
| Bundle identifier | `in.semitree.chiplab`. Never change it: macOS ties the app's data and permissions to it. |
| Version | `desktop/src-tauri/tauri.conf.json` (and `Cargo.toml`) |
| Needs | macOS 14 or later, Apple Silicon or Intel (one build each) |

## The parts

```
src/components/chip-lab, src/features/chip-lab    the shared pages, editor, engines (website and app)
  platform/project-store.ts                       what the pages need from storage
  platform/cloud-store.ts                         the website's answer: the account
  platform/platform.tsx                           usePlatform(): the store, the owner, what is available
  platform/words.ts                               "your account" or "this Mac", Ctrl or ⌘ (chosen when built)
  platform/engines.ts                             how an engine is started: a web worker, or a process on the Mac
  platform/device.ts                              saving a file, menu commands, work to finish before closing
desktop/web                                       the app's frame: Home, Projects, Settings, navigation
  lib/local-store.ts                              the app's answer to project-store.ts
  lib/bridge.ts                                   the only place that calls the Mac side
desktop/src-tauri                                 the Mac side, in Rust
  store.rs      projects, versions, runs (SQLite) commands.rs  what the pages may call
  folder.rs     source files on disk              windows.rs   windows, closing, quitting, links
  menu.rs       the menu bar                      self_test.rs only in the self-test build
  db.rs         opening, copying, repairing       schema.rs    the tables, step by step
  library.rs    pins, tabs, activity, backups     transfer.rs  import and export
  git.rs        repositories (libgit2)            watch.rs     changes made by other apps
  bookmark.rs   finding a folder again            jobs.rs      progress and stopping
  local.rs      the commands for all of these
  engine.rs     the execution manager             process.rs   an engine's process: memory, ending it
  offline.rs    is everything here, as built
  account/      sign-in, the session, Keychain
```

Shared code asks `usePlatform()` or reads `place`; it doesn't check where it runs. The website's build doesn't include `desktop/`.

Processing engines are the website's, loaded from inside the app, each in a process of its own. A synchronization service is not here yet: revisions
and versions follow the account's rules so that one can be added without converting projects.

## Where things are kept

`~/Library/Application Support/in.semitree.chiplab/`

- `app.sqlite3`: the accounts that have projects here. `backups/`: copies of both databases.
- `chip-lab.sqlite3`: projects, the last 30 versions of each, and the last 100 runs of each.
- `projects/<id>/files/`: the source files of a project made in the app, as ordinary files.
- `projects/<id>/runs/<run>/`: a run's log, waveform (the last 20) and exact inputs.
- `accounts/<id>/`: the same again for each account that has signed in on this Mac.

Logs are in `~/Library/Logs/in.semitree.chiplab/` (Help, Show Logs in Finder). They hold no source code, address or token. Editor preferences and unsaved
drafts are in the app's web storage, apart for each account. The session is in the Keychain.

### Files and folders you open

Open Folder in Place and Open File edit files where they are. Import makes a copy instead.

- A change made by another program becomes a new revision. If you were editing the same project, the app asks which text to keep, and the
  other one stays in the version history.
- Files are written through a temporary file, keep their line endings and byte-order mark, and are never written through a link.
- A file the project can't hold (not UTF-8, a name with spaces, over the limit) is left alone and named in a message.
- Before a file is deleted from disk, its text is in the version history.
- Deleting such a project forever removes the app's records, never the folder.

A project holds up to 1,000 files and 10 MB of text (the account's limits are 64 and 1 MB). There can be 200 projects.

## What the pages may do

`capabilities/main.json` lists the 83 commands the pages may call. No file system, shell, dialog, window, event or network permission is
given. Open and Save dialogs are shown by the Mac side, so a page never names a path. Commands check ids, names, sizes and paths.
The content policy (`tauri.conf.json`) allows only the app's own files; web links open in the default browser.

## Not here yet

- Synchronization and share links. The app lists the account's projects and says that they aren't copied to or from this Mac.
- Specifications and reports, which need the account.
- Notifications: nothing runs long enough to need one.
- Developer ID signing, notarization, automatic updates.
