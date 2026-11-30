import type { ComponentMeta, ModelDefinition } from "../../types";
import { PL } from "./planarMosfet.geometry";
import { standardParts, TRANSISTOR_LAYERS, TRANSISTOR_LEVELS } from "./transistorCommon";
import { transistorEdu, withEdu } from "./transistorEdu";

const components: ComponentMeta[] = [
  ...standardParts({ explodeScale: 1 }),
  {
    id: "channel",
    name: "Channel (inversion layer)",
    category: "channel",
    parentId: null,
    layerId: "channel",
    material: "silicon-p",
    description: "The thin surface layer under the gate where the conducting channel forms.",
    selectable: true,
    visible: true,
    explode: { direction: [0, 1, 0], distance: 0 },
    labelPriority: 4,
    facts: [{ label: "Gate length", value: `≈ ${PL.gate.length} nm` }],
  },
];

export const planarMosfetDefinition: ModelDefinition = {
  id: "planar-mosfet",
  name: "Planar MOSFET",
  version: 1,
  category: "transistor",
  description: "A classic planar n-channel MOSFET: the gate sits flat on top of the channel.",
  asset: { kind: "procedural", load: () => import("./planarMosfet.build") },
  units: { symbol: "nm", metersPerUnit: 1e-9 },
  defaultCamera: { id: "iso", name: "Isometric", position: [150, 130, 190], target: [0, 10, 0] },
  cameraPresets: [
    { id: "iso", name: "Isometric", position: [150, 130, 190], target: [0, 10, 0] },
    { id: "side", name: "Along the gate", position: [0, 40, 250], target: [0, 10, 0] },
    { id: "section", name: "Cross-section", position: [0, 20, 230], target: [0, 0, 0] },
    { id: "top", name: "Top", position: [0, 280, 0.01], target: [0, 0, 0] },
  ],
  levels: TRANSISTOR_LEVELS("iso"),
  components: withEdu(components, transistorEdu("planar")),
  layers: TRANSISTOR_LAYERS,
  measurements: [
    { id: "lg", label: "Gate length", from: [-PL.gate.length / 2, PL.gate.top + 4, PL.active + 12], to: [PL.gate.length / 2, PL.gate.top + 4, PL.active + 12], attachTo: "gate" },
    { id: "xj", label: "Junction depth", from: [-PL.x + 4, -PL.well, PL.active + 2], to: [-PL.x + 4, 0, PL.active + 2], attachTo: "source" },
  ],
  supportedModes: ["solid", "xray", "wireframe"],
  supportsCutaway: true,
  effects: [
    {
      kind: "electron-flow",
      attachTo: "channel",
      lanes: [-28, -14, 0, 14, 28].map((z) => ({ from: [-70, -1.5, z] as [number, number, number], to: [70, -1.5, z] as [number, number, number] })),
      spread: 1.2,
      particlesPerLane: 40,
      speed: 45,
      size: 5,
    },
  ],
  fidelity: "proportional",
  fidelityNote:
    "Indicative dimensions for a 32–45 nm-class planar MOSFET (gate length ≈ 30 nm). Doping profiles are drawn as sharp boxes and the gate stack is simplified. The electron flow illustrates where current runs when the device is on; it is not a simulation.",
  sources: ["Sze & Ng, Physics of Semiconductor Devices (MOSFET structure)", "IRDS historical scaling data (indicative dimensions)"],
  grid: { cellSize: 10, sectionSize: 50, fadeDistance: 900 },
};
