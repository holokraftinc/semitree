# Compiling, simulating, synthesizing and waveforms on the Mac, offline

How Semitree Chip Lab for macOS runs RTL work on the Mac itself, what is inside the app for that, how it was tested, and what it
doesn't do. The app is described in [CHIP_LAB_MAC_APP.md](CHIP_LAB_MAC_APP.md), projects in
[CHIP_LAB_MAC_PROJECTS.md](CHIP_LAB_MAC_PROJECTS.md).

1. [Bundled engine inventory](#1-bundled-engine-inventory)
2. [Licences and redistribution](#2-licences-and-redistribution)
3. [Apple Silicon and Intel](#3-apple-silicon-and-intel)
4. [Offline dependency manifest](#4-offline-dependency-manifest)
5. [Offline test evidence](#5-offline-test-evidence)
6. [Compile and simulation times](#6-compile-and-simulation-times)
7. [Execution security](#7-execution-security)
8. [Known limitations](#8-known-limitations)

## 1. Bundled engine inventory

No engine was replaced and none was added. The app uses the website's engines, the same files byte for byte, so a design gives the same
answer in both places. They are WebAssembly, so nothing has to be installed and no compiler, Node or Homebrew is called.

| What | Software and version | Where it runs |
| --- | --- | --- |
| Compiler and preprocessor | Icarus Verilog `s20260301-wasm1` (`ivl`, `ivlpp`) | a process of its own |
| Simulator | Icarus Verilog `s20260301-wasm1` (`vvp`) | a process of its own |
| Synthesis | Yosys 0.70 with ABC and yosys-slang (`@yowasp/yosys` 0.70.1258) | a process of its own |
| Structure and module analysis | Yosys, the same file | a process of its own |
| Waveform reading, search and toggle coverage | Semitree's own (`wave.worker.ts`) | a worker in the page |
| Waveform viewer | Semitree's own | the page |
| Gate diagram | elkjs 0.12.2 | a worker in the page |
| Editor, highlighting, search, shortcuts | CodeMirror 6 (view 6.44.3) | the page |

**Why no native programs.** Phase 0 compared both ways. A native Icarus Verilog and Yosys would be two more programs for each processor to
build, sign and keep up to date, would answer slightly differently from the website, and would read and write files with the user's rights.
The WebAssembly ones can touch only the files they are handed in memory. What they cost in speed is in [section 6](#6-compile-and-simulation-times).

**How a job runs**

```
page ──► service (the website's)  ──► execution manager (Rust, engine.rs) ──► engine process
         refuses what is over a       starts, watches, limits and ends         a hidden window whose page hosts
         limit, ends a run that       the process; keeps the last 50           the website's own worker, and
         takes too long, Stop         job reports                              nothing else
```

- `platform/engines.ts` is the only seam: the website starts a web worker there, the app asks the execution manager.
- An engine stays for the next run, so only the first one loads. After five minutes with nothing to do it is ended. The simulator is the
  exception while its page is open, because it holds the last waveform.
- A process that dies, hangs or grows too large ends alone. The page says what happened, and the next run starts a new one.
- Nothing runs in the app's own process, and there are no temporary files: sources and results are passed in memory.

**What is kept on the Mac for each run** (`runs` in `chip-lab.sqlite3`, files under `projects/<id>/runs/<run>/`)

| | |
| --- | --- |
| Identity | Run id, project id, project revision, Git branch and commit |
| Inputs | SHA-256 of every source, the exact inputs, the configuration (tops, macros, parameters, include folders, limits) |
| Engine | Name and version, and an execution report: process id, start, loading time, run time, processor time, highest memory, how it ended |
| Outcome | Compile status and simulation status apart from each other, checks passed and failed, messages, log |
| Files | Waveform (gzip VCD, the last 20), netlist of a synthesis |

"Compiled" is never shown as "simulated". A simulation without any check says that it finished and that nothing was checked.
Runs have the fields that the account's runs have, so a later phase can send them to the same project
([limits](#8-known-limitations) names the columns the account still needs).

## 2. Licences and redistribution

Everything below may be given away inside an app, for money or not, under the terms named. The notices are in the app under Settings,
Third-party licences, and open without the internet.

| Part | Licence | What it asks for, and where that is |
| --- | --- | --- |
| Icarus Verilog (WebAssembly) | GPL-2.0 or later | Licence text and complete source code: `COPYING.txt`, the source archive, the build script and checksums are in the app, `/chip-lab/iverilog/` |
| Yosys, YoWASP, yosys-slang | ISC | Notice: `/chip-lab/yosys/` |
| ABC, slang, other parts of Yosys | ABC's own permissive licence, MIT and others | Notice: `/chip-lab/yosys/` |
| elkjs | EPL-2.0 | Notice and where the source is: `/chip-lab/diagram/` |
| CodeMirror, Lezer | MIT | Notice: licences page |
| PDF.js (notices only, the reader itself is not used offline) | Apache-2.0 | Notice: `/chip-lab/pdf-text/` |
| Pictures of template layouts (SkyWater Sky130) | Apache-2.0 | Licences page |
| libgit2 1.9.8 | GPL-2.0 with linking exception | Licence and where the source is: `/licences/libgit2.txt` |
| zlib, for libgit2 | zlib licence | Notice: in `/licences/libgit2.txt` |
| SQLite | Public domain | nothing |
| Tauri and 250 Rust libraries, React, Next.js | mostly MIT or Apache-2.0; five are MPL-2.0 | The licence text of every library, collected from its own package at each build: `/licences/libraries.txt` |
| Templates, test designs, waveform viewer, icons | Semitree's own | nothing |

- The GPL parts are separate programs. Semitree's pages hand them source text and read their output; none of Semitree's code is compiled into
  them or the other way round. That is how the website uses them too. **This is a reading of the licences by an engineer, not legal advice.**
  Have a lawyer confirm it before the app is sold.
- `libraries.txt` is new in this phase and lists what is really in the build: `desktop/web/next.config.mjs` writes down which packages the
  pages were made from, and `cargo tree` says the same for the Mac side. 14 Rust libraries and one npm package come without a licence file; the text names their
  authors, licence and source.
- No commercial simulator, no Verilator, no process design kit beyond the pictures, and no font files are included.

## 3. Apple Silicon and Intel

Version 1 supports **both**, as two separate apps, on **macOS 14 or later**.

| | Apple Silicon | Intel |
| --- | --- | --- |
| The app's program | arm64 only | x86_64 only |
| Engines | the same WebAssembly files, compiled for the processor by macOS when they load | the same |
| Tested on | GitHub's `macos-15` | GitHub's `macos-15-intel` |
| Hardware | any M-series, 8 GB of memory | 8 GB of memory |

- There is one program in each app and no helper program, so an ARM program can't end up in an Intel app by mistake. The build checks this:
  `check-app.sh` reads the processor of the finished program (`lipo`), looks for any other program or library inside the app, and lists what it links.
- It links only libraries that are part of macOS. The same script checks that. It found a real mistake: since Phase 3 the
  app was linked with Homebrew's OpenSSL, which nothing in it uses, so it could not have started on a Mac without Homebrew. The build machine has
  Homebrew, so every other test passed. OpenSSL is no longer linked, and zlib is built in (`desktop/src-tauri/.cargo/config.toml`, `Cargo.toml`).
- The app is about 35 MB: pages and engines are inside its program, compressed. A universal app (one download for both) is possible and would be
  about twice that. It wasn't made, so that each build is small and tested on the processor it is for.
- **Signing**: both are signed ad hoc, so macOS asks for confirmation the first time (System Settings, Privacy & Security, Open Anyway). Developer
  ID and notarization need an Apple Developer account and are a later phase. WebAssembly runs in Apple's own WebKit process, so the app itself needs no
  JIT entitlement for the hardened runtime.

## 4. Offline dependency manifest

`desktop/build-web.mjs` writes `offline-manifest.json` into the app: every file with its size and SHA-256, by part. The build fails if a part
is empty.

| Part | Version | Files | Size |
| --- | --- | --- | --- |
| Compiler | s20260301-wasm1 | 4 | 2.1 MB |
| Simulator | s20260301-wasm1 | 2 | 1.3 MB |
| Synthesis | 0.70.1258 | 6 | 79.9 MB |
| Waveforms | the app's | 1 | 7 KB |
| Gate diagram | 0.12.2 | 1 | 1.5 MB |
| Code editor | 6.44.3 | 2 | 0.2 MB |
| Templates and their pictures | the app's | 23 | 2.0 MB |
| Licences and sources | the app's | 14 | 2.8 MB |
| Pages | the app's | 73 | 2.2 MB |
| **Together** | | | **92.1 MB** |

**The readiness check** (Settings, Working offline) runs at every start, in the background. It
reads each file as the app will serve it and compares its SHA-256 with the manifest, checks that the folders for projects and for the app's
data can be written to, and that there is room on the disk. If something is missing or changed, it says which part
and that the app must be installed again. It never downloads anything.

**Test the engines**, on the same page, compiles, simulates and synthesizes 46 designs with known answers on the Mac it runs on.

**Nothing is loaded from the internet.** The pages' content policy allows only the app's own files, so a script, font or request from anywhere
else is refused by WebKit, whatever the code does. The app talks to the internet in two cases, both from the Mac side and both asked for by the person:
signing in to an account, and Git with a server.

## 5. Offline test evidence

`.github/workflows/mac-app.yml` builds the app on an Apple Silicon and an Intel Mac. The internet is then blocked by the system's firewall,
the workflow checks that it really is, and the app is driven through its own windows.

The complete run on both processors, with the internet blocked, on macOS 15.8.3 (26 December 2026, commit `aae692d`):

| | Apple Silicon | Intel |
| --- | --- | --- |
| Native side: records, files, Git, limits, readiness check | 70 of 70 | 70 of 70 |
| Create, edit, compile, simulate, synthesize in the app; quit and open again | 22 of 22, 2 of 2 | 22 of 22, 2 of 2 |
| Engines, waveforms, Stop, crash, readiness; open again | 19 of 19, 2 of 2 | 19 of 19, 2 of 2 |
| Designs with known answers (one of those steps) | 46 of 46 | 46 of 46 |
| Projects, Finder and Git; open again | 35 of 35, 5 of 5 | 35 of 35, 5 of 5 |
| Accounts; working offline when signed in | 20 of 20, 8 of 8 | 20 of 20, 8 of 8 |

The Git and accounts rows use test servers on the same Mac. The website's own suites, 18 in a browser and 1,261 unit tests, pass unchanged.

**Designs with known answers.** They run in the app through the same code as the editor's buttons.

| Asked for | Test designs |
| --- | --- |
| AND gate, OR gate, half adder, full adder | All input combinations, and once more with a mistake in the design, where the checks must fail. Synthesis must give the known cells |
| Counter with reset and rollover | Counting, enable, rollover, reset; its waveform is compared with a known SHA-256; synthesis gives four flip-flops |
| Several files | A ripple adder of full adders (512 sums) |
| Header and include folder | `include` from an include folder; a missing include file is an error |
| Parameters | An override; an override of a parameter that doesn't exist is an error |
| SystemVerilog | Package, enum, `always_ff`, `always_comb`; a state machine with immediate assertions |
| Invalid sources | Syntax error, unknown port, module declared twice, unsupported features named as such |
| Missing module, missing top | Errors at the right place |
| Failing testbench | Ends with `$fatal`: compiled, simulated, failed |
| Simulation that never ends | Stopped at its simulated-time limit, at its real-time limit, and by Stop |
| Large design | 401 files and a testbench, 2 MB of source |

Then, in the app's windows: compile, simulate, synthesize, a gate diagram, a 95 MB waveform, Stop, an engine killed from outside in the
middle of a run, and everything still there after a restart.

**Not done here: a Mac in airplane mode with a person in front of it.** GitHub's Macs are real Macs, but they are reached through their network, so the
internet was blocked by the firewall instead of switched off. To do it yourself:

1. Install the app and open it once. Turn Wi-Fi off.
2. Settings, Working offline: every part should say Ready. Choose Test the engines. It takes about a minute.
3. New project from a template, Compile, Simulate, open the waveform. In the Simple view, Synthesize.
4. Quit, open the app again: the project and its results are there.

Run the tests: `node desktop/test-engines.mjs` (see [desktop/README.md](../desktop/README.md)).

## 6. Compile and simulation times

Measured by the test above, in milliseconds from pressing the button to the answer on the page. "First" includes starting the process and
loading the engine; later runs reuse it. GitHub's Macs are virtual machines with few processors; a MacBook should be faster.

| | Intel (Core i7-8700B, GitHub) | Apple Silicon (virtual M1, GitHub) |
| --- | --- | --- |
| First compile | 570 | 325 |
| A small compile after that (median) | 39 | 45 |
| Compile of 402 files, 2 MB | 1167 | 534 |
| First simulation, with its compile | 886 | 510 |
| A small simulation after that (median) | 107 | 52 |
| The same 402 files simulated | 1509 | 478 |
| First synthesis | 4139 | 2079 |
| A small synthesis after that (median) | 513 | 215 |
| Stop, until the engine's process is gone | 86 | 151 |
| Opening a 95 MB waveform | 9,697 | 4,510 |
| Longest the page was late during a busy simulation | 14 | 13 |
| Reading and comparing every bundled file | 879 | 351 |

Highest memory of an engine's process: compiler 175 MB, simulator 165 MB, synthesis 475 MB, all well under the limits. The first synthesis varies:
2 to 14 seconds in the runs so far, nearly all of it loading. `engine-cases.json` of each run has every case.

## 7. Execution security

Source code is treated as untrusted: a project from the internet must not be able to do anything to the Mac by being compiled or simulated.

| Asked for | How it is done |
| --- | --- |
| Isolation | Each engine is WebAssembly inside a worker, inside a hidden window with its own WebKit process. macOS starts that process in Apple's sandbox for web pages |
| No shell, no program | No engine and no page can start a program. The app itself starts only macOS's `open`, to show a web link in the browser or a folder in Finder, never through a shell |
| Arguments | An engine gets a list of arguments built by the website's code, not a command line. Names of macros, parameters, modules and files are checked first |
| Files | An engine sees only the texts of its job, in memory. `$fopen`, `$readmemh` and `include` find those and nothing else on the Mac |
| Network | The content policy refuses every address but the app's own |
| What an engine may call | Three commands: I am ready, here is a result, I failed. Project, file, account and window commands are refused |
| Output paths | The app chooses them from ids that it checks. No name from a source file or an engine becomes a path |
| Imported programs and scripts | Never run. A project is only text files; anything else is left out or left alone |
| Stop | Ends the process, also in the middle of a loop that never lets time move on |

**Limits**

| | Compiler | Simulator | Synthesis and analysis |
| --- | --- | --- | --- |
| Time | 60 s | 15 s, up to 30 minutes if chosen | 60 s |
| Simulated time | | 1 ms in steps of 1 ps, up to 1 s if chosen | |
| If the page itself hangs | 75 s | 30 minutes | 75 s |
| Memory of the engine | 2 GB | 512 MB | 4 GB (WebAssembly's own limit) |
| Memory of the process | 2 GB | 2 GB | half of the Mac's, between 2 and 4 GB |
| Input | 1,000 files, 10 MB | the same | 8 files, 400,000 characters |
| Output | 100,000 characters | 1,000,000 characters, and 32 MB or 2,000,000 changes of waveform | 8,000,000 characters of netlist |

At most 12 engines run at once. An engine uses one processor core at a time.

**Checked by the tests**: from inside an engine, reading a project, saving a file, starting another engine, the account, the file system, a shell,
and two addresses (one on this Mac, one on the internet) are all refused.

**Where this ends**

- The app itself is not in the macOS App Sandbox: it opens folders the person chooses and runs with the person's rights. The isolation of
  engines is WebKit's, and as good as WebKit's.
- The memory of a process is looked at four times a second, so it can go over its limit for a moment. The limits inside the engine are exact.
- There is no limit on processor use, only on time. The app stays usable because engines are other processes.
- Which process belongs to an engine is asked with a WebKit name that Apple doesn't document. The app asks first whether it exists. If a later macOS
  drops it, memory limits and process reports stop, Stop closes the window instead, and everything else works.
- The waveform reader and the gate diagram run in workers of the page. They read files, they don't run source code.

## 8. Known limitations

**Languages**
- Verilog-2005 and the part of SystemVerilog that the engines support. Not UVM, concurrent assertions, classes with randomization, covergroups or
  formal checks. The app names an unsupported feature instead of failing silently.
- Synthesis and the compiler are different programs and don't accept exactly the same SystemVerilog.

**Simulation and waveforms**
- Waveforms are VCD. FST files are not written or read.
- 32 MB of waveform from a run, and files up to 256 MB from disk. Files are read into memory, so a very large one needs time and memory.
- Two-state speed of a compiled simulator can't be expected from an interpreter: long simulations of large designs take minutes, and 30 minutes is the most.

**Synthesis**
- It works on the Design tab of the Simple view, as on the website, up to 8 files. The project workspace has no Synthesize button there or here.
- The result is a generic netlist with its statistics. No timing, no area in a real process, no placement, routing or tape-out.

**The Mac app**
- Signed ad hoc (see [section 3](#3-apple-silicon-and-intel)). No updates by itself.
- Results aren't sent to the account. Its tables have no place for the execution report, and don't know the kind "synthesize" or a netlist. Project files
  can be synchronized: [CHIP_LAB_SYNC.md](CHIP_LAB_SYNC.md).
- Now and then macOS doesn't start an engine's process, seen once on a busy test Mac. The app notices after 15 seconds and starts it again, up to twice.
- The first synthesis after a start loads 80 MB of engine, which takes some seconds.
- Specifications and reports still need the account, and say so.
