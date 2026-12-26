# Projects on the Mac: files, Finder and Git

How Semitree Chip Lab for macOS keeps projects, works with folders, and uses Git. The app itself is described in
[CHIP_LAB_MAC_APP.md](CHIP_LAB_MAC_APP.md), accounts in [CHIP_LAB_MAC_ACCOUNTS.md](CHIP_LAB_MAC_ACCOUNTS.md).

Everything here works without the internet, except talking to a Git server.

1. [The database](#1-the-database)
2. [The managed workspace](#2-the-managed-workspace)
3. [Finder](#3-finder)
4. [Permissions and safety](#4-permissions-and-safety)
5. [Import and export, and the tests](#5-import-and-export-and-the-tests)
6. [What Git support does](#6-what-git-support-does)
7. [What Git support doesn't do](#7-what-git-support-doesnt-do)
8. [Setting it up](#8-setting-it-up)

## 1. The database

SQLite, in the app's folder. No password, token or key is ever written to it.

**`app.sqlite3`**: this Mac.

| Table | Holds |
| --- | --- |
| `device` | The installation's own id, and which account is in use |
| `accounts` | A profile of each account that has signed in here (no secret) |

**`chip-lab.sqlite3`**: a workspace. There is one for work without an account and one for each account, in folders of their own.

| Table | Holds |
| --- | --- |
| `projects` | Name, description, HDL mode, top module, revision, pinned, archived, trash, last opened; the folder and its bookmark when opened in place |
| `project_config` | The settings file (`chiplab.project.json`) as last read |
| `project_files` | Each file's path, language, role, size, SHA-256, and the revision and time it last changed |
| `file_revisions` | Each change: added, modified, renamed or deleted, who made it (`app`, `outside`, `import`, `restore`, `git`, `cloud`), and the Git commit when it is known. The last 50 for each file |
| `texts` | Each text once, under its SHA-256 |
| `versions` | The last 30 versions of each project |
| `runs` | Compiles, simulations and syntheses, with their Git branch and commit. The views `compile_history` and `simulation_history` read them |
| `project_history` | Imported, exported, renamed, archived, committed, switched and so on |
| `editor_tabs`, `recent_files` | What was open |
| `conflicts` | Files changed on two sides: both texts, and which one was kept |
| `cloud_projects` | The account's project list as of the last time online |
| `sync_state`, `sync_queue` | Which projects are linked to the account, and changes still to be sent |

Nothing is synchronized yet. `sync_state` and `sync_queue` are there and tested, and stay empty until a later phase links projects.

- **Changes of the schema** are numbered steps in `schema.rs`, each in a transaction, with a copy of the file made first. A database from
  a newer app is left alone, and the app says so. Step 2 moves Phase 1's projects over with their versions and results.
- **Rules**: foreign keys are on, every save is a transaction, and lists that the app shows have indexes.
- **Copies**: one a day into `backups/`, and before every schema change. The newest seven stay. Settings has Copy now.
- **Damage**: the file is checked when it is opened. A damaged one is moved to `damaged-<time>/`, never deleted, and the newest good copy
  takes its place. Projects made since that copy are found again from their folders. The app says what happened.

## 2. The managed workspace

A project made in the app, imported as a copy, or duplicated is in the managed workspace. This layout is stable:

```
~/Library/Application Support/in.semitree.chiplab/
  app.sqlite3
  chip-lab.sqlite3
  backups/                     copies of the two databases
  importing/                   an import under way; emptied when the app starts
  projects/<UUID>/
    files/                     the project, as ordinary files, and its .git if it has one
      rtl/ include/ tb/ docs/  whatever folders the project uses
      chiplab.project.json     Chip Lab's settings: top module, include folders, defines, simulation
    project.json               name, description, HDL mode, top module, origin, times: enough to rebuild the record
    runs/<UUID>/               a run's log, waveform and exact inputs
  accounts/<UUID>/             the same again for each account
```

Everything the app itself needs is outside `files/`, so a commit or an export can't carry a database or a credential. A folder opened in
place gets nothing but the files you save, and `chiplab.project.json` if you change the project's settings.

A project holds up to 1,000 text files, 500,000 characters a file and 10 MB together. The website's limits are 64 files and 1 MB, so a
larger project can't be copied to the account as it is.

## 3. Finder

| | |
| --- | --- |
| Open File, ⌘O | One or more files, edited where they are |
| Open Folder in Place, ⇧⌘O | A folder, edited where it is |
| Import Folder, ⇧⌘I, and Import ZIP | A copy, after a preview |
| Drop on the window | Files open. A folder asks: import a copy (recommended) or open in place. A ZIP shows the preview |
| Open With, or a drop on the Dock icon | The same. Chip Lab offers itself for folders, ZIPs and `.v .vh .sv .svh .vhd .vhdl .tcl`, and never makes itself the default |
| Save, ⌘S, and Export, ⇧⌘E | The project as a ZIP, or one file |
| Show in Finder, ⇧⌘R | The project's folder |
| Home | Recent, pinned, in Chip Lab, in their own folder, imported, recently modified, cloud and archived projects; search; recent files |

| Type | In the app |
| --- | --- |
| `.v .vh .sv .svh` | Edit, compile, simulate |
| `.vhd .vhdl` | Edit only. Chip Lab does not compile VHDL |
| `.md .txt .json` | Edit |
| `.tcl` | Edit as text. Never run |
| `.vcd` | Opens in the waveform viewer, from Other files |
| `.fst` | Kept. Chip Lab can't read it, and says so |
| Other text | Read only, from Other files, up to 20 MB |
| Anything else | Kept beside the project |

**Deleting.** Delete moves a project to the app's trash after a question. Delete forever asks for its name. A folder opened in place is
never deleted: only Chip Lab's record of it goes.

## 4. Permissions and safety

- **What the app may read.** Only what you choose in a macOS dialog, drop on the window, or open from Finder. The app never asks for Full
  Disk Access. macOS may ask once for Documents, Desktop, Downloads or a removable disk; the answer can be changed under System Settings,
  Privacy & Security, Files and Folders.
- **Remembering a folder.** A macOS bookmark is kept with the project, made security-scoped where macOS gives one. It finds the folder
  after it is moved or renamed on the same disk. The app is not in Apple's App Sandbox yet, so today macOS's own file permissions are the
  boundary; the bookmarks are what a sandboxed build needs.
- **The pages can't name a path.** They name a project and a path inside it. The Mac side refuses `..`, absolute paths, and anything
  reached through a link. There is no command to run a program.
- **When a folder can't be reached** (moved, permission taken away, disk not connected), the project stays with its versions and results,
  typing is kept, and a message has **Locate Folder** and **Try again**. A folder with none of the project's files is refused.
- **Changes by other apps** are noticed within about a second. If nothing is unsaved, the new text is loaded, with Undo. If something is,
  the app asks: keep mine, load theirs, or save mine as a new project. The other text stays in the version history.
- **Output folders** (`sim_build`, `obj_dir`, `build`, `xsim.dir`, `*.cache`, ModelSim libraries and others) are not taken as sources.
- **Nothing imported is run**: no script, Makefile, Tcl file, or Git hook.

## 5. Import and export, and the tests

**Import** reads the source, shows what would be copied, as what, and what would be left out and why, and copies only after Import.
Files are copied byte for byte. A name the editor can't use is changed in the copy only, and the preview says so. Stop leaves nothing
behind. The original is never written to. Links, paths that lead outside, password-locked entries, and tool output are left out.
An archive may be up to 1 GB, and 4 GB unpacked.

**Export** is an ordinary ZIP: the files as they are on disk, the settings file and other files if you want them, chosen results under
`semitree-results/`, and `semitree-export.json`, a readable list with every file's SHA-256. It has no `.git`, database or credential.

There is no `.semitree` format. A renamed ZIP would do nothing that the ZIP doesn't, and other tools could no longer open it.

`node desktop/test-projects.mjs <self-test app> <folder>` drives the real app through these, with the network blocked on the Macs:

| Case from the brief | Tested by |
| --- | --- |
| Import a multi-file project, nested folders | The app imports a repository of 4 folders; its own checksum shows that the original didn't change |
| Import a ZIP | The app; the ZIP and the folder give the same project |
| Open in place, edit in place | The app; the text is read back from the disk |
| Changed, renamed and deleted by another app | The app; also both sides at once |
| Folder access taken away and given back | The app, on the Macs. On Linux the tests run as root, which nothing is denied to |
| Removable disk | The app, on the Macs, with a disk image that is removed and put back while its project is open |
| Open a repository, show changes, stage, commit, switch branches, merge conflict | The app; the `git` command then reads the result |
| Clone, push with a token | The app and native tests, against `git http-backend` on this computer |
| Reopen the app | A second launch: projects, pins, archive, tabs, activity, results with their commit |
| Export and import again | The app: the same files. Native tests: byte for byte |
| Large folders | The app opens and compiles 901 files (2.8 MB) |

Results are in the pull request.

## 6. What Git support does

libgit2 1.9.8 is built into the app. Nothing has to be installed: no Git, Command Line Tools, Homebrew, Python or Node.

| | |
| --- | --- |
| A project's own `.git` | Found and used. Start a repository makes one |
| Branch, head, ahead and behind | Yes |
| Changed, new, staged, deleted, renamed files | Yes, `.gitignore` included |
| Differences by line; a commit's changes | Yes |
| Stage, unstage, commit | Whole files |
| History | 100 commits at a time, with branches and tags |
| Make and switch branches | Yes. Refused, with the files named, if uncommitted work would be overwritten |
| Merge | Yes. Conflicts are listed and marked in the files, and the whole merge can be cancelled |
| Clone, fetch, pull (as a merge), push, set the server's address | `https` addresses |
| Repositories written by the `git` command | Read and written both ways, packed ones too |
| Copying the repository when importing | Yes, if you leave the choice on |

| Server | |
| --- | --- |
| `git http-backend` with a name and token | Tested: clone, fetch, pull, push, wrong token |
| GitHub, a public repository | Tested: clone over the Mac's own TLS |
| GitHub with a token, GitLab, Bitbucket, Gitea and others | They use the same protocol. Not tested |

**Tokens** go into the Keychain (service `in.semitree.chiplab.git`), one for each server and Chip Lab account. They are sent only to the
server they were given for, not to one it redirects to. No page can read one back, and none is written to the repository, the database or
the logs. No GitHub secret is in the app.

**Git and Chip Lab's own history are separate.** Commits, branches and merges never change versions made in Chip Lab, and restoring a
version is, to Git, an ordinary edit. When a commit holds exactly the text of a file's newest revision, that revision remembers the
commit; a run remembers the branch and commit it was made from, and whether anything was uncommitted. `.git` is never sent to Semitree.

## 7. What Git support doesn't do

- **No SSH**, `git://` or `http://` addresses. For `git@host:…` the app shows the `https` address to use.
- **No sign-in through a browser** for GitHub: a personal access token is needed. The website's GitHub connection isn't used here.
- **No hooks.** The app says when a repository has them.
- **No filters, so no Git LFS.** Staging a file that needs one is refused, so that a large file can't be committed by mistake.
- **Commits aren't signed.** The app says when your settings ask for it.
- **No rebase, cherry-pick, stash, tags, blame, or discarding a file's changes.** An operation begun by another program is shown, and has to be
  finished there.
- **No staging of parts of a file.**
- **Never a forced push.** If the server is ahead, pull first.
- **No submodules or worktrees**, and no repository in a folder around the project: the app was given only the project's folder.
- SHA-1 repositories only, as nearly all are. No shallow or partial clones.
- A list of changes shows the first 2,000 files, and differences at 5,000 lines.

## 8. Setting it up

Nothing is needed to use projects or Git on the Mac. These are by hand:

1. **The first commit in a repository** asks for the name and address to write into commits, unless your Git settings have them. Both are
   readable by anyone who gets the repository.
2. **To push to GitHub**: on github.com, Settings, Developer settings, Personal access tokens, Fine-grained tokens. Choose the one
   repository, and give Contents read and write. In Chip Lab, press Push and give your GitHub name and the token.
   Forget the token removes it from the Keychain.
3. **If macOS doesn't let the app read a folder**: press Locate Folder and choose it again, or turn it on under System Settings, Privacy &
   Security, Files and Folders.
4. **After each new ad-hoc signed build** macOS may ask again about folders and the Keychain, because it sees a different app. A Developer
   ID signature ends that.

There is nothing to do in Supabase or on GitHub for this phase.
