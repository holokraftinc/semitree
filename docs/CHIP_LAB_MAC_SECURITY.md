# Security assessment of Chip Lab for Mac (1.0.0-beta.1)

2026-12-27. What was looked at, what was found, what was repaired, and what risk is left. It was done by the people who write the app, with
automated tests; **no outside company has tested it**, and this document doesn't call the app secure.

**No critical or high finding is open in the app itself.** One thing blocks giving it to anybody: it can't be signed with a Developer ID or notarized until
the Apple account exists ([CHIP_LAB_MAC_RELEASE.md](CHIP_LAB_MAC_RELEASE.md)).

## Findings

| | Severity | Finding | State |
| --- | --- | --- | --- |
| 1 | **High** (loss of work) | When the disk was full at the last step of writing to the records, the transaction stayed open. Everything after it looked saved, and was gone when the app ended. Source files weren't affected, but versions, runs and the list of changes to sync were | Fixed in `db.rs`. A unit test, and a test of the whole app on a full disk |
| 2 | Medium | The SQLite in the app (built from `libsqlite3-sys` 0.35) had [RUSTSEC-2026-0459](https://rustsec.org/advisories/RUSTSEC-2026-0459.html): a crafted database with its log can make it return leftover memory. The app opens only its own database, so an attacker already needs the person's account on the Mac | Fixed: SQLite 3.54.1 |
| 3 | Medium (loss of work) | Someone who typed without ever pausing for 0.7 s had no draft, so a crash cost all of it. Also on the website | Fixed: a draft at least every 2 s |
| 4 | Medium | A download of an update was cut off after 30 s, which would have kept people with slow connections on old versions | Fixed: only a download that stands still is given up |
| 5 | Low | `chrono` is no longer maintained ([RUSTSEC-2026-0543](https://rustsec.org/advisories/RUSTSEC-2026-0543.html)). No known hole | Accepted for now. Replace after 1.0 |
| 6 | Info | `git2` 0.21 has a function that can misbehave ([RUSTSEC-2026-0706](https://rustsec.org/advisories/RUSTSEC-2026-0706.html)) | The app doesn't call it. 0.22 would bring a copy of OpenSSL into the app |
| 7 | Medium | The app isn't in Apple's App Sandbox. Someone who takes over the app's own process has the person's rights | Accepted: it works in folders people choose. The parts that handle untrusted input are apart, see below. The folder bookmarks are ready for a sandboxed version |
| 8 | Low | The pages allow styles written in the page (`style-src 'unsafe-inline'`), which the editor needs. Scripts are not allowed this way | Accepted |
| 9 | Medium (wrong result) | A testbench that waited past the simulated-time limit in one step and then checked something was said to have ended by itself, without that last check. Also on the website | Fixed: it is reported as stopped at the limit |

Checked with `cargo audit` against the RustSec database of 2026-12-27 and `npm audit --omit=dev` (no findings). Both only know published holes.

## What was audited

### The app and its permissions

| | Result |
| --- | --- |
| What the pages may call | Only the app's own commands, listed one by one in `capabilities/main.json`. No file system, shell, dialog, network, window or updater permission of Tauri. The self-test tries seven of them and is refused |
| What an engine may call | Three commands: ready, answer, failed |
| Values from the pages | A project, version or run is named by an id that must be a UUID. Paths are inside a project; `..`, absolute paths and links that lead out are refused. No command takes an address, a program or a place on the disk |
| Programs that the app starts | Only `/usr/bin/open`, with an `https` address or a folder it knows. Never through a shell |
| Pages | Only from inside the app. The content policy refuses every other address; a link opens in the person's browser |
| Updater | The pages can say look, download and install, and nothing else. The address and the key are built in. An unsigned, changed, wrongly signed or relabelled package is thrown away (all four tested in the app) |
| Hardened runtime | On, without exception or entitlement. The build is run with it |
| Test code | Is behind a build switch. The check of each installer fails if a trace of it is in the program |

### Signing in

| | Result |
| --- | --- |
| Session | The refresh token is only in the Keychain. The access token is only in memory. No page can read either |
| Google | The system's browser, PKCE, a one-time value, and a listener on this Mac only that also checks the name it was called by |
| Logout | Removes the session here and at the service. Projects stay on the Mac and are hidden |
| Another person on the same Mac account | **Can read the files.** Accounts in the app keep projects apart on the screen and in sync, not from someone who uses the same macOS user. Use a macOS user for each person |
| Offline | A signed-in session goes on without the internet. It is confirmed with the service when the connection is back, and work stays if it has ended |

### Running code from others

Verilog is treated as untrusted. It runs as WebAssembly in a WebKit process of its own, which macOS sandboxes, without network, files, or a way
to start anything. Time, memory and output have limits; Stop ends the process. No script, Makefile or Git hook of a project is ever run. Details and tests:
[CHIP_LAB_MAC_OFFLINE.md, section 7](CHIP_LAB_MAC_OFFLINE.md#7-execution-security). ZIP files are read with limits on number, size and depth, and their paths are checked.

### Sync

The app talks to Supabase as the signed-in person, with the same public key as the website. A build with a service key is refused at the start of the
program and by the check of the installer. Row Level Security and the functions decide what a person may read and write; tests with a second account try to
read, change and delete the first one's projects, files, revisions, operations and results. Each change carries an operation id and the revision
it was made from, so nothing is applied twice or over something newer.

### What the app writes

| | |
| --- | --- |
| Records and their copies | Only the person can read them (mode 600), under `~/Library`, which macOS keeps from other users. Not encrypted beyond FileVault |
| Logs | No source, file text, token or code. After the tests with accounts, Git and updates, every log and file is searched for tokens and keys |
| Report for support | Made only when asked for, shown whole, saved only after a tick, sent nowhere. Names, paths, addresses and long codes are taken out |
| Results | Stay on the Mac unless the person chooses, for a project or for one run, to keep them in the account |

## Not covered

- An attack on Supabase, GitHub, Apple or semitree.in itself. The last was looked at in [SECURITY_REPORT.md](SECURITY_REPORT.md).
- Holes in WebKit, macOS, or in SQLite, libgit2 and the engines that nobody has published yet. They are repaired by updating.
- The live service: everything ran against a test copy of it.
- Someone who has the Mac unlocked in their hands.

Report a hole as [INCIDENT_RESPONSE.md](INCIDENT_RESPONSE.md) says, not in a public issue.
