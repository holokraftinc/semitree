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
| Simulation | Complete with limitations | Limits on time, memory and output, shown when reached |
| Synthesis | Complete with limitations | Generic gates. No timing, no cell library, no layout. The result stays on the Mac |
| Waveforms | Complete with limitations | VCD only, no FST |
| Local Git | Complete with limitations | https with a token. No SSH, LFS or submodules. Never tried with a real GitHub or GitLab token |
| Working offline | Complete and tested | With the internet blocked. A real night in airplane mode is Ankur's to try |
| Cloud sync | Complete with limitations | Chosen for each project. Empty folders and the archive aren't synced. Needs migration 25 |
| Conflicts | Complete and tested | |
| Crash recovery | Complete and tested | The last two seconds of typing can be lost |
| Export and import | Complete and tested | An ordinary ZIP |
| Updates | Complete with limitations | The whole way is tested with a test key. A real one needs the updater's key and an approved release |

**Not included in version 1**, and not shown in the app: UVM, concurrent assertions, coverage groups, constrained random, formal verification, timing,
layout, SSH and LFS in Git, FST, folders shared by a team, a Mac App Store version.

Engines: Icarus Verilog `s20260301` and Yosys 0.70, both as WebAssembly inside the app, checked against a list of checksums before use.

## The build

| | |
| --- | --- |
| Architectures | Apple silicon and Intel, an installer for each |
| macOS | 14 or later is required. **Only 15 was tested** |
| Size | @@SIZE@@ |
| Signing | Ad hoc. Hardened runtime on, no entitlements. **No Developer ID** |
| Notarization | **Not done.** Ready in `desktop/release.mjs`, never run |
| Gatekeeper | @@GATE@@ |
| Updates | Signed with minisign, refused otherwise. Off in test builds |
| Secrets | None found in the app, the website build or the logs |

## Acceptance

| Scenario | How it was checked | Result |
| --- | --- | --- |
| Installation | The disk image is mounted, copied to Applications, checked and started there | @@INSTALL@@ |
| Cloud | Sign in, import, turn on sync, edit in both places, results | Passed, with a test copy of the service |
| Offline | The internet is blocked while the app creates, edits, compiles, simulates and shows waveforms; sync follows | Passed, as above |
| Conflict | Both sides change one file offline; nothing is overwritten; each choice is tried | Passed |
| Git | Clone, branch, commit, push, pull, a conflict, with a local server | Passed |
| Recovery | Killed five times while typing and saving, a full disk, damaged records, an interrupted update | Passed. Source files are never deleted |
| Security | [CHIP_LAB_MAC_SECURITY.md](CHIP_LAB_MAC_SECURITY.md) | No critical or high finding open in the app |

Not checked by anybody: pulling the power plug (a kill stands in for it), a real change of network, macOS 14, a Mac without a developer's tools.

## Speed

@@BENCH@@

These are single runs on shared virtual machines at GitHub. They show the order of size, not what another Mac does.

## Tests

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
