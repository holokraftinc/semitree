import type { ComponentMeta, ModelDefinition } from "../../types";

/**
 * Flip-chip BGA package with an integrated heat spreader — a common way a
 * processor die is packaged. Model units: millimetres, Y up, the board plane
 * (bottom of the solder balls) at y = 0.
 *
 * Dimensions are indicative public-domain values (see `fidelityNote`), chosen
 * so the proportions are recognisable; they are not a specific product.
 */

/** Geometry constants shared by the metadata and the builder (mm). */
export const PKG = {
  size: 15,
  ball: { pitch: 0.8, count: 17, depopulate: 7, diameter: 0.45, height: 0.36 },
  substrate: { bottomBuildUp: 0.15, core: 0.6, topBuildUp: 0.15, mask: 0.02 },
  bumps: { pitch: 0.18, count: 55, diameter: 0.09, height: 0.08 },
  underfill: { size: 10.6 },
  die: { size: 10, thickness: 0.5, beol: 0.03 },
  tim: 0.05,
  lid: { size: 14, top: 0.6, wall: 0.8, adhesive: 0.03 },
  cap: { l: 1.0, w: 0.5, h: 0.35 },
} as const;

/** Derived Y levels (mm). */
export const PKG_Y = (() => {
  const s = PKG.substrate;
  const subBottom = PKG.ball.height;
  const subTop = subBottom + s.bottomBuildUp + s.core + s.topBuildUp + s.mask;
  const bumpTop = subTop + PKG.bumps.height;
  const dieTop = bumpTop + PKG.die.thickness;
  const timTop = dieTop + PKG.tim;
  const lidTop = timTop + PKG.lid.top;
  return { subBottom, subTop, bumpTop, dieTop, timTop, lidTop };
})();

const up = (distance: number) => ({ direction: [0, 1, 0] as [number, number, number], distance });
const down = (distance: number) => ({ direction: [0, -1, 0] as [number, number, number], distance });

const components: ComponentMeta[] = [
  {
    id: "lid",
    name: "Integrated heat spreader (lid)",
    category: "thermal",
    parentId: null,
    layerId: "heat-spreader",
    material: "nickel-plated-copper",
    description:
      "A nickel-plated copper lid that protects the die and spreads its heat over a larger area so a cooler can remove it.",
    selectable: true,
    visible: true,
    explode: up(4.2),
    fidelity: "proportional",
    facts: [
      { label: "Material", value: "Copper, nickel plated" },
      { label: "Footprint", value: "14 × 14 mm" },
    ],
    labelPriority: 3,
    connections: [{ toId: "tim", label: "Heat path from the die" }],
  },
  {
    id: "lid-top",
    name: "Lid top plate",
    category: "thermal",
    parentId: "lid",
    layerId: "heat-spreader",
    material: "nickel-plated-copper",
    description: "The flat top of the heat spreader that the cooler presses on.",
    selectable: true,
    visible: true,
    explode: up(0.5),
    fidelity: "proportional",
    facts: [{ label: "Thickness", value: "≈ 0.6 mm" }],
  },
  {
    id: "lid-skirt",
    name: "Lid side wall",
    category: "thermal",
    parentId: "lid",
    layerId: "heat-spreader",
    material: "nickel-plated-copper",
    description: "The rim of the lid that stands on the substrate around the die.",
    selectable: true,
    visible: true,
    explode: up(0),
    fidelity: "proportional",
  },
  {
    id: "lid-adhesive",
    name: "Lid adhesive / sealant",
    category: "thermal",
    parentId: "lid",
    layerId: "heat-spreader",
    material: "adhesive",
    description: "A bead of adhesive that bonds the lid rim to the substrate.",
    selectable: true,
    visible: true,
    explode: down(0.5),
    fidelity: "schematic",
  },
  {
    id: "tim",
    name: "Thermal interface material (TIM1)",
    category: "thermal",
    parentId: null,
    layerId: "thermal-interface",
    material: "thermal-interface",
    description:
      "A thin layer (often indium solder or a polymer with metal filler) that conducts heat from the back of the die into the lid.",
    selectable: true,
    visible: true,
    explode: up(3.2),
    fidelity: "proportional",
    facts: [{ label: "Thickness", value: "≈ 50 µm (typical range 25–100 µm)" }],
    labelPriority: 2,
  },
  {
    id: "die",
    name: "Silicon die",
    category: "die",
    parentId: null,
    layerId: "die",
    material: "silicon",
    description:
      "The chip itself: a piece of silicon cut from a wafer. In a flip-chip package it is mounted upside down, so its transistors and wiring face the substrate.",
    selectable: true,
    visible: true,
    explode: up(2.2),
    fidelity: "proportional",
    facts: [
      { label: "Size", value: "10 × 10 mm (100 mm²)" },
      { label: "Thickness", value: "≈ 0.5 mm (thinned wafer)" },
    ],
    labelPriority: 5,
    connections: [{ toId: "c4-bumps", label: "Signals and power through the bumps" }],
  },
  {
    id: "die-bulk",
    name: "Bulk silicon",
    category: "die",
    parentId: "die",
    layerId: "die",
    material: "silicon",
    description:
      "Most of the die's thickness is plain silicon that holds the device layer mechanically and conducts heat to the lid.",
    selectable: true,
    visible: true,
    explode: up(0.35),
    fidelity: "proportional",
  },
  {
    id: "die-beol",
    name: "Device layer and wiring (BEOL)",
    category: "interconnect",
    parentId: "die",
    layerId: "die",
    material: "copper",
    description:
      "The transistors and the stack of copper wiring layers (back end of line) sit in the face of the die, here facing down. Real thickness is roughly 10–15 µm; it is drawn thicker so it can be seen.",
    selectable: true,
    visible: true,
    explode: down(0.35),
    fidelity: "schematic",
    facts: [
      { label: "Real thickness", value: "≈ 10–15 µm" },
      { label: "Shown", value: "30 µm (exaggerated for visibility)" },
    ],
    labelPriority: 3,
  },
  {
    id: "c4-bumps",
    name: "Flip-chip bumps (C4)",
    category: "interconnect",
    parentId: null,
    layerId: "first-level-interconnect",
    material: "solder",
    description:
      "Thousands of tiny solder bumps connect the die's face to the substrate. They carry signals, power and ground — the first-level interconnect.",
    selectable: true,
    visible: true,
    explode: up(1.2),
    fidelity: "proportional",
    facts: [
      { label: "Pitch", value: `${PKG.bumps.pitch * 1000} µm (shown)` },
      { label: "Count shown", value: `${PKG.bumps.count * PKG.bumps.count}` },
      { label: "Typical pitch", value: "≈ 100–200 µm; micro-bumps 40–55 µm" },
    ],
    labelPriority: 4,
    connections: [{ toId: "substrate", label: "Lands on the substrate pads" }],
  },
  {
    id: "underfill",
    name: "Underfill",
    category: "interconnect",
    parentId: null,
    layerId: "first-level-interconnect",
    material: "underfill",
    description:
      "An epoxy that fills the gap around the bumps. It shares mechanical stress between die and substrate, which expand differently when they heat up.",
    selectable: true,
    visible: true,
    explode: up(0.6),
    fidelity: "schematic",
    labelPriority: 2,
  },
  {
    id: "substrate",
    name: "Package substrate",
    category: "substrate",
    parentId: null,
    layerId: "substrate",
    material: "organic-core",
    description:
      "A small multilayer circuit board that fans the die's dense bump pattern out to the much coarser ball grid underneath.",
    selectable: true,
    visible: true,
    explode: up(0),
    fidelity: "proportional",
    facts: [
      { label: "Size", value: "15 × 15 mm" },
      { label: "Thickness", value: "≈ 0.9 mm" },
    ],
    labelPriority: 4,
    connections: [{ toId: "bga-balls", label: "Fans out to the solder balls" }],
  },
  {
    id: "substrate-solder-mask",
    name: "Solder mask",
    category: "substrate",
    parentId: "substrate",
    layerId: "substrate",
    material: "solder-mask",
    description: "A thin protective polymer coating with openings over the pads.",
    selectable: true,
    visible: true,
    explode: up(0.9),
    fidelity: "schematic",
  },
  {
    id: "substrate-buildup-top",
    name: "Top build-up layers",
    category: "substrate",
    parentId: "substrate",
    layerId: "substrate",
    material: "build-up-dielectric",
    description: "Thin dielectric films with fine copper traces and micro-vias, used to route the dense bump pattern.",
    selectable: true,
    visible: true,
    explode: up(0.5),
    fidelity: "schematic",
  },
  {
    id: "substrate-core",
    name: "Substrate core",
    category: "substrate",
    parentId: "substrate",
    layerId: "substrate",
    material: "organic-core",
    description: "A stiff glass-fibre reinforced core with plated through-holes connecting the two sides.",
    selectable: true,
    visible: true,
    explode: up(0),
    fidelity: "schematic",
  },
  {
    id: "substrate-buildup-bottom",
    name: "Bottom build-up layers",
    category: "substrate",
    parentId: "substrate",
    layerId: "substrate",
    material: "build-up-dielectric",
    description: "Build-up layers on the board side, ending in the ball pads.",
    selectable: true,
    visible: true,
    explode: down(0.5),
    fidelity: "schematic",
  },
  {
    id: "bga-balls",
    name: "Ball grid array (BGA)",
    category: "interconnect",
    parentId: null,
    layerId: "second-level-interconnect",
    material: "solder",
    description:
      "Solder balls on the bottom of the package connect it to the circuit board — the second-level interconnect. The centre is left empty here for capacitors.",
    selectable: true,
    visible: true,
    explode: down(1.6),
    fidelity: "proportional",
    facts: [
      { label: "Pitch", value: `${PKG.ball.pitch} mm` },
      { label: "Balls shown", value: `${PKG.ball.count ** 2 - PKG.ball.depopulate ** 2}` },
    ],
    labelPriority: 4,
  },
  {
    id: "land-side-capacitors",
    name: "Land-side decoupling capacitors",
    category: "passive",
    parentId: null,
    layerId: "passives",
    material: "ceramic-capacitor",
    description:
      "Small ceramic capacitors under the package store charge close to the die and smooth out fast swings in supply current.",
    selectable: true,
    visible: true,
    explode: down(0.9),
    fidelity: "schematic",
    labelPriority: 1,
  },
];

export const flipChipBgaDefinition: ModelDefinition = {
  id: "flip-chip-bga",
  name: "Flip-chip BGA package",
  version: 1,
  category: "packaging",
  description: "A lidded flip-chip ball grid array package, the way many processors are packaged.",
  asset: { kind: "procedural", load: () => import("./flipChipBga.build") },
  units: { symbol: "mm", metersPerUnit: 1e-3 },
  defaultCamera: { id: "iso", name: "Isometric", position: [17, 13, 19], target: [0, 1.1, 0] },
  cameraPresets: [
    { id: "iso", name: "Isometric", position: [17, 13, 19], target: [0, 1.1, 0] },
    { id: "front", name: "Front", position: [0, 2, 26], target: [0, 1.2, 0] },
    { id: "side", name: "Side", position: [26, 2, 0], target: [0, 1.2, 0] },
    { id: "top", name: "Top", position: [0, 26, 0.01], target: [0, 1, 0] },
    { id: "bottom", name: "Bottom", position: [0, -22, 0.01], target: [0, 0.5, 0] },
  ],
  levels: [
    {
      id: "package",
      name: "Package",
      description: "The packaged chip as it sits on a circuit board.",
      cameraPreset: "iso",
      explosion: 0,
    },
    {
      id: "inside",
      name: "Inside the package",
      description: "Lift the layers apart to see how the die, bumps and substrate stack up.",
      cameraPreset: "iso",
      explosion: 0.7,
    },
    {
      id: "interconnect",
      name: "Interconnect",
      description: "Only the die, its bumps and the substrate: how signals leave the chip.",
      cameraPreset: "front",
      visibleLayers: ["die", "first-level-interconnect", "substrate", "second-level-interconnect"],
      explosion: 0.4,
    },
  ],
  components,
  layers: [
    { id: "heat-spreader", name: "Heat spreader", order: 6, defaultVisible: true, defaultOpacity: 1 },
    { id: "thermal-interface", name: "Thermal interface", order: 5, defaultVisible: true, defaultOpacity: 1 },
    { id: "die", name: "Die", order: 4, defaultVisible: true, defaultOpacity: 1 },
    { id: "first-level-interconnect", name: "Bumps and underfill", order: 3, defaultVisible: true, defaultOpacity: 1 },
    { id: "substrate", name: "Substrate", order: 2, defaultVisible: true, defaultOpacity: 1 },
    { id: "second-level-interconnect", name: "Solder balls", order: 1, defaultVisible: true, defaultOpacity: 1 },
    { id: "passives", name: "Capacitors", order: 0, defaultVisible: true, defaultOpacity: 1 },
  ],
  measurements: [
    {
      id: "package-width",
      label: "Package width",
      from: [-PKG.size / 2, 0, PKG.size / 2 + 1],
      to: [PKG.size / 2, 0, PKG.size / 2 + 1],
      attachTo: "substrate",
    },
    {
      id: "die-width",
      label: "Die width",
      from: [-PKG.die.size / 2, PKG_Y.dieTop, PKG.die.size / 2 + 0.6],
      to: [PKG.die.size / 2, PKG_Y.dieTop, PKG.die.size / 2 + 0.6],
      attachTo: "die",
    },
    {
      id: "package-height",
      label: "Height above board",
      from: [PKG.size / 2 + 1, 0, PKG.size / 2],
      to: [PKG.size / 2 + 1, PKG_Y.lidTop, PKG.size / 2],
    },
    {
      id: "ball-pitch",
      label: "Ball pitch",
      from: [6.4, -0.05, 7.4],
      to: [5.6, -0.05, 7.4],
      attachTo: "bga-balls",
    },
  ],
  supportedModes: ["solid", "xray", "wireframe"],
  supportsCutaway: true,
  fidelity: "proportional",
  fidelityNote:
    "Proportions are indicative of a typical lidded flip-chip BGA; not a specific product. The die's wiring layer is drawn thicker than it is, and bump and ball counts are reduced. Colours are a material legend, not real appearance.",
  sources: [
    "J. H. Lau, Flip Chip Technologies (McGraw-Hill)",
    "IEEE Heterogeneous Integration Roadmap, packaging chapters",
  ],
  grid: { cellSize: 1, sectionSize: 5, fadeDistance: 90 },
};
