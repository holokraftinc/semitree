# Chip Lab: Semitree branding and third-party licences

Chip Lab is presented to learners as one Semitree product. The student-facing site does not name the third-party
programs behind it, and does not describe Semitree or Chip Lab as open source. Internal code, docs, build config,
dependency manifests and logs keep the real names. The licence notices stay, on purpose, on the licences page.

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

## Licences page (allowlisted)

`/chip-lab/licences/` (public, noindex) lists each engine's software, copyright and licence, includes the MIT notice
for the code editor, and links the existing notice pages, which keep the full licence texts and source offers:
`/chip-lab/iverilog/` (GPL-2.0-or-later, complete source tarball), `/chip-lab/yosys/` (ISC, ABC, slang),
`/chip-lab/diagram/` (EPL-2.0), `/chip-lab/layouts/NOTICE.md` (Apache-2.0 Sky130). Every tool footer links to the
licences page. These pages are the only student-reachable pages allowed to name the software (`LEGAL_ALLOWLIST` in
`scripts/chip-lab/banned-terms.cjs`). Do not remove them: the GPL needs the source offer and the other licences need
the notices.

## Checks

- `npm test` runs `src/features/chip-lab/branding.test.ts`: every string literal and JSX text in the Chip Lab source
  (with a short, explicit list of internal identifiers such as `ivl.conf` or `elk.algorithm`), the ten templates'
  text and code, the layout pictures' title/desc/captions, and real compiler, simulator and synthesis output
  (run in Node) after branding.
- `npm run chip-lab:branding-audit` scans the built `out/` folder: all pages' text, titles, meta and alt text,
  `sitemap.xml`, `robots.txt`, the search index and the layout pictures. The deploy workflow runs it with
  `--chip-lab-only`: a mention fails the deploy in Chip Lab pages, the sitemap, robots and search index; elsewhere
  (CMS articles can mention tools as industry news) it is a warning to review.
- `npm run e2e:chip-lab-branding` signs in and checks 119 page states in a browser, including all ten templates'
  tabs, compile/simulate/synthesize results with raw output and logs opened, the gate diagram, error states and a
  phone viewport.

The banned list is `BANNED_TERMS` in `branding.ts`, mirrored in `scripts/chip-lab/banned-terms.cjs` (the unit test
checks they match). Add a name to both when a new library is added to a student-facing feature.
