# Semitree — Semiconductor Model Specification

> **Status:** Phase 0 specification, 2026-11-29. Not implemented. This is
> System 3 (model library) in [MASTER_ARCHITECTURE.md](./MASTER_ARCHITECTURE.md);
> the engine that renders these models is in
> [3D_ENGINE_ARCHITECTURE.md](./3D_ENGINE_ARCHITECTURE.md).
>
> **Numbers in this document are indicative public-domain ranges for planning.**
> Every default value gets a cited source and a content review before it ships
> (§10). None of them is presented to learners as exact data for a specific
> commercial product.

## 1. Purpose

The model library (`src/lab/models/`) turns **parameters into geometry and
behaviour** for every lab. Models are:

- **Procedural and parametric.** Geometry is generated in TypeScript from
  dimensions, so a learner can change fin width or metal pitch and the model
  rebuilds. No static images or placeholder meshes stand in for a model.
- **Pure first.** Each model has a pure builder (`build(params) → ModelDescriptor`)
  that is unit-tested without WebGL, plus a thin R3F renderer.
- **Self-describing.** Each model carries units, fidelity, sources and a part
  registry, so the UI can label, explain and qualify everything it shows.

## 2. Fidelity and honesty rules

| Fidelity | Meaning | UI badge (example wording) |
|---|---|---|
| `schematic` | Arrangement and relationships are correct; proportions are not | "Schematic — not to scale" |
| `proportional` | Relative proportions follow cited typical values; absolute values are illustrative | "Proportions indicative, based on [source]" |
| `to-scale` | Dimensions follow cited values for a stated class of device or node | "Dimensions to scale for a typical [class], per [source]" |
| `computed` | A displayed quantity is calculated from a named model | "Computed with [model]; ignores [limits]" |

Rules:

1. Every scene, part and displayed number has a fidelity and at least one source.
2. Wording: use "visualisation", "model" or "simplified model". Use
   "simulation" only for `computed` values, and always name the model and its
   limits (e.g. "long-channel square-law model; no short-channel effects,
   no quantum confinement").
3. Process "node" names (5 nm, 3 nm) are marketing labels, not a physical
   gate length; the UI says so wherever a node is mentioned.
4. Exaggeration for visibility (e.g. thickening a 1 nm oxide) is allowed only
   when the badge says "exaggerated for visibility" and the scale bar shows the
   true value.
5. Colours are a material legend, not real appearance; the legend says so.
6. No vendor-specific die shots or proprietary layouts are reproduced; floorplans
   are generic.

## 3. Model contract

```ts
export interface ParamSpec {
  key: string; label: string;
  unit: UnitId;                 // from src/lib/units
  default: number; min: number; max: number; step?: number;
  source: SourceId;             // §9
  note?: string;
}

export interface PartSpec {
  id: string;                   // stable, used by notes, bookmarks, tours
  label: string;
  material: MaterialId;         // §4
  layer: number;                // for explode / isolate ordering
  explode: [number, number, number];
  contentKey?: string;          // src/lab/content entry
  lessonSlug?: string;          // SEMI_LESSONS link
  fidelity: Fidelity;
}

export interface ModelSpec<P> {
  id: string;                   // e.g. "transistor/finfet"
  version: number;
  params: ParamSpec[];
  build(params: P): ModelDescriptor;   // pure: boxes, extrusions, instances, part ids
  fidelity: Fidelity;
  sources: SourceId[];
  limitations: string[];        // shown in the info panel
}
```

`ModelDescriptor` is renderer-agnostic (primitives, transforms, instance
buffers, part ids), so a future renderer or a 2D cross-section view can reuse it.

## 4. Material legend

| Id | Material | Typical role |
|---|---|---|
| `si` | Crystalline silicon | Substrate, fins, channels |
| `si-n`, `si-p` | Doped silicon (n / p) | Source/drain, wells |
| `poly-si` | Polysilicon | Gate (older planar), dummy gate |
| `sio2` | Silicon dioxide | Gate oxide (older), STI, interlayer dielectric |
| `high-k` | Hafnium-based high-k dielectric | Gate dielectric (modern) |
| `metal-gate` | TiN / work-function metals | Gate (HKMG) |
| `sin` | Silicon nitride | Spacers, etch stop |
| `w` | Tungsten | Contacts |
| `cu` | Copper | Interconnect lines and vias |
| `low-k` | Low-k dielectric | Interconnect insulation |
| `solder` | Tin-based solder | Package balls, C4 bumps |
| `cu-pillar` | Copper pillar | Fine-pitch bumps |
| `substrate` | Organic package substrate | Package |
| `mold`, `lid`, `tim` | Mold compound, heat spreader, thermal interface material | Package |
| `photoresist` | Photoresist | Fabrication lab |

The palette maps to site tokens where sensible and stays distinguishable in
light and dark mode and for common colour-vision deficiencies.

## 5. Chip Explorer: six levels

| Level | Subject | Parts (examples) | Typical scale | Indicative parameters | Fidelity |
|---|---|---|---|---|---|
| **1. Package** | Packaged chip on a board | Lid / heat spreader, TIM, die, underfill, C4 bumps, substrate, BGA solder balls, PCB patch | mm | Package 10–50 mm side; BGA pitch 0.4–1.0 mm; flip-chip bump pitch ~100–200 µm | proportional |
| **2. Die & floorplan** | The silicon die from above | CPU cores, GPU block, L2/L3 cache (SRAM), memory controller, I/O ring, PHYs, power grid | mm | Die area 50–800 mm² (`dieArea`, `diePerWafer` existing functions) | schematic (generic floorplan) |
| **3. Functional block** | Zoom into a core / SRAM | Standard-cell rows, power rails, SRAM bit-cell array, routing channels | µm | Cell height in tracks (e.g. 6–9 tracks × metal pitch) | schematic |
| **4. Gates & interconnect** | CMOS gate layout and the metal stack | Inverter / NAND2 layout, contacts, M1…Mx lines, vias, dielectric | 10 nm – µm | Tight-pitch metal ~20–40 nm on advanced nodes, thicker global metals µm; `interconnectResistance`, `interconnectRcDelay` | proportional → to-scale where sourced |
| **5. Transistor** | A single device (§6) | Gate, gate dielectric, spacers, source/drain, channel, fin/nanosheets, STI, contacts | nm | See §6 | to-scale where sourced; dielectric exaggerated with badge |
| **6. Material** | Inside the silicon | Diamond-cubic Si lattice (a ≈ 0.543 nm), dopant atoms (P, B), Si/SiO₂ interface, link to band diagram | Å | Doping 10¹⁵–10²⁰ cm⁻³ (`carrierConcentration`, `varshniBandgap`) | schematic lattice; band/carrier values computed |

Each level declares: part registry, camera presets, scale bar unit, fidelity
badge, linked lessons (e.g. Level 6 → "What is a semiconductor?", "Doping",
"Energy bands"; Level 5 → MOSFET lessons; Level 1 → packaging path) and the
matching 2D tools (e.g. Level 2 → die-per-wafer; Level 4 → interconnect RC delay;
Level 6 → bandgap explorer).

Interactions on every level: rotate, zoom, explode layers, isolate a layer,
cross-section, click a part for its panel, "go deeper" into the next level at
the selected part.

## 6. Transistor models (Transistor Lab and Level 5)

| Model | Structure | Indicative parameters | Notes |
|---|---|---|---|
| `transistor/planar` | Planar bulk MOSFET: gate over a flat channel, STI, S/D, spacers | L<sub>g</sub> 20–250 nm, oxide (EOT) ~1–5 nm, W from W/L | Era-appropriate: poly-Si/SiO₂ for older, HKMG for later |
| `transistor/finfet` | Gate wraps three sides of vertical fins | Fin width ~5–10 nm, fin height ~40–55 nm, fin pitch ~25–50 nm, 1–4 fins, gate pitch ~45–60 nm | Effective width ≈ fins × (2·H + W) |
| `transistor/gaa` | Gate-all-around nanosheets | 2–4 sheets, sheet thickness ~5–7 nm, sheet width ~15–50 nm, vertical spacing ~10 nm | Inner spacers shown |

**Behaviour (computed, named model).** Controls: device type (n/p), V<sub>GS</sub>,
V<sub>DS</sub>, V<sub>th</sub>, temperature. Values come from the **existing**
functions in `src/lib/calculations/semi` (`mosfetDrainCurrent` square-law,
`mosThresholdVoltage`, `subthresholdSwing`, `thermalVoltage`), the same ones the
2D MOSFET I–V and subthreshold explorers use. Visual mapping:

- Channel shading ∝ computed inversion level (off / weak / strong inversion).
- Carrier particles flow source → drain at a speed ∝ computed I<sub>D</sub>
  (log-scaled, labelled as illustrative motion, not carrier velocity).
- Depletion region and pinch-off drawn schematically in saturation.
- Live readout: I<sub>D</sub>, region (cut-off / linear / saturation), with a
  mini I–V plot linking to the 2D explorer.

**Stated limitations** (shown in panel): long-channel square-law model; no
short-channel effects, velocity saturation, DIBL or quantum confinement;
FinFET/GAA use an effective-width approximation; illustrative, not TCAD.

**Switching experiment:** a CMOS inverter mode drives V<sub>in</sub> 0 → V<sub>DD</sub>
and shows which device conducts, linking to the logic lab.

## 7. Fabrication lab models

The wafer cross-section is a **layer-stack model**: a 2.5D grid of columns,
each a list of material layers, transformed by process operations. It is
rendered in 3D (extruded slab with a cut face) and is pure TS underneath.

| Operation | Effect on the stack | Parameters (existing functions) |
|---|---|---|
| `oxidise` | Grow SiO₂, consuming Si (~0.44 × thickness) | thickness |
| `deposit` | Add a conformal or directional film | material, thickness (`filmThickness`, `depositionRate`) |
| `coat-resist`, `expose`, `develop` | Pattern resist through a mask | mask id, resolution (`lithoResolution`, `lithoDepthOfFocus`) |
| `etch` | Remove material where unmasked; isotropic or anisotropic | rate, selectivity (`etchRate`, `selectivity`) |
| `implant`, `anneal` | Change doping in a region (shown as density shading) | dose, energy (`implantTotalIons`, `thermalBudget`) |
| `cmp` | Planarise to a height | target height |
| `strip`, `clean` | Remove resist / residue | — |

**Default flow:** a simplified CMOS inverter, mapped onto the existing
14-step `MANUFACTURING_JOURNEY` (wafer → deposition → photoresist → lithography
→ etching → doping → cleaning → repeat → interconnect → wafer test → dicing →
packaging → final test → device). Each step links to the existing manufacturing,
equipment and materials pages. Fidelity: **schematic process flow**; real flows
have hundreds of steps and many masks, which the panel states.

## 8. Logic and processor lab models

| Model | Level of abstraction | Behaviour |
|---|---|---|
| CMOS inverter, NAND2, NOR2 | Transistor-level (reuses §6 models, simplified) | Switch-level: each device on/off from gate voltage |
| AND, OR, XOR, MUX | Gate-level symbols in 3D | Boolean evaluation |
| Half/full adder, 4-bit ripple-carry adder | Gate-level | Boolean evaluation with **unit gate delays** to show ripple propagation |
| Register, ALU (add/sub/AND/OR), simple datapath | Block-level | Clocked step-through: fetch operands, compute, write back |

The engine is an event-driven boolean simulator in pure TS (tested with truth
tables). Stated limitation: logical behaviour with abstract unit delays, not
electrical timing, power or analogue effects.

## 9. Sources

Source ids live in `src/lab/models/sources.ts`, each with title, publisher,
year and URL (where public). Planned core references:

- S. M. Sze & K. K. Ng, *Physics of Semiconductor Devices*.
- N. Weste & D. Harris, *CMOS VLSI Design*.
- J. Plummer, M. Deal & P. Griffin, *Silicon VLSI Technology*.
- IEEE **IRDS** (International Roadmap for Devices and Systems) tables for
  device and interconnect dimensions.
- Public conference papers (IEDM, VLSI Symposium) for FinFET and nanosheet
  geometry ranges.
- Existing Semitree lesson references (`SemiReference` in `semi-lessons.ts`).

## 10. Content review

Each model ships only after a checklist in its PR:

- [ ] Every parameter default and range has a source id.
- [ ] Fidelity badge and limitations text present and accurate.
- [ ] No "simulation" wording on non-computed values.
- [ ] Exaggerations flagged; scale bar shows true value.
- [ ] Part ids stable (notes, bookmarks and tours depend on them).
- [ ] Links to lessons and 2D tools resolve (unit test).
- [ ] Reviewed by someone with semiconductor background (Ankur or a named reviewer).
