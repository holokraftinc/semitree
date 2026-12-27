# Chip Lab: Semitree branding and Third-Party Notices

Chip Lab is presented to learners as one Semitree product. The student-facing site does not name the third-party
programs behind it, and does not describe Semitree or Chip Lab as open source. Internal code, docs, build config,
dependency manifests and logs keep the real names. Since 2026-12-27 the product doesn't mention licences either: the
notices stay, on purpose, on one legal page that only the Privacy notice links.

## Names shown to learners (`src/features/chip-lab/branding.ts`, `PRODUCT`)

| Internal | Shown to learners |
|---|---|
| Icarus Verilog (ivlpp + ivl), the Compile button | Semitree RTL Compiler |
| Icarus Verilog's vvp, the Simulate button | Semitree Simulation Engine |
| Yosys (YoWASP build), the Synthesize button | Semitree Synthesis Engine |
| CodeMirror 6 | Semitree Code Editor |
| elkjs + Semitree's gate drawing | Semitree Circuit Visualizer |
| WebAssembly | Browser-based Processing Engine |
| Sky130 PDK in the template layout pictures | "130 nm standard-cell library" |

The brief's example table mapped Yosys to "RTL Compiler". In Chip Lab the Compile button runs Icarus Verilog and the
Synthesize button runs Yosys, so the names follow the buttons: compiler = Icarus, synthesis engine = Yosys.
DigitalJS and netlistsvg are not used (the diagram is Semitree's own drawing with elkjs layout), so they have no name.

## How engine output is cleaned

Everything the engines print reaches the page through the three services (`compiler-service.ts`,
`simulation-service.ts`, `yosys-service.ts`), which pass results through `brandCompileResult`,
`brandSimulationResult` and `brandSynthesisResult`. They rewrite program names in messages, raw lines, notes and logs
(for example `ivl:` becomes `Semitree RTL Compiler:`), drop the synthesis start-up banner box, and rename the gate
mapper's `ABC:` log lines. The messages themselves (file, line, text) are kept. Netlists, waveforms and statistics are
data and are never rewritten; the synthesis script view still shows the real commands (`read_verilog`, `abc -g …`),
since it is the script that ran.


Files a learner downloads (the simulation report and settings) get the product names in place of the engines' internal
ids, through `brandEngineIds`. The ids themselves are kept with saved runs and never change. Netlists and waveforms are
downloaded exactly as the engine wrote them, with its name in their header.

## Third-Party Notices (allowlisted)

`/chip-lab/licences/` (public, noindex) lists each engine's software, copyright and licence, includes the MIT notice
for the code editor, and links the existing notice pages, which keep the full licence texts and source offers:
`/chip-lab/iverilog/` (GPL-2.0-or-later, complete source tarball), `/chip-lab/yosys/` (ISC, ABC, slang),
`/chip-lab/diagram/` (EPL-2.0), `/chip-lab/layouts/NOTICE.md` (Apache-2.0 Sky130). The address keeps its old name,
because copies of the software already point to it. The one link to it is at the end of the Privacy notice; tool footers
and the introduction no longer link it. These pages are the only student-reachable pages allowed to name the software (`LEGAL_ALLOWLIST` in
`scripts/chip-lab/banned-terms.cjs`). Do not remove them: the GPL needs the source offer and the other licences need
the notices.

`/chip-lab/licences/libraries.txt` has the copyright and licence text of every library in the website's own pages
(React, Next.js, Three.js and so on). It is written after each build from what webpack put into the pages
(`scripts/legal/list-packages.mjs`, `write-notices.mjs`), so new libraries are included by themselves. A library whose
licence can't be found stops the build.

## Checks

- `npm run legal:notices` (part of every build, and once more in the deploy) fails if a notice, licence text or the GPL
  source archive is missing from the build, or if the Privacy notice no longer links the notices.
- `npm test` runs `src/features/chip-lab/branding.test.ts`: every string literal and JSX text in the Chip Lab source
  (with a short, explicit list of internal identifiers such as `ivl.conf` or `elk.algorithm`), the ten templates'
  text and code, the layout pictures' title/desc/captions, and real compiler, simulator and synthesis output
  (run in Node) after branding.
- `npm run chip-lab:branding-audit` scans the built `out/` folder: all pages' text, titles, meta and alt text,
  `sitemap.xml`, `robots.txt`, the search index and the layout pictures. The deploy workflow runs it with
  `--chip-lab-only`: a mention fails the deploy in Chip Lab pages, the sitemap, robots and search index; elsewhere
  (CMS articles can mention tools as industry news) it is a warning to review.
- `npm run e2e:chip-lab-branding` signs in and checks every page state in a browser, including all ten templates'
  tabs, compile/simulate/synthesize results with raw output and logs opened, the gate diagram, error states and a
  phone viewport.

The banned list is `BANNED_TERMS` in `branding.ts`, mirrored in `scripts/chip-lab/banned-terms.cjs` (the unit test
checks they match). Add a name to both when a new library is added to a student-facing feature. The list also has licence wording
("licences", "third-party software", "powered by"), so that it can't come back into the product by accident.
