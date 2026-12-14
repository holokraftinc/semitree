# Offline layout pictures for the Chip Lab starter templates

Chip Lab Phase 8. This folder makes the **precomputed educational layout pictures** shown with each starter template
(`public/chip-lab/layouts/`). It is run by a person, offline, when a template's design changes. The website never runs
it, and never runs a physical-design flow on a student's design.

The pictures are real: every rectangle is drawn from the GDS that LibreLane produced, and every number comes from the
run's `metrics.json`. They are still only **educational examples** of the template's original code, not a live
layout of whatever the student has typed, and not sign-off or fabrication-ready layouts (no sign-off timing, IR drop,
seal ring, padframe, foundry checks, …). The site labels them that way, and so does the picture itself.

## What it does

`generate-layouts.sh` does, for each template that has a config in `configs/<template-id>.json`:

1. **Select supported RTL**: `content/chip-lab/templates/<id>/design.v` (synthesizable Verilog-2005; testbenches are
   never used). Only templates with a config are run; all ten have one.
2. **Synthesis and physical design**: LibreLane's Classic flow with the Sky130 PDK and the `sky130_fd_sc_hd` standard
   cells: Yosys synthesis, floorplan, tap/decap insertion, PDN, placement, clock-tree synthesis (sequential designs),
   routing, filler insertion, parasitic extraction, static timing, GDS stream-out (Magic and KLayout), DRC (Magic and
   KLayout), LVS (Netgen) and antenna checks.
3. **Layout visualisation**: `render_layout.py` reads the final GDS with KLayout's Python module and draws a
   simplified, labelled SVG: the die, cells coloured by kind (logic, flip-flop, buffer, tap, filler/decap), the power
   grid, the signal wires on each metal layer and the pin names. It also copies LibreLane's own full-detail KLayout
   render (`final/render/<top>.png`) as the "All layers" view.
4. **Export**: `public/chip-lab/layouts/<id>.svg` and `<id>-detail.png`, the panel's numbers in
   `content/chip-lab/templates/<id>/layout.json`, and `public/chip-lab/layouts/manifest.json` with the tool versions,
   PDK version, every config and a SHA-256 of every published file (`write-manifest.mjs`).
5. **Gate**: a picture is published only if DRC and LVS found **zero** errors; otherwise the script stops.

Nothing large is committed: GDS, DEF, ODB, SPEF and logs stay in the work folder (`.layout-work/`, git-ignored, about
60 MB for all ten). Only the SVG (30–250 KB) and PNG (~100 KB) per template are kept.

## Running it

### With Docker (recommended on a Mac or Linux laptop)

```sh
# Docker Desktop (or another Docker engine) must be running. The first run downloads the LibreLane image
# (ghcr.io/librelane/librelane:3.0.17, a few GB) and the Sky130 PDK into ~/.ciel (about 1 GB for the parts used).
npm run layouts:generate                 # all ten templates, roughly 15–25 minutes
npm run layouts:generate -- half-adder   # one template
```

On Apple-silicon Macs the image has an `aarch64` build, so it runs natively.

### Without Docker (Nix, or tools you installed yourself)

```sh
LAYOUT_MODE=native PDK_ROOT=$HOME/.ciel npm run layouts:generate
```

Native mode needs `librelane` (pip package `librelane==3.0.17`) and its tools on the PATH: Yosys, OpenROAD (`openroad`
and `sta`), Magic, KLayout, Netgen, Verilator, and a Python with KLayout's `pya` module (`PYTHON=…`). LibreLane's own
Nix shell provides all of them. If the PDK was installed separately (for example with `ciel enable`), add
`LIBRELANE_ARGS=--manual-pdk`.

How the committed pictures were made (2026-12-14, in the Claude cloud sandbox, where the LibreLane image registry
was not reachable): native mode with LibreLane 3.0.17 from pip; Yosys, OpenROAD, Magic, KLayout, Netgen and Verilator
from nixpkgs (revision `5845f98838c97f955775009bea141c8e442b692c`); and the Sky130 PDK at the open_pdks commit LibreLane 3.0.17 pins (`8afc834…`), downloaded from the
official `fossi-foundation/ciel-releases` GitHub release and enabled with `ciel`. The exact tool versions are in
`public/chip-lab/layouts/manifest.json`. Those nixpkgs tool versions are newer than the ones the LibreLane 3.0.17
image ships; every run still passed DRC, LVS and antenna checks. Re-running with Docker gives LibreLane's own pinned
tool versions, and the pictures may differ slightly (placement and routing are not identical across versions).

### After a run

1. Look at every `public/chip-lab/layouts/*.svg` and `*-detail.png` (and ideally ask the Verilog specialist to
   review them).
2. `npm test` checks that each template has its pictures, that they say "Precomputed educational example", and that
   DRC/LVS were clean.
3. Commit the SVG/PNG files, `layout.json` files, `manifest.json` and the regenerated
   `src/features/chip-lab/templates/template-content.generated.ts`.

## Configs

`configs/<template-id>.json` is a normal LibreLane config. All ten use a fixed square die (50–100 µm), a 50 % target
placement density and a 25 µm power-grid pitch (the Sky130 default pitch is far wider than these tiny dies).
Combinational templates set `CLOCK_PORT` to `null`; sequential ones use `clk` with a 10 ns (100 MHz) clock.

## Licences

Checked on 2026-12-14 against each project's own licence file.

| Part | Licence | Redistributed here? |
| --- | --- | --- |
| SkyWater Sky130 PDK (`google/skywater-pdk`) | Apache-2.0 | No PDK files. The pictures show standard-cell outlines and metal shapes taken from layouts built with it. |
| `sky130_fd_sc_hd` standard cells (`google/skywater-pdk-libs-sky130_fd_sc_hd`) | Apache-2.0 | No library files; cell names and shapes appear in the pictures. |
| open_pdks (`RTimothyEdwards/open_pdks`) | Apache-2.0 | No. |
| LibreLane (`librelane/librelane`) | Apache-2.0 | No. |
| OpenROAD | BSD-3-Clause | No. |
| Yosys | ISC | No. |
| Magic | Permissive (Regents of the University of California notice) | No. |
| KLayout | GPL-2.0-or-later (repository licence file: GPL-3.0) | No. Output pictures of a GPL program are not covered by the GPL. |
| Netgen | GPL (used only for the LVS check) | No. |

The Apache-2.0 attribution for the Sky130 material in the pictures is in `public/chip-lab/layouts/NOTICE.md`, which
is served next to them.
