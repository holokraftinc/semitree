# Chip Lab starter templates (Phase 8)

Ten ready-to-run Verilog examples for beginners, each with a learning objective, difficulty, design, testbench,
expected result, explanation, synthesis statistics recorded from a real Yosys run, and a precomputed Sky130 layout
picture.

| # | Template | Id | Top module | Difficulty | Testbench checks | Yosys gates / flip-flops | Sky130 layout: logic cells / flip-flops, die |
| - | --- | --- | --- | --- | --- | --- | --- |
| 1 | AND gate | `and-gate` | `and_gate` | Beginner | 4 | 1 / 0 | 4 / 0, 50 µm |
| 2 | OR and NOT gates | `or-not-gates` | `or_not_gates` | Beginner | 4 | 2 / 0 | 6 / 0, 50 µm |
| 3 | Half adder | `half-adder` | `half_adder` | Beginner | 4 | 2 / 0 | 6 / 0, 50 µm |
| 4 | Full adder | `full-adder` | `full_adder` | Beginner | 8 | 5 / 0 | 10 / 0, 50 µm |
| 5 | Four-bit counter | `four-bit-counter` | `counter4` | Intermediate | 5 | 6 / 4 | 25 / 4, 60 µm |
| 6 | Shift register | `shift-register` | `shift_register` | Intermediate | 6 | 0 / 4 | 26 / 4, 60 µm |
| 7 | Multiplexer | `multiplexer` | `mux4` | Beginner | 8 | 32 / 0 | 26 / 0, 60 µm |
| 8 | Comparator | `comparator` | `comparator4` | Intermediate | 4 (incl. all 256 pairs) | 20 / 0 | 26 / 0, 60 µm |
| 9 | Finite-state machine | `sequence-detector-fsm` | `seq_detector_101` | Advanced | 5 | 8 / 4 | 20 / 4, 60 µm |
| 10 | Simple register bank | `register-bank` | `register_bank` | Advanced | 7 | 119 / 32 | 224 / 32, 100 µm |

Layout cell counts include the buffers and hold-fixing delay cells the flow adds. Numbers from `content/chip-lab/templates/<id>/synthesis.json` (Yosys 0.70 via YoWASP 0.70.1258, the same engine and
script as the Synthesize button) and `layout.json` (LibreLane 3.0.17, Sky130). The template ids are stored in a saved design's `template_id`; never rename one.

## Where things are

- `content/chip-lab/templates/<id>/`: `template.json` (title, difficulty, objective, concepts, expected result,
  explanation, "try this"), `design.v`, `testbench.v`, and two generated files: `synthesis.json` and `layout.json`.
- `src/features/chip-lab/templates/`
  - `template-schema.ts`: types and the completeness check.
  - `template-content.generated.ts`: generated from the content folder (`npm run chip-lab:templates`).
  - `template-registry.ts`: the list, search, difficulty filter, files for a new design.
  - `TemplateBrowser.tsx`: the browser on the Chip Lab home page (search, difficulty chips, cards, detail dialog,
    "Open in editor").
  - `TemplateDetail.tsx`: guide, code preview, recorded synthesis statistics, layout.
  - `LayoutPanel.tsx`: the layout picture (simplified / all layers), colour key, numbers, and "How to read a chip
    layout" (floorplan, cells, routing, checks) for beginners. Labelled as a precomputed educational example. If the
    picture fails to load it shows a message, and the template still works.
- `public/chip-lab/layouts/`: `<id>.svg`, `<id>-detail.png`, `manifest.json`, `NOTICE.md`.
- `scripts/chip-lab/verify-templates.mts`: runs every template through the real compiler, simulator and Yosys and
  writes `synthesis.json`.
- `scripts/layouts/`: the offline LibreLane + Sky130 pipeline (`generate-layouts.sh`, `render_layout.py`,
  `write-manifest.mjs`, `configs/`, `README.md`).

## How it behaves

- **Open in editor** (template browser) makes a new design in the account named after the template, with the design
  and testbench in the editor's two tabs and `template_id` set. The New design form's "Start from" list also offers
  the ten templates (the older simulator examples are still there).
- **Reset to template** (design toolbar, only on designs made from a template) asks first, then puts the original
  design and testbench back in both tabs as undoable edits. Nothing is saved until the learner saves; Undo in each tab
  brings their code back; saved versions stay in the history.
- **Template guide** (design toolbar) opens the same detail view on a design made from a template.
- Only the browser runs the compiler, simulator and Yosys. Layout pictures are static files; no physical-design flow
  ever runs for a learner's design.

## Changing a template

1. Edit the files in `content/chip-lab/templates/<id>/`.
2. `npm run chip-lab:verify-templates` (compile, simulate to PASS, synthesize; rewrites `synthesis.json`).
3. If `design.v` changed, regenerate its layout: `npm run layouts:generate -- <id>` (see `scripts/layouts/README.md`).
   Until then the picture shows the previous code, so don't skip this.
4. `npm run chip-lab:templates`, then `npm test`.

## Tests

- `npm test`: `src/features/chip-lab/templates/templates.test.ts`: registry, search, filters, completeness, generated
  file in sync, pictures present and labelled, DRC/LVS clean; and every template through the real Icarus wasm and
  Yosys, with the statistics compared to the recorded ones.
- `npm run build:accounts-e2e && npm run e2e:chip-lab-templates` (`SHOTS_DIR=…` for screenshots): browser test of
  all ten templates (open, both tabs, compile, simulate PASS, synthesize with the recorded numbers), search and
  filters, Reset to template with Undo, the guide on a design, a failed picture, and iPhone 14 / Pixel 7 layouts.
