import type { ComponentMeta, ModelDefinition } from "../../types";
import { GA, sheetTop } from "./gaa.geometry";
import { standardParts, TRANSISTOR_LAYERS, TRANSISTOR_LEVELS } from "./transistorCommon";
import { transistorEdu, withEdu } from "./transistorEdu";

const components: ComponentMeta[] = [
  ...standardParts({ explodeScale: 1 }),
  {
    id: "nanosheets",
    name: "Nanosheet channels",
    category: "channel",
    parentId: null,
    layerId: "channel",
    material: "silicon",
    description: "Three stacked silicon sheets; the gate wraps all the way around each one.",
    selectable: true,
    visible: true,
    explode: { direction: [0, 1, 0], distance: 0 },
    labelPriority: 4,
    facts: [
      { label: "Sheets", value: `${GA.sheetBottoms.length}` },
      { label: "Sheet thickness", value: `≈ ${GA.sheetThickness} nm` },
      { label: "Gate length", value: `≈ ${GA.gate.length} nm` },
    ],
  },
  ...GA.sheetBottoms.map((_, i): ComponentMeta => ({
    id: `sheet-${i + 1}`,
    name: `Nanosheet ${i + 1}`,
    category: "channel",
    parentId: "nanosheets",
    layerId: "channel",
    material: "silicon",
    description: "One silicon sheet of the channel stack.",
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
    description: "Insulating plugs between the sheets that separate the gate from the source and drain.",
    selectable: true,
    visible: true,
    explode: { direction: [0, 1, 0], distance: 28 },
  },
];

export const gaaDefinition: ModelDefinition = {
  id: "gaa-nanosheet",
  name: "Gate-all-around (nanosheet)",
  version: 1,
  category: "transistor",
  description: "An n-channel gate-all-around transistor with three stacked nanosheets.",
  asset: { kind: "procedural", load: () => import("./gaa.build") },
  units: { symbol: "nm", metersPerUnit: 1e-9 },
  defaultCamera: { id: "iso", name: "Isometric", position: [140, 120, 170], target: [0, 45, 0] },
  cameraPresets: [
    { id: "iso", name: "Isometric", position: [140, 120, 170], target: [0, 45, 0] },
    { id: "side", name: "Along the sheets", position: [230, 55, 0.01], target: [0, 45, 0] },
    { id: "front", name: "Across the gate", position: [0, 50, 230], target: [0, 45, 0] },
    { id: "top", name: "Top", position: [0, 260, 0.01], target: [0, 40, 0] },
  ],
  levels: TRANSISTOR_LEVELS("side"),
  components: withEdu(components, transistorEdu("gaa"), (id) => (id === "nanosheets" || id.startsWith("sheet-") ? "channel" : id === "inner-spacers" ? "spacers" : id)),
  layers: TRANSISTOR_LAYERS,
  measurements: [
    { id: "lg", label: "Gate length", from: [-GA.gate.length / 2, GA.gate.top + 4, GA.gate.halfZ + 6], to: [GA.gate.length / 2, GA.gate.top + 4, GA.gate.halfZ + 6], attachTo: "gate" },
    { id: "tsheet", label: "Sheet thickness", from: [GA.sheetEnd + 2, GA.sheetBottoms[2], GA.sheetHalfWidth + 2], to: [GA.sheetEnd + 2, sheetTop(2), GA.sheetHalfWidth + 2], attachTo: "nanosheets" },
  ],
  supportedModes: ["solid", "xray", "wireframe"],
  supportsCutaway: true,
  effects: [
    {
      kind: "electron-flow",
      attachTo: "nanosheets",
      lanes: GA.sheetBottoms.flatMap((y0) => [-8, 0, 8].map((z) => ({ from: [-50, y0 + GA.sheetThickness / 2, z] as [number, number, number], to: [50, y0 + GA.sheetThickness / 2, z] as [number, number, number] }))),
      spread: 1.2,
      particlesPerLane: 26,
      speed: 45,
      size: 5,
    },
  ],
  fidelity: "proportional",
  fidelityNote:
    "Indicative dimensions for a 3–2 nm-class nanosheet transistor (three sheets ≈ 6 nm thick, gate length ≈ 12 nm). Real devices differ by foundry; work-function metals, liners and epitaxy facets are simplified. The electron flow is illustrative, not a simulation.",
  sources: ["IEEE IEDM nanosheet / GAA device papers (general structure)", "IRDS More Moore device roadmap (indicative dimensions)"],
  grid: { cellSize: 10, sectionSize: 50, fadeDistance: 900 },
};
