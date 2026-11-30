import type { ComponentMeta, ModelDefinition } from "../../types";
import { NW, nwOuter } from "./nanowire.geometry";
import { standardParts, TRANSISTOR_LAYERS, TRANSISTOR_LEVELS } from "./transistorCommon";
import { transistorEdu, withEdu } from "./transistorEdu";

const components: ComponentMeta[] = [
  ...standardParts({ explodeScale: 1 }),
  {
    id: "nanowires",
    name: "Nanowire channels",
    category: "channel",
    parentId: null,
    layerId: "channel",
    material: "silicon",
    description: "Three stacked round silicon wires; the gate wraps all the way around each one.",
    selectable: true,
    visible: true,
    explode: { direction: [0, 1, 0], distance: 0 },
    labelPriority: 4,
    facts: [
      { label: "Wires", value: `${NW.centres.length}` },
      { label: "Wire diameter", value: `≈ ${NW.radius * 2} nm` },
      { label: "Gate length", value: `≈ ${NW.gate.length} nm` },
    ],
  },
  ...NW.centres.map((_, i): ComponentMeta => ({
    id: `wire-${i + 1}`,
    name: `Nanowire ${i + 1}`,
    category: "channel",
    parentId: "nanowires",
    layerId: "channel",
    material: "silicon",
    description: "One round silicon wire of the channel stack.",
    selectable: true,
    visible: true,
    explode: { direction: [0, 1, 0], distance: 10 * i },
  })),
  {
    id: "inner-spacers",
    name: "Inner spacers",
    category: "dielectric",
    parentId: null,
    layerId: "spacers",
    material: "silicon-nitride",
    description: "Insulating plugs around the wires that separate the gate from the source and drain.",
    selectable: true,
    visible: true,
    explode: { direction: [0, 1, 0], distance: 28 },
  },
];

const mid = NW.centres[1];

export const nanowireDefinition: ModelDefinition = {
  id: "gaa-nanowire",
  name: "Gate-all-around (nanowire)",
  version: 1,
  category: "transistor",
  description: "An n-channel gate-all-around transistor with three stacked round nanowires.",
  asset: { kind: "procedural", load: () => import("./nanowire.build") },
  units: { symbol: "nm", metersPerUnit: 1e-9 },
  defaultCamera: { id: "iso", name: "Isometric", position: [140, 120, 170], target: [0, 45, 0] },
  cameraPresets: [
    { id: "iso", name: "Isometric", position: [140, 120, 170], target: [0, 45, 0] },
    { id: "side", name: "Along the wires", position: [230, 55, 0.01], target: [0, 45, 0] },
    { id: "front", name: "Across the gate", position: [0, 50, 230], target: [0, 45, 0] },
    { id: "top", name: "Top", position: [0, 260, 0.01], target: [0, 40, 0] },
  ],
  levels: TRANSISTOR_LEVELS("side"),
  components: withEdu(components, transistorEdu("nanowire"), (id) => (id === "nanowires" || id.startsWith("wire-") ? "channel" : id === "inner-spacers" ? "spacers" : id)),
  layers: TRANSISTOR_LAYERS,
  measurements: [
    { id: "lg", label: "Gate length", from: [-NW.gate.length / 2, NW.gate.top + 4, NW.gate.halfZ + 6], to: [NW.gate.length / 2, NW.gate.top + 4, NW.gate.halfZ + 6], attachTo: "gate" },
    { id: "dwire", label: "Wire diameter", from: [NW.wireEnd + 2, mid - NW.radius, nwOuter + 2], to: [NW.wireEnd + 2, mid + NW.radius, nwOuter + 2], attachTo: "nanowires" },
  ],
  supportedModes: ["solid", "xray", "wireframe"],
  supportsCutaway: true,
  effects: [
    {
      kind: "electron-flow",
      attachTo: "nanowires",
      lanes: NW.centres.flatMap((cy) => [-1.5, 1.5].map((z) => ({ from: [-50, cy, z] as [number, number, number], to: [50, cy, z] as [number, number, number] }))),
      spread: 1.2,
      particlesPerLane: 26,
      speed: 45,
      size: 5,
    },
  ],
  fidelity: "proportional",
  fidelityNote:
    "Indicative dimensions for a research-style nanowire GAA transistor (three wires ≈ 8 nm across, gate length ≈ 12 nm), drawn with the same gate and contacts as the nanosheet model for comparison. Real nanowire devices vary widely; liners and epitaxy facets are simplified. The electron flow is illustrative, not a simulation.",
  sources: ["IEEE IEDM / VLSI Symposium gate-all-around nanowire papers (general structure)", "IRDS More Moore device roadmap (indicative dimensions)"],
  grid: { cellSize: 10, sectionSize: 50, fadeDistance: 900 },
};
