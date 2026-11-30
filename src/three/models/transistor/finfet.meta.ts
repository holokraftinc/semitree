import type { ComponentMeta, ModelDefinition } from "../../types";
import { transistorEdu, withEdu } from "./transistorEdu";

/**
 * A single n-type FinFET (three fins) of the kind used in roughly 16 nm to
 * 5 nm-class logic processes. Model units: nanometres, Y up, the top of the
 * silicon substrate at y = 0, current flowing along +X (source → drain).
 *
 * The engine loads this model from a GLB file (`/three/models/finfet-v1.glb`)
 * generated from `finfet.build.ts` by `npm run models:build`, which exercises
 * the GLB loading path. The builder stays the source of truth.
 */

export const FIN = {
  count: 3,
  width: 7,
  pitch: 30,
  top: 65, // fin top (y)
  length: 124, // along x
} as const;

export const FF = {
  substrate: { x: 70, z: 50, depth: 30 },
  stiTop: 20,
  gate: { length: 20, top: 100 },
  highK: 1.5,
  spacer: 8,
  epi: { start: 18, end: 62, width: 22, bottom: 25, top: 75 },
  contact: { inner: 30, outer: 48, z: 45, bottom: 70, top: 120 },
  gateContact: { x: 6, z0: 36, z1: 46, top: 125 },
} as const;

export const FIN_CENTERS = Array.from({ length: FIN.count }, (_, i) => (i - (FIN.count - 1) / 2) * FIN.pitch);

const dir = (x: number, y: number, z: number, distance: number) => ({
  direction: [x, y, z] as [number, number, number],
  distance,
});

const fins: ComponentMeta[] = FIN_CENTERS.map((_, i) => ({
  id: `fin-${i + 1}`,
  name: `Fin ${i + 1}`,
  category: "channel",
  parentId: "fins",
  layerId: "channel",
  material: "silicon",
  description:
    "A thin vertical ridge of silicon. Under the gate it forms the channel; current flows along its top and both sides, which is why the gate can control it so well.",
  selectable: true,
  visible: true,
  explode: dir(0, 0, i - 1, 14),
  fidelity: "proportional",
  facts: [
    { label: "Width", value: `≈ ${FIN.width} nm` },
    { label: "Height above isolation", value: `≈ ${FIN.top - FF.stiTop} nm` },
  ],
}));

const components: ComponentMeta[] = [
  {
    id: "substrate",
    name: "Silicon substrate (p-well)",
    category: "doped-region",
    parentId: null,
    layerId: "substrate",
    material: "silicon-p",
    description: "The crystalline silicon wafer, lightly doped p-type here so it can host an n-type transistor.",
    selectable: true,
    visible: true,
    explode: dir(0, -1, 0, 40),
    fidelity: "schematic",
    labelPriority: 1,
  },
  {
    id: "sti",
    name: "Shallow trench isolation (STI)",
    category: "isolation",
    parentId: null,
    layerId: "isolation",
    material: "silicon-dioxide",
    description: "Silicon dioxide that fills the trenches between fins and electrically isolates neighbouring devices.",
    selectable: true,
    visible: true,
    explode: dir(0, -1, 0, 20),
    fidelity: "proportional",
    labelPriority: 2,
  },
  {
    id: "fins",
    name: "Fins (channel)",
    category: "channel",
    parentId: null,
    layerId: "channel",
    material: "silicon",
    description:
      "Three silicon fins in parallel make one transistor. More fins give more drive current, in fixed steps.",
    selectable: true,
    visible: true,
    explode: dir(0, 0, 0, 0),
    fidelity: "proportional",
    facts: [
      { label: "Fins", value: `${FIN.count}` },
      { label: "Fin pitch", value: `≈ ${FIN.pitch} nm` },
    ],
    labelPriority: 5,
  },
  ...fins,
  {
    id: "gate",
    name: "Gate stack",
    category: "gate",
    parentId: null,
    layerId: "gate-stack",
    material: "work-function-metal",
    description:
      "The gate wraps over the fins. A voltage on it attracts electrons into the fin surface, opening a conducting channel between source and drain.",
    selectable: true,
    visible: true,
    explode: dir(0, 1, 0, 70),
    fidelity: "proportional",
    facts: [{ label: "Gate length", value: `≈ ${FF.gate.length} nm` }],
    labelPriority: 5,
    connections: [{ toId: "fins", label: "Controls the channel in the fins" }],
  },
  {
    id: "gate-dielectric",
    name: "High-k gate dielectric",
    category: "dielectric",
    parentId: "gate",
    layerId: "gate-stack",
    material: "high-k",
    description:
      "A hafnium-oxide based insulator about 1.5–2 nm thick between gate and fin. Its high permittivity gives strong gate control with less leakage than silicon dioxide of the same capacitance.",
    selectable: true,
    visible: true,
    explode: dir(0, -1, 0, 0),
    fidelity: "proportional",
    facts: [{ label: "Physical thickness", value: `≈ ${FF.highK} nm shown (typical 1.5–2 nm)` }],
    labelPriority: 3,
  },
  {
    id: "gate-metal",
    name: "Metal gate",
    category: "gate",
    parentId: "gate",
    layerId: "gate-stack",
    material: "work-function-metal",
    description:
      "Work-function metals (such as titanium nitride based films) set the threshold voltage; a fill metal on top lowers resistance. Shown as one block.",
    selectable: true,
    visible: true,
    explode: dir(0, 1, 0, 30),
    fidelity: "schematic",
    labelPriority: 3,
  },
  {
    id: "spacers",
    name: "Gate spacers",
    category: "dielectric",
    parentId: null,
    layerId: "spacers",
    material: "silicon-nitride",
    description: "Insulating sidewalls on both sides of the gate. They separate the gate from the source/drain contacts.",
    selectable: true,
    visible: true,
    explode: dir(0, 1, 0, 45),
    fidelity: "proportional",
    labelPriority: 2,
  },
  {
    id: "source",
    name: "Source (n+ epitaxy)",
    category: "doped-region",
    parentId: null,
    layerId: "source-drain",
    material: "silicon-n",
    description:
      "Heavily n-doped silicon grown on the fin ends (epitaxy). Electrons enter the channel from the source.",
    selectable: true,
    visible: true,
    explode: dir(-1, 0, 0, 45),
    fidelity: "schematic",
    labelPriority: 4,
    connections: [{ toId: "source-contact", label: "Connected by the source contact" }],
  },
  {
    id: "drain",
    name: "Drain (n+ epitaxy)",
    category: "doped-region",
    parentId: null,
    layerId: "source-drain",
    material: "silicon-n",
    description: "Heavily n-doped silicon on the other fin ends. Electrons leave the channel through the drain.",
    selectable: true,
    visible: true,
    explode: dir(1, 0, 0, 45),
    fidelity: "schematic",
    labelPriority: 4,
    connections: [{ toId: "drain-contact", label: "Connected by the drain contact" }],
  },
  {
    id: "source-contact",
    name: "Source contact",
    category: "contact",
    parentId: null,
    layerId: "contacts",
    material: "tungsten",
    description: "A metal trench contact (tungsten or cobalt) that connects the source to the wiring above.",
    selectable: true,
    visible: true,
    explode: dir(-0.4, 1, 0, 110),
    fidelity: "schematic",
    labelPriority: 2,
  },
  {
    id: "drain-contact",
    name: "Drain contact",
    category: "contact",
    parentId: null,
    layerId: "contacts",
    material: "tungsten",
    description: "A metal trench contact that connects the drain to the wiring above.",
    selectable: true,
    visible: true,
    explode: dir(0.4, 1, 0, 110),
    fidelity: "schematic",
    labelPriority: 2,
  },
  {
    id: "gate-contact",
    name: "Gate contact",
    category: "contact",
    parentId: null,
    layerId: "contacts",
    material: "tungsten",
    description: "A metal via that connects the gate to the wiring above.",
    selectable: true,
    visible: true,
    explode: dir(0, 1, 0, 140),
    fidelity: "schematic",
    labelPriority: 2,
  },
];

export const finfetDefinition: ModelDefinition = {
  id: "finfet",
  name: "FinFET transistor",
  version: 1,
  category: "transistor",
  description: "One n-type FinFET with three fins: gate stack, spacers, raised source/drain and contacts.",
  asset: { kind: "gltf", url: "/three/models/finfet-v1.glb", approxBytes: 60_000 },
  units: { symbol: "nm", metersPerUnit: 1e-9 },
  defaultCamera: { id: "iso", name: "Isometric", position: [150, 140, 190], target: [0, 45, 0] },
  cameraPresets: [
    { id: "iso", name: "Isometric", position: [150, 140, 190], target: [0, 45, 0] },
    { id: "front", name: "Along the gate", position: [0, 60, 260], target: [0, 50, 0] },
    { id: "side", name: "Along the fins", position: [260, 60, 0], target: [0, 50, 0] },
    { id: "top", name: "Top", position: [0, 280, 0.01], target: [0, 50, 0] },
  ],
  levels: [
    {
      id: "device",
      name: "Whole device",
      description: "The complete transistor with its contacts.",
      cameraPreset: "iso",
      explosion: 0,
    },
    {
      id: "gate-stack",
      name: "Gate stack",
      description: "Contacts and spacers removed so the gate wrapping the fins is visible.",
      cameraPreset: "side",
      visibleLayers: ["substrate", "isolation", "channel", "gate-stack", "source-drain"],
      explosion: 0,
    },
    {
      id: "channel",
      name: "Channel",
      description: "Only the fins and the isolation: where the current actually flows.",
      cameraPreset: "iso",
      visibleLayers: ["substrate", "isolation", "channel"],
      explosion: 0,
    },
  ],
  components: withEdu(components, transistorEdu("finfet"), (id) => (id === "fins" || id.startsWith("fin-") ? "channel" : id)),
  layers: [
    { id: "contacts", name: "Contacts", order: 6, defaultVisible: true, defaultOpacity: 1 },
    { id: "spacers", name: "Spacers", order: 5, defaultVisible: true, defaultOpacity: 1 },
    { id: "gate-stack", name: "Gate stack", order: 4, defaultVisible: true, defaultOpacity: 1 },
    { id: "source-drain", name: "Source and drain", order: 3, defaultVisible: true, defaultOpacity: 1 },
    { id: "channel", name: "Fins (channel)", order: 2, defaultVisible: true, defaultOpacity: 1 },
    { id: "isolation", name: "Isolation", order: 1, defaultVisible: true, defaultOpacity: 1 },
    { id: "substrate", name: "Substrate", order: 0, defaultVisible: true, defaultOpacity: 1 },
  ],
  measurements: [
    {
      id: "gate-length",
      label: "Gate length",
      from: [-FF.gate.length / 2, FF.gate.top + 3, FF.substrate.z + 4],
      to: [FF.gate.length / 2, FF.gate.top + 3, FF.substrate.z + 4],
      attachTo: "gate",
    },
    {
      id: "fin-width",
      label: "Fin width",
      from: [-FIN.length / 2 - 3, FIN.top + 3, -FIN.width / 2],
      to: [-FIN.length / 2 - 3, FIN.top + 3, FIN.width / 2],
      attachTo: "fins",
    },
    {
      id: "fin-height",
      label: "Fin height above isolation",
      from: [-FIN.length / 2 - 3, FF.stiTop, FIN_CENTERS[0] - 8],
      to: [-FIN.length / 2 - 3, FIN.top, FIN_CENTERS[0] - 8],
      attachTo: "fins",
    },
    {
      id: "fin-pitch",
      label: "Fin pitch",
      from: [-FIN.length / 2 - 3, FIN.top + 12, FIN_CENTERS[0]],
      to: [-FIN.length / 2 - 3, FIN.top + 12, FIN_CENTERS[1]],
      attachTo: "fins",
    },
  ],
  supportedModes: ["solid", "xray", "wireframe"],
  supportsCutaway: true,
  effects: [
    {
      kind: "electron-flow",
      attachTo: "fins",
      lanes: FIN_CENTERS.map((z) => ({ from: [-58, FIN.top - 6, z] as [number, number, number], to: [58, FIN.top - 6, z] as [number, number, number] })),
      spread: 2.4,
      particlesPerLane: 70,
      speed: 45,
      size: 5,
    },
  ],
  fidelity: "proportional",
  fidelityNote:
    "Indicative dimensions for a 7 nm-class FinFET (fin width ≈ 7 nm, fin height ≈ 45 nm, gate length ≈ 20 nm); real devices vary by foundry and node. Source/drain shapes, contacts and the gate metal stack are simplified. The electron flow is an illustration of where current runs when the transistor is on, not a simulation of carrier motion.",
  sources: [
    "S. M. Sze & K. K. Ng, Physics of Semiconductor Devices (Wiley)",
    "IEEE International Roadmap for Devices and Systems (IRDS), More Moore tables",
  ],
  grid: { cellSize: 10, sectionSize: 50, fadeDistance: 900 },
};
