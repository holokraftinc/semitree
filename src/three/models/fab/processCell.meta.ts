import type { ComponentEducation, ComponentMeta, FlowSpec, LayerMeta, MaterialId, ModelDefinition, Vec3 } from "../../types";

/**
 * A 1.6 × 0.8 µm piece of a wafer during processing (nm). Its geometry is
 * built from parameters the host computes with a process emulator: boxes per
 * material, plus the mask in the aligner or the CMP pad when they are used.
 */

export const CELL = { width: 1600, depth: 800, substrate: 700, sliceZ: 300 };

/** Render materials of the emulator, in drawing order, with their component ids. */
export const CELL_MATERIALS = [
  ["substrate", "p-substrate", "silicon-p"],
  ["n-plus", "n-regions", "silicon-n"],
  ["oxide", "field-oxide", "silicon-dioxide"],
  ["gate-dielectric", "gate-dielectric", "high-k"],
  ["poly", "poly-gate", "polysilicon"],
  ["spacer", "spacers", "silicon-nitride"],
  ["resist", "photoresist", "photoresist"],
  ["resist-exposed", "exposed-resist", "photoresist-exposed"],
  ["ild", "pre-metal-dielectric", "deposited-oxide"],
  ["liner", "contact-liner", "titanium-nitride"],
  ["tungsten", "tungsten-contacts", "tungsten"],
  ["imd", "inter-metal-dielectric", "low-k"],
  ["barrier", "copper-barrier", "tantalum-nitride"],
  ["copper", "copper-wiring", "copper"],
] as const satisfies ReadonlyArray<readonly [string, string, MaterialId]>;

const NAMES: Record<string, string> = {
  "p-substrate": "p-type silicon substrate",
  "n-regions": "n⁺ source and drain",
  "field-oxide": "Field oxide (SiO₂)",
  "gate-dielectric": "Gate dielectric (HfO₂)",
  "poly-gate": "Polysilicon",
  spacers: "Silicon nitride (spacers)",
  photoresist: "Photoresist",
  "exposed-resist": "Exposed photoresist",
  "pre-metal-dielectric": "Pre-metal dielectric (deposited oxide)",
  "contact-liner": "Contact liner (Ti/TiN)",
  "tungsten-contacts": "Tungsten contacts",
  "inter-metal-dielectric": "Inter-metal dielectric (low-k)",
  "copper-barrier": "Copper barrier (TaN/Ta)",
  "copper-wiring": "Copper wiring and via",
  photomask: "Photomask",
  "cmp-pad": "CMP polishing pad",
};

const EDU: Record<string, ComponentEducation> = {
  "p-substrate": {
    purpose: "The crystal everything is built on, and the body of the transistor.",
    function: "Boron-doped (p-type) silicon. Under the gate it forms the channel when the transistor turns on.",
    beginner: "The wafer's silicon itself. A little boron makes it p-type.",
    engineering: "≈ 10¹⁵ cm⁻³ boron from the crystal growth stage; real CMOS adds p- and n-wells by implantation.",
    process: "Stages 1–2: crystal growth and wafering.",
  },
  "n-regions": {
    purpose: "Source and drain: where electrons enter and leave the transistor.",
    function: "Heavily n-type regions beside the gate, made by ion implantation and anneal. Each forms a p–n junction with the substrate.",
    beginner: "Strongly n-type patches of silicon on each side of the gate.",
    engineering: "Arsenic or phosphorus, self-aligned to the gate and spacers; the boundary drawn here is the metallurgical junction (net doping = 0).",
    process: "Stage 7: implant and anneal.",
  },
  "field-oxide": {
    purpose: "Isolate this transistor from its neighbours.",
    function: "A thick insulating layer around the active area so wires above can't turn on parasitic transistors.",
    beginner: "Glass-like silicon dioxide grown on the silicon in a furnace.",
    engineering: "Thermal SiO₂ (Deal–Grove growth), opened over the active area by lithography and etch. Modern flows use shallow trench isolation instead.",
    process: "Stage 3: oxidation; window opened in stages 4–5.",
  },
  "gate-dielectric": {
    purpose: "Insulate the gate from the channel while letting its field through.",
    function: "A few nanometres of high-k dielectric between the polysilicon gate and the silicon.",
    beginner: "An extremely thin insulating film under the gate.",
    engineering: "ALD HfO₂, ≈ 0.1 nm per cycle. Drawn at least 8 nm thick so it stays visible.",
    process: "Stage 6: atomic layer deposition.",
  },
  "poly-gate": {
    purpose: "The gate electrode that switches the transistor.",
    function: "A voltage on the gate attracts electrons into the channel underneath.",
    beginner: "The 'switch handle' of the transistor, made of silicon with many tiny crystals.",
    engineering: "LPCVD polysilicon patterned to a 200 nm gate length; in real flows it is doped and silicided (or replaced by metal).",
    process: "Stage 6: LPCVD, then lithography and etch with the gate mask.",
  },
  spacers: {
    purpose: "Keep the source/drain implant a set distance from the gate edge.",
    function: "Thin nitride walls on each side of the gate.",
    beginner: "Little walls along the gate's sides.",
    engineering: "Conformal nitride + anisotropic etch-back; width depends on film thickness and conformality.",
    process: "Stage 6: deposition and etch-back.",
  },
  photoresist: {
    purpose: "A temporary stencil for etching or implanting.",
    function: "Light-sensitive polymer that is patterned by exposure and development.",
    beginner: "A thin, light-sensitive coating, like the film in an old camera.",
    engineering: "Positive-tone resist: exposed areas dissolve in developer.",
    process: "Stage 4: spin coating.",
  },
  "exposed-resist": {
    purpose: "Show where light has struck the resist.",
    function: "Resist made soluble by exposure; the developer removes it.",
    beginner: "The parts of the coating that light has changed.",
    engineering: "Exposure creates a latent image (photoacid or diazoquinone conversion) where image intensity × dose passes the threshold.",
    process: "Stage 4: exposure.",
  },
  "pre-metal-dielectric": {
    purpose: "Insulate the transistor from the first wiring level.",
    function: "A thick deposited oxide, polished flat, that the contacts pass through.",
    beginner: "A thick glassy blanket over the transistor.",
    engineering: "PECVD/HDP oxide, planarised by CMP. Drawn semi-transparent.",
    process: "Stage 8: deposition and CMP.",
  },
  "contact-liner": {
    purpose: "Make tungsten stick and protect the silicon.",
    function: "A thin Ti/TiN film lining each contact hole.",
    beginner: "A thin lining inside the contact holes.",
    engineering: "≈ 10 nm Ti/TiN by CVD/ALD; Ti reduces contact resistance, TiN blocks fluorine from the WF₆ fill.",
    process: "Stage 9.",
  },
  "tungsten-contacts": {
    purpose: "Connect the source, drain and gate to the wiring.",
    function: "Tungsten plugs filling the contact holes.",
    beginner: "Metal pillars that reach down to the transistor.",
    engineering: "CVD tungsten fills high-aspect-ratio holes conformally; CMP removes the excess.",
    process: "Stage 9.",
  },
  "inter-metal-dielectric": {
    purpose: "Insulate wires from each other.",
    function: "Low-k insulator around the copper wires, reducing their capacitance.",
    beginner: "Insulation between the metal wires.",
    engineering: "Carbon-doped oxide (k ≈ 2.7–3.0). Drawn semi-transparent.",
    process: "Stage 9: deposition, then patterned for damascene trenches.",
  },
  "copper-barrier": {
    purpose: "Keep copper out of the silicon and insulator.",
    function: "A thin TaN/Ta film lining every copper trench and via.",
    beginner: "A thin wrapper around the copper.",
    engineering: "PVD TaN/Ta (≈ 5–10 nm); copper diffuses fast and would ruin transistors.",
    process: "Stage 9.",
  },
  "copper-wiring": {
    purpose: "Carry signals and power between transistors.",
    function: "Metal 1 wires over each contact, and a via up to a metal 2 wire.",
    beginner: "The copper wires that connect transistors into circuits.",
    engineering: "Damascene copper: electroplated into trenches and vias, then polished flat.",
    process: "Stage 9: electroplating and CMP.",
  },
  photomask: {
    purpose: "Hold the pattern for one layer.",
    function: "Quartz plate with a chrome pattern; light passes only where it is clear.",
    beginner: "A stencil of glass and chrome that light shines through.",
    engineering: "Real reticles are 4× larger than the wafer image and are projected through a reduction lens; drawn here at wafer scale directly above.",
    process: "Made by e-beam writing in a mask shop.",
  },
  "cmp-pad": {
    purpose: "Polish the wafer flat.",
    function: "A rotating porous pad that, with slurry, removes high points first.",
    beginner: "A spinning polishing pad.",
    engineering: "Polyurethane pad with grooves; shown as a slab touching the surface.",
    process: "Stage 8 and 9.",
  },
};

const LAYER_OF: Record<string, string> = Object.fromEntries(CELL_MATERIALS.map(([m, id]) => [id, m]));

const components: ComponentMeta[] = [
  ...CELL_MATERIALS.map(
    ([m, id, material], k): ComponentMeta => ({
      id,
      name: NAMES[id],
      category: m === "substrate" ? "substrate" : m === "n-plus" ? "doped-region" : ["liner", "tungsten", "barrier", "copper"].includes(m) ? "interconnect" : m === "poly" ? "gate" : "dielectric",
      parentId: null,
      layerId: LAYER_OF[id],
      material,
      description: EDU[id].purpose,
      selectable: true,
      visible: true,
      explode: { direction: [0, 1, 0], distance: k * 90 },
      fidelity: "schematic",
      labelPriority: m === "substrate" ? 1 : 3,
      edu: EDU[id],
    }),
  ),
  { id: "photomask", name: NAMES.photomask, category: "equipment", parentId: null, layerId: "tools", material: "quartz", description: EDU.photomask.purpose, selectable: true, visible: true, explode: { direction: [0, 1, 0], distance: 1500 }, labelPriority: 4, edu: EDU.photomask },
  { id: "cmp-pad", name: NAMES["cmp-pad"], category: "equipment", parentId: null, layerId: "tools", material: "polishing-pad", description: EDU["cmp-pad"].purpose, selectable: true, visible: true, explode: { direction: [0, 1, 0], distance: 1500 }, labelPriority: 4, edu: EDU["cmp-pad"] },
];

const layers: LayerMeta[] = [
  ...CELL_MATERIALS.map(([m, id], k): LayerMeta => ({ id: m, name: NAMES[id], order: k, defaultVisible: true, defaultOpacity: 1 })),
  { id: "tools", name: "Mask and polishing pad", order: 99, defaultVisible: true, defaultOpacity: 1 },
];

/* Process animations: conceptual particles, hidden where they enter the surface. */
const X0 = -CELL.width / 2;
const Z0 = -CELL.depth / 2;
function rain(id: string, name: string, levels: string[], color: number, opts: { speed?: number; size?: number; n?: number; up?: boolean; rect?: [number, number, number, number]; colorEnd?: number; from?: number; to?: number } = {}): FlowSpec {
  const [x0, x1, z0, z1] = opts.rect ?? [0, CELL.width, 0, CELL.depth];
  const paths: Vec3[][] = [];
  const nx = 6;
  const nz = 3;
  for (let i = 0; i < nx; i++)
    for (let k = 0; k < nz; k++) {
      const x = X0 + x0 + ((i + 0.5) / nx) * (x1 - x0);
      const z = Z0 + z0 + ((k + 0.5) / nz) * (z1 - z0);
      const top: Vec3 = [x, opts.from ?? 3000, z];
      const bottom: Vec3 = [x, opts.to ?? -250, z];
      paths.push(opts.up ? [bottom, top] : [top, bottom]);
    }
  return { kind: "flow", id, name, levels, paths, particlesPerPath: opts.n ?? 5, speed: opts.speed ?? 900, size: opts.size ?? 7, spread: 90, color, colorEnd: opts.colorEnd, occluded: true };
}

const effects: FlowSpec[] = [
  rain("oxidant", "Oxygen or steam molecules reaching the surface", ["oxidation"], 0xfca5a5, { speed: 500, colorEnd: 0xe0f2fe }),
  rain("resist-drops", "Resist spreading from the nozzle", ["coat"], 0xf472b6, { speed: 1100, n: 4 }),
  rain("solvent", "Solvent leaving the resist", ["bake"], 0xe5e7eb, { up: true, speed: 450, n: 3, from: 2200, to: 0 }),
  rain("uv-light", "Ultraviolet light through the clear part of the mask", ["expose"], 0xa78bfa, { speed: 2600, n: 6, rect: [350, 1250, 40, 640], size: 8 }),
  rain("developer", "Developer reaching the resist", ["develop"], 0x67e8f9, { speed: 700, n: 3 }),
  rain("etch-ions", "Plasma ions accelerated onto the wafer", ["etch"], 0x38bdf8, { speed: 2200, n: 6 }),
  rain("ash", "Resist fragments carried away by the oxygen plasma", ["strip"], 0xc4b5fd, { up: true, speed: 900, n: 4, from: 2600, to: 0 }),
  rain("depo-atoms", "Atoms or molecules arriving and forming a film", ["deposit"], 0x86efac, { speed: 700, n: 5 }),
  rain("dopant-ions", "Dopant ions from the implanter beam", ["implant"], 0xe879f9, { speed: 3200, n: 7, size: 6 }),
  rain("heat", "Heat from the anneal lamps", ["anneal"], 0xfb923c, { speed: 800, n: 4 }),
  rain("cu-ions", "Copper ions plating onto the wafer", ["plate"], 0xf59e0b, { speed: 600, n: 5 }),
];

// The cut falls inside the row after the 2D slice (rows are 25 nm deep), never on a row boundary where
// coplanar faces would flicker. With front faces only, the face seen is the back of the slice row itself.
const cut = { axis: "z" as const, offset: (CELL.sliceZ + 25 + 12.5) / CELL.depth };
// No camera preset per level: the learner keeps the view they chose while stepping.
const lv = (id: string, name: string, description: string) => ({ id, name, description, cutaway: cut, explosion: 0 });

export const processCellDefinition: ModelDefinition = {
  id: "process-cell",
  name: "Device region during processing",
  version: 1,
  category: "manufacturing",
  description: "A 1.6 × 0.8 µm piece of a wafer, built step by step by a process emulator: one example transistor with contacts and two copper wiring levels.",
  asset: { kind: "procedural", load: () => import("./processCell.build") },
  units: { symbol: "nm", metersPerUnit: 1e-9 },
  defaultCamera: { id: "cut", name: "Cross-section", position: [1250, 1700, 2600], target: [0, 250, -100] },
  cameraPresets: [
    { id: "cut", name: "Cross-section", position: [1250, 1700, 2600], target: [0, 250, -100] },
    { id: "front", name: "Straight on", position: [0, 400, 3600], target: [0, 400, -100] },
    { id: "top", name: "From above", position: [0, 4200, 0.01], target: [0, 0, 0] },
    { id: "iso", name: "Whole block", position: [2300, 2100, 2300], target: [0, 200, 0] },
  ],
  levels: [
    lv("wafer", "Wafer", "The bare wafer, ready for processing."),
    lv("oxidation", "Oxidation", "Oxidant reaches the surface and reacts with the silicon."),
    lv("coat", "Coat", "Resist is spun on."),
    lv("bake", "Bake", "Solvent leaves the resist."),
    lv("align", "Align", "The mask is lined up above the wafer."),
    lv("expose", "Expose", "Light passes through the mask's clear areas."),
    lv("develop", "Develop", "Exposed resist dissolves."),
    lv("etch", "Etch", "Plasma ions remove material where it is exposed."),
    lv("strip", "Strip", "The resist is removed."),
    lv("deposit", "Deposit", "A new film forms on the surface."),
    lv("implant", "Implant", "Dopant ions are fired into the silicon."),
    lv("anneal", "Anneal", "A rapid anneal activates the dopants."),
    lv("cmp", "Polish", "The surface is polished flat."),
    lv("plate", "Plate", "Copper is electroplated into trenches and vias."),
  ],
  components,
  layers,
  measurements: [],
  supportedModes: ["solid", "xray", "wireframe"],
  supportsCutaway: true,
  cutawaySides: "front",
  effects,
  defaultParams: { boxes: {}, mask: null, pad: false },
  fidelity: "schematic",
  fidelityNote:
    "Built by a simple process emulator on a 10 × 25 nm grid: geometry follows first-order rules (Deal–Grove oxidation, conformal deposition, directional or isotropic etch, Gaussian implants, ideal CMP), not a TCAD simulation. Films thinner than 8 nm are drawn at 8 nm. One example flow; real flows differ.",
  sources: [
    "Plummer, Deal & Griffin, Silicon VLSI Technology (oxidation, implantation, diffusion constants)",
    "Campbell, Fabrication Engineering at the Micro- and Nanoscale (process modules)",
    "Gibbons, Johnson & Mylroie, Projected Range Statistics (implant ranges)",
  ],
  grid: { cellSize: 100, sectionSize: 500, fadeDistance: 9000 },
};
