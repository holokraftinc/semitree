# Chip Lab for Mac: version 1 report

Version 1.0.0-beta.1, 2026-12-27.

**Recommendation: not ready to publish. Ready for a controlled beta once the steps under [What is left](#what-is-left-before-a-beta) are done.**
The app is built, packaged and tested, but **it is not signed with a Developer ID and not notarized**, because there is no Apple Developer account
yet. The installers made so far are test builds, named `UNSIGNED-TEST`, for the people who make Chip Lab. A stable 1.0.0 should wait for the beta's results.

## Readiness

*Tested* means: an automated test drives it in the real app on GitHub's Macs, or the row says otherwise.

| Feature | State | Limits |
| --- | --- | --- |
| Semitree login | Complete with limitations | Google, and a code by email. Tested against a test copy of the service, never the live one. Google needs the redirect address in Supabase |
| Supabase account | Complete with limitations | The website's own accounts. As above |
| Cloud projects | Complete with limitations | Needs migration 25 in production |
| Local projects | Complete and tested | |
| Several source files | Complete and tested | 1,000 files and 10 MB in a project |
| Import from Finder | Complete and tested | The drop itself can't be made by a test; what follows it is tested |
| Open a folder in place | Complete and tested | |
| RTL editor | Complete and tested | |
| Verilog | Complete and tested | IEEE 1364-2005 |
| SystemVerilog | Complete with limitations | The part listed in [CHIP_LAB_LANGUAGE_SUPPORT.md](CHIP_LAB_LANGUAGE_SUPPORT.md) |
| Compilation | Complete and tested | A single line of about 92,000 characters fails in the compiler |
| Elaboration | Complete and tested | It is part of Compile, not a separate step |
| Simulation | Complete with limitations | 15 s by default and 30 minutes at most, 1 s of simulated time in steps of 1 ps, 32 MB of waveform. The app says which limit was reached |
| Synthesis | Complete with limitations | Generic gates. No timing, no cell library, no layout. The result stays on the Mac |
| Waveforms | Complete with limitations | VCD only, no FST |
| Local Git | Complete with limitations | https with a token. No SSH, LFS or submodules. Never tried with a real GitHub or GitLab token |
| Working offline | Complete and tested | With the internet blocked. A real night in airplane mode is Ankur's to try |
| Cloud sync | Complete with limitations | Chosen for each project. Empty folders and the archive aren't synced. Needs migration 25 |
| Conflicts | Complete and tested | |
| Crash recovery | Complete and tested | The last two seconds of typing can be lost |
| Export and import | Complete and tested | An ordinary ZIP |
| Updates | Complete with limitations | The whole way, from finding a version to starting it with the project intact, passed on an Intel Mac with a test key. On Apple silicon, refusing bad updates passed; installing one waits for a free Mac at GitHub. A real one needs the updater's key and an approved release |

**Not included in version 1**, and not shown in the app: UVM, concurrent assertions, coverage groups, constrained random, formal verification, timing,
layout, SSH and LFS in Git, FST, folders shared by a team, a Mac App Store version.

Engines: Icarus Verilog `s20260301` and Yosys 0.70, both as WebAssembly inside the app, checked against a list of checksums before use.

## The build

| | |
| --- | --- |
| Architectures | Apple silicon and Intel, an installer for each |
| macOS | 14 or later is required. **Only 15 was tested** |
| Size | The disk image is 28.5 MB for Apple silicon and 28.9 MB for Intel. Installed, 42 MB |
| Signing | Ad hoc. Hardened runtime on, no entitlements. **No Developer ID** |
| Notarization | **Not done.** Ready in `desktop/release.mjs`, never run |
| Gatekeeper | Refuses it, as it must with an app nobody signed (`spctl`: *rejected*). Nobody should be asked to go around that |
| Updates | Signed with minisign, refused otherwise. Off in test builds |
| Secrets | None found in the app, the website build or the logs |

## Acceptance

| Scenario | How it was checked | Result |
| --- | --- | --- |
| Installation | The disk image is mounted, copied to Applications, checked and started there | Passed on both kinds of Mac. An app **downloaded** by a person can't be tested until it is notarized |
| Cloud | Sign in, import, turn on sync, edit in both places, results | Passed, with a test copy of the service |
| Offline | The internet is blocked while the app creates, edits, compiles, simulates and shows waveforms; sync follows | Passed, as above |
| Conflict | Both sides change one file offline; nothing is overwritten; each choice is tried | Passed |
| Git | Clone, branch, commit, push, pull, a conflict, with a local server | Passed |
| Recovery | Killed five times while typing and saving, a full disk, damaged records, an interrupted update | Passed. Source files are never deleted |
| Security | [CHIP_LAB_MAC_SECURITY.md](CHIP_LAB_MAC_SECURITY.md) | No critical or high finding open in the app |

Not checked by anybody: pulling the power plug (a kill stands in for it), a real change of network, macOS 14, a Mac without a developer's tools.

## Speed

Measured on 2026-12-27 with version 1.0.0-beta.1, Icarus Verilog `s20260301`, on macOS 15.8.3 (24H241). The projects are made by `desktop/test-bench.mjs`: *small* is a counter, *medium* has include files, *large* has 604 files, and *workload* checks 20,000 words against a model.

**Apple silicon**: a virtual Mac with an M1, 3 cores and 7 GB (commit `fe23af0`)

| | |
| --- | --- |
| First start, file cache emptied | 8282 ms |
| Start again, median of 5 | 876 ms (837 ms to 971 ms) |
| A 100 MB waveform, until it is drawn | 4339 ms |
| Files the app wrote for all of this | 4 MB |

| | small | medium | large | workload |
| --- | ---: | ---: | ---: | ---: |
| Files, lines | 2, 16 | 28, 627 | 604, 13,875 | 20, 443 |
| Import the folder | 2176 ms | 1027 ms | 2383 ms | 1318 ms |
| Open the project | 856 ms | 896 ms | 1608 ms | 610 ms |
| Search every file | 156 ms | 83 ms | 298 ms | 81 ms |
| A key until the next picture, median | 20 ms | 18 ms | 25 ms | 20 ms |
| A key until the next picture, 95 of 100 | 33 ms | 40 ms | 60 ms | 42 ms |
| Save | 193 ms | 111 ms | 711 ms | 131 ms |
| Compile and elaborate, first (loads the engine) | 504 ms | 872 ms | 1834 ms | 961 ms |
| Compile and elaborate, again | 173 ms | 204 ms | 1097 ms | 201 ms |
| Simulate, from pressing to the result | 839 ms | 989 ms | 4209 ms | 8294 ms |
| Simulate, the engine alone | 138 ms | 548 ms | 3021 ms | 7527 ms |
| Processor time of the simulation | 605 ms | 1558 ms | 6615 ms | 8913 ms |
| Memory of the compiler at most | 73 MB | 149 MB | 161 MB | 145 MB |
| Memory of the simulator at most | 84 MB | 167 MB | 204 MB | 165 MB |
| Memory of the app's own process | 285 MB | 286 MB | 291 MB | 294 MB |

**Intel**: a virtual Mac with a Core i7-8700B at 3.2 GHz, 4 cores and 14 GB (commit `631fb24`)

| | |
| --- | --- |
| First start, file cache emptied | 13.2 s |
| Start again, median of 5 | 953 ms (842 ms to 1009 ms) |
| A 100 MB waveform, until it is drawn | 8919 ms |
| Files the app wrote for all of this | 4 MB |

| | small | medium | large | workload |
| --- | ---: | ---: | ---: | ---: |
| Files, lines | 2, 16 | 28, 627 | 604, 13,875 | 20, 443 |
| Import the folder | 3663 ms | 1041 ms | 4992 ms | 1484 ms |
| Open the project | 1818 ms | 792 ms | 2137 ms | 781 ms |
| Search every file | 306 ms | 103 ms | 1185 ms | 92 ms |
| A key until the next picture, median | 33 ms | 33 ms | 34 ms | 33 ms |
| A key until the next picture, 95 of 100 | 39 ms | 103 ms | 136 ms | 36 ms |
| Save | 158 ms | 64 ms | 1588 ms | 109 ms |
| Compile and elaborate, first (loads the engine) | 813 ms | 2651 ms | 4012 ms | 797 ms |
| Compile and elaborate, again | 463 ms | 689 ms | 1966 ms | 158 ms |
| Simulate, from pressing to the result | 1950 ms | 6645 ms | 7650 ms | 12.6 s |
| Simulate, the engine alone | 554 ms | 3686 ms | 5753 ms | 11.9 s |
| Processor time of the simulation | 2080 ms | 8751 ms | 12.3 s | 14.0 s |
| Memory of the compiler at most | 58 MB | 90 MB | 115 MB | 123 MB |
| Memory of the simulator at most | 68 MB | 95 MB | 191 MB | 136 MB |
| Memory of the app's own process | 92 MB | 91 MB | 98 MB | 105 MB |

The newest numbers of both Macs are in `bench.md` of each *Mac app* run on GitHub.

Sync: 56 ms for a small project against a test copy of the service on the same computer. With the real service it is the internet that takes the time; that wasn't measured.

These are single runs on shared virtual machines at GitHub. They show the order of size, not what another Mac does.

## Tests

The last change (`631fb24`) passed everything on the Intel Mac. The Apple silicon Mac last ran the change before it (`dd1accf`), where all passed but two steps: reopening the right files after a restart, a fault that is now repaired, and installing an update, where the test itself was wrong. GitHub had no free Apple silicon Mac to repeat them, so the result is on pull request #50.

Native unit tests, and the app driven through its screens in seven suites: the app itself, engines, projects and Git, accounts, sync,
releases and failures, measurements. The website's unit, database and browser suites run on the same change. See [desktop/README.md](../desktop/README.md).

## Known issues

- A run sent to the account later carries the time it was sent, not the time it ran.
- With no free space at all, a project can't be opened. The app says why, and nothing is lost.
- If the Mac stops in the instant in which an update swaps the app, install it again from the disk image. Projects aren't inside the app.
- After going from a test build to a signed one, macOS asks once for the Keychain, or you sign in again.
- `chrono`, a library for dates, is no longer maintained. It has no known hole.

## Feedback from outside

**None yet.** No one outside has used it. The plan, 15 tasks and the form are in [CHIP_LAB_MAC_BETA.md](CHIP_LAB_MAC_BETA.md).

## What is left before a beta

Only Ankur can do these:

1. Review and merge pull requests #42 to #50, in order.
2. Add the redirect address and run migration 25 in Supabase, after the earlier migrations it needs ([CHIP_LAB_SYNC.md, section 9](CHIP_LAB_SYNC.md)).
3. Join the Apple Developer Program, and make the certificate, the notarization key and the updater's key
   ([exact steps](CHIP_LAB_MAC_RELEASE.md#1-what-only-ankur-can-set-up)).
4. Run **Mac release** for the channel `beta`, and go through the [short list](CHIP_LAB_MAC_BETA.md#before-each-version-goes-out) on a real Mac.
5. Say yes to the release, and invite testers.

For a stable 1.0.0: the beta's findings repaired, a test on macOS 14, and no critical or high finding open.
