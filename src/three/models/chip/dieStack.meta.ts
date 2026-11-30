import type { ComponentMeta, FlowPoint, ModelDefinition, Vec3 } from "../../types";
import { DIE, DIE_Y, POWER_STACKS } from "./dieStack.geometry";

/**
 * A ~1.6 × 1.2 µm section of a die: level 4 of the chip depth explorer.
 * Shown right way up (wiring on top), as it is built on the wafer.
 */

const up: Vec3 = [0, 1, 0];
const down: Vec3 = [0, -1, 0];
const SEP = 190; // explode spacing per metal level (nm)

interface LevelText {
  name: string;
  role: string;
  beginner: string;
  engineering: string;
}

const LEVEL_TEXT: Record<number, LevelText> = {
  1: {
    name: "Metal 1 (local wiring)",
    role: "Connects transistors inside a standard cell and carries the cell's power rails.",
    beginner: "The first and finest copper wiring layer, right above the transistors. It links the parts of a single logic gate.",
    engineering: "Tightest-pitch level (≈ 28–40 nm pitch at advanced nodes), usually multi-patterned or EUV. Resistance and capacitance here dominate local delay.",
  },
  2: {
    name: "Metal 2 (local wiring)",
    role: "Connects neighbouring cells; runs at right angles to M1.",
    beginner: "A second fine layer whose wires cross the first at right angles, so wires can go in both directions.",
    engineering: "Alternating preferred directions per level make routing a grid. M2 pitch is close to M1's.",
  },
  3: {
    name: "Metal 3 (intermediate)",
    role: "Routes signals between groups of cells.",
    beginner: "Slightly wider wires that carry signals a little further.",
    engineering: "Intermediate levels relax pitch to reduce resistance for longer runs.",
  },
  4: {
    name: "Metal 4 (intermediate)",
    role: "Longer intermediate routing.",
    beginner: "Wider wires again, for connections across a block of the chip.",
    engineering: "Pitch and thickness grow with height to keep RC delay manageable over distance.",
  },
  5: {
    name: "Metal 5 (semi-global)",
    role: "Routes between functional blocks.",
    beginner: "Wires that link larger sections of the chip together.",
    engineering: "Semi-global routing and clock distribution often use these levels.",
  },
  6: {
    name: "Metal 6 (semi-global)",
    role: "Long routes and clock trees.",
    beginner: "Even thicker wires for long distances across the chip.",
    engineering: "Thicker copper lowers resistance per length; buffers are inserted along long nets.",
  },
  7: {
    name: "Metal 7 (power grid)",
    role: "Part of the power distribution network: carries supply current across the die.",
    beginner: "Very thick copper rails that bring power from the bumps to every part of the chip.",
    engineering: "Top 'fat' metals form a mesh of VDD/VSS straps; IR drop and electromigration limits set their width. Real top metals are µm thick.",
  },
  8: {
    name: "Metal 8 (power grid)",
    role: "Top power grid level, crossing M7; connects to the bump pads.",
    beginner: "The top layer of wiring, closest to the bumps. Power comes in here.",
    engineering: "Orthogonal to M7 to form the global mesh; redistribution and pad layers sit above it in real stacks.",
  },
};

const metalComponents: ComponentMeta[] = DIE.levels.flatMap((spec): ComponentMeta[] => {
  const t = LEVEL_TEXT[spec.n];
  const id = `m${spec.n}`;
  const dims = `Pitch ≈ ${spec.pitch} nm, line ≈ ${spec.width} nm wide, ≈ ${spec.thickness} nm thick`;
  const list: ComponentMeta[] = [
    {
      id,
      name: t.name,
      category: "interconnect",
      parentId: null,
      layerId: id,
      material: "copper",
      description: t.role,
      selectable: true,
      visible: true,
      explode: { direction: up, distance: spec.n * SEP },
      labelPriority: spec.n >= 7 ? 3 : 2,
      facts: [
        { label: "Pitch", value: `≈ ${spec.pitch} nm` },
        { label: "Direction", value: spec.dir === "x" ? "Along X" : "Along Z" },
      ],
      edu: {
        purpose: t.role,
        function: t.role,
        beginner: t.beginner,
        engineering: t.engineering,
        dimensions: dims,
        process: "Dual damascene: deposit low-k, pattern trenches and via holes, line with a barrier and seed, electroplate copper, polish flat (CMP).",
        related: [spec.n > 1 ? `m${spec.n - 1}` : "contacts", ...(spec.n < 8 ? [`m${spec.n + 1}`] : ["passivation"]), ...(spec.n >= 7 ? ["power-vias"] : [])],
      },
    },
    {
      id: `${id}-lines`,
      name: `M${spec.n} copper lines`,
      category: "interconnect",
      parentId: id,
      layerId: id,
      material: "copper",
      description: `The copper wires of metal level ${spec.n}.`,
      selectable: true,
      visible: true,
      explode: { direction: up, distance: 0 },
      edu: {
        purpose: "Carry signals or power horizontally.",
        function: t.role,
        beginner: "Copper wires laid side by side like lanes of a road.",
        engineering: `${dims}. Copper is wrapped in a thin barrier (TaN/Ta or newer liners) to stop it diffusing into the dielectric.`,
        dimensions: dims,
        process: "Electroplated copper in trenches, polished flat.",
        related: [`${id}-ild`, ...(spec.via > 0 ? [`${id}-vias`] : [])],
      },
    },
  ];
  if (spec.via > 0) {
    list.push({
      id: `${id}-vias`,
      name: `Vias V${spec.n} (M${spec.n} to M${spec.n + 1})`,
      category: "interconnect",
      parentId: id,
      layerId: id,
      material: "copper",
      description: `Vertical copper plugs connecting M${spec.n} to M${spec.n + 1}.`,
      selectable: true,
      visible: true,
      explode: { direction: up, distance: SEP * 0.45 },
      edu: {
        purpose: "Connect one wiring level to the next.",
        function: "Signals and power step up or down between levels through vias.",
        beginner: "Tiny copper posts that link a wire on one floor to a wire on the floor above.",
        engineering: `≈ ${spec.via} nm tall here. Via resistance is significant at advanced nodes; redundant vias improve yield and reliability.`,
        dimensions: `≈ ${Math.round(Math.min(spec.width, DIE.levels[spec.n]?.width ?? spec.width) * 0.9)} nm square`,
        process: "Formed together with the line above in the dual-damascene step.",
        related: [`${id}-lines`, `m${spec.n + 1}`],
      },
    });
  }
  list.push({
    id: `${id}-ild`,
    name: `M${spec.n} dielectric`,
    category: "dielectric",
    parentId: id,
    layerId: id,
    material: "low-k",
    description: `Low-k insulator around M${spec.n} and its vias.`,
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 0 },
    edu: {
      purpose: "Insulate wires from each other.",
      function: "Keeps neighbouring wires apart electrically; a lower dielectric constant means less capacitance and faster, lower-power switching.",
      beginner: "The see-through insulating material the wires are embedded in.",
      engineering: "Carbon-doped oxide (SiCOH, k ≈ 2.5–3.0), sometimes porous; mechanically weak, which complicates CMP and packaging.",
      process: "Chemical vapour deposition, then patterned for the next damascene step.",
      related: [`${id}-lines`],
    },
  });
  return list;
});

const components: ComponentMeta[] = [
  {
    id: "die-substrate",
    name: "Silicon substrate",
    category: "substrate",
    parentId: null,
    layerId: "substrate",
    material: "silicon-p",
    description: "The bulk silicon crystal under the transistors.",
    selectable: true,
    visible: true,
    explode: { direction: down, distance: 220 },
    edu: {
      purpose: "The crystal every transistor is built in.",
      function: "Provides the semiconductor for the channels and wells; most of it is just support and a heat path.",
      beginner: "The base of the chip: a slice of almost perfect silicon crystal.",
      engineering: "Lightly p-doped bulk Si(100). Only the top ~100 nm takes part in device operation.",
      dimensions: "Hundreds of µm thick in reality (a sliver is shown)",
      process: "Czochralski crystal growth, wafering, polishing.",
      related: ["active-regions", "sti"],
    },
  },
  {
    id: "devices",
    name: "Device layer (transistors)",
    category: "device",
    parentId: null,
    layerId: "devices",
    material: "silicon",
    description: "Transistors, isolation and contacts at the silicon surface. Explore one transistor in level 5.",
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 0 },
    labelPriority: 3,
    edu: {
      purpose: "Where the switching happens.",
      function: "Rows of transistors form logic cells; contacts connect them up to M1.",
      beginner: "The layer with the actual switches. Everything above it is wiring.",
      engineering: "Front-end-of-line (FEOL) and middle-of-line (MOL): active regions, gates at contacted poly pitch, and trench/gate contacts.",
      dimensions: `Gate pitch ≈ ${DIE.device.gatePitch} nm here`,
      process: "Front-end processing: isolation, wells, gate stack, source/drain epitaxy, contacts.",
      related: ["device-gates", "contacts", "m1"],
    },
  },
  {
    id: "active-regions",
    name: "Active regions",
    category: "doped-region",
    parentId: "devices",
    layerId: "devices",
    material: "silicon-n",
    description: "Strips of silicon where n-type and p-type transistors are formed.",
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 0 },
    edu: {
      purpose: "Host the transistor channels and source/drain regions.",
      function: "Alternating n and p rows make CMOS logic: one type pulls outputs up, the other pulls them down.",
      beginner: "The silicon strips where switches live. Two colours: two kinds of transistor.",
      engineering: "NMOS and PMOS diffusion rows; in a FinFET or nanosheet process these become fins or sheet stacks.",
      process: "Patterning, implantation and annealing.",
      related: ["sti", "device-gates"],
    },
  },
  {
    id: "sti",
    name: "Shallow trench isolation",
    category: "isolation",
    parentId: "devices",
    layerId: "devices",
    material: "silicon-dioxide",
    description: "Oxide-filled trenches separating the active rows.",
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 0 },
    edu: {
      purpose: "Stop neighbouring transistors from leaking into each other.",
      function: "Electrically isolates active regions.",
      beginner: "Glass-filled grooves that keep switches apart.",
      engineering: "Etched trenches filled with oxide and planarised; depth ≈ 100–300 nm in reality.",
      process: "Etch, oxide fill (HDP or flowable CVD), CMP.",
      related: ["active-regions"],
    },
  },
  {
    id: "device-gates",
    name: "Gate lines",
    category: "gate",
    parentId: "devices",
    layerId: "devices",
    material: "work-function-metal",
    description: "Metal gates crossing the active rows; each crossing is a transistor.",
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 0 },
    labelPriority: 2,
    edu: {
      purpose: "Turn each transistor on and off.",
      function: "Voltage on a gate opens or closes the channel underneath it.",
      beginner: "The control wires. Where a gate crosses a silicon strip, a switch is formed.",
      engineering: `Replacement metal gates at ≈ ${DIE.device.gatePitch} nm contacted gate pitch; gate cuts separate them into individual devices.`,
      dimensions: `≈ ${DIE.device.gateLength} nm long`,
      process: "Dummy poly gate, later replaced by high-k and work-function metals (gate-last).",
      related: ["active-regions", "contacts"],
    },
  },
  {
    id: "contacts",
    name: "Contacts",
    category: "contact",
    parentId: "devices",
    layerId: "devices",
    material: "cobalt",
    description: "Metal plugs connecting transistor terminals to the first copper level.",
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 0 },
    edu: {
      purpose: "Join the transistors to the wiring.",
      function: "Carry current between source/drain or gate and M1.",
      beginner: "Tiny metal posts linking each switch to the wiring above.",
      engineering: "Middle-of-line trench and gate contacts (W, Co or Ru); contact resistance is a major part of total device resistance at advanced nodes.",
      process: "Etch through pre-metal dielectric, silicide, liner, metal fill, CMP.",
      related: ["device-gates", "m1"],
    },
  },
  {
    id: "device-dielectric",
    name: "Pre-metal dielectric",
    category: "dielectric",
    parentId: "devices",
    layerId: "devices",
    material: "low-k",
    description: "Insulator between the transistors and M1.",
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 0 },
    edu: {
      purpose: "Insulate devices from the wiring.",
      function: "Surrounds gates and contacts.",
      beginner: "Insulation over the switches.",
      engineering: "Oxide-based PMD/ILD0 with etch-stop layers.",
      process: "Deposition and planarisation.",
      related: ["contacts"],
    },
  },
  ...metalComponents,
  {
    id: "power-vias",
    name: "Power distribution network (via stacks)",
    category: "interconnect",
    parentId: null,
    layerId: "pdn",
    material: "copper",
    description: "Stacked vias carrying supply current from the top power grid down to the cells.",
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 0 },
    labelPriority: 3,
    edu: {
      purpose: "Deliver power from the bumps to every transistor with little voltage loss.",
      function: "Current enters at the top grid (M7/M8) and drops through via stacks to the M1 power rails of each cell row.",
      beginner: "Power 'elevators': columns of copper that bring electricity down from the top of the wiring stack to the switches.",
      engineering: "PDN design balances IR drop, electromigration and routing blockage. Backside power delivery moves this network under the silicon to free the front-side levels for signals.",
      process: "Built level by level with the rest of the stack.",
      related: ["m7", "m8", "m1"],
    },
  },
  {
    id: "passivation",
    name: "Passivation",
    category: "dielectric",
    parentId: null,
    layerId: "pdn",
    material: "silicon-nitride",
    description: "Top protective layer of the die.",
    selectable: true,
    visible: true,
    explode: { direction: up, distance: 9 * SEP + 120 },
    edu: {
      purpose: "Seal the die from moisture and contamination.",
      function: "Protects the wiring; openings in it expose the bump pads.",
      beginner: "A protective skin on top of the chip.",
      engineering: "Silicon nitride/oxide stack, often with a polyimide layer above.",
      process: "PECVD deposition, pad opening etch.",
      related: ["m8"],
    },
  },
];

// --- Effects: power descending through via stacks, and a signal hopping levels ---------
const pt = (p: Vec3, c: string): FlowPoint => ({ p, c });
const L = DIE_Y.levels;
const mid = (i: number) => (L[i].lineBottom + L[i].lineTop) / 2;
const vmid = (i: number) => (L[i].lineTop + L[i].viaTop) / 2;

const powerPaths: FlowPoint[][] = POWER_STACKS.map(([x, z]) => [
  pt([x, DIE_Y.stackTop + 200, z], "m8"),
  ...DIE.levels
    .map((_, k) => DIE.levels.length - 1 - k)
    .flatMap((i) => [pt([x, mid(i), z], `m${i + 1}`), ...(i > 0 ? [pt([x, vmid(i - 1), z], `m${i}`)] : [])]),
  pt([x, DIE_Y.m1Bottom - 20, z], "contacts"),
]);

const signalPath: FlowPoint[][] = [
  [
    pt([-700, DIE.device.gateHeight / 2, -150], "devices"),
    pt([-700, mid(0), -150], "m1"),
    pt([-300, mid(0), -150], "m1"),
    pt([-300, vmid(0), -150], "m1"),
    pt([-300, mid(1), -150], "m2"),
    pt([-300, mid(1), 250], "m2"),
    pt([-300, vmid(1), 250], "m2"),
    pt([-300, mid(2), 250], "m3"),
    pt([500, mid(2), 250], "m3"),
    pt([500, vmid(2), 250], "m3"),
    pt([500, mid(3), 250], "m4"),
    pt([500, mid(3), -450], "m4"),
    pt([500, mid(0), -450], "m1"),
    pt([500, DIE.device.gateHeight / 2, -450], "devices"),
  ],
];

export const dieStackDefinition: ModelDefinition = {
  id: "die-stack",
  name: "Die wiring stack",
  version: 1,
  category: "chip",
  description: "A tiny section of a processor die: transistors at the bottom, eight copper wiring levels and the power grid above.",
  asset: { kind: "procedural", load: () => import("./dieStack.build") },
  units: { symbol: "nm", metersPerUnit: 1e-9 },
  defaultCamera: { id: "iso", name: "Isometric", position: [2300, 2100, 2900], target: [0, 700, 0] },
  cameraPresets: [
    { id: "iso", name: "Isometric", position: [2300, 2100, 2900], target: [0, 700, 0] },
    { id: "separated", name: "Separated levels", position: [3200, 2600, 3800], target: [0, 1300, 0] },
    { id: "front", name: "Front section", position: [0, 900, 4200], target: [0, 800, 0] },
    { id: "top", name: "Top", position: [0, 5200, 0.01], target: [0, 700, 0] },
    { id: "devices", name: "Device layer", position: [700, 500, 900], target: [0, 50, 0] },
  ],
  levels: [
    { id: "stack", name: "Wiring stack", description: "Transistors, eight copper levels and the power grid, assembled.", cameraPreset: "iso", explosion: 0 },
    { id: "separated", name: "Separated levels", description: "Each metal level lifted apart so it can be inspected on its own.", cameraPreset: "separated", explosion: 1, visibleLayers: ["m8", "m7", "m6", "m5", "m4", "m3", "m2", "m1", "devices", "substrate"] },
    { id: "section", name: "Cross-section", description: "A cut through the stack shows lines, vias and dielectric in profile.", cameraPreset: "front", explosion: 0, cutaway: { axis: "z", offset: 0.55 } },
  ],
  components,
  layers: [
    { id: "pdn", name: "Power grid and passivation", order: 10, defaultVisible: true, defaultOpacity: 1 },
    ...[8, 7, 6, 5, 4, 3, 2, 1].map((n) => ({ id: `m${n}`, name: `Metal ${n}`, order: n + 1, defaultVisible: true, defaultOpacity: 1 })),
    { id: "devices", name: "Device layer", order: 1, defaultVisible: true, defaultOpacity: 1 },
    { id: "substrate", name: "Silicon substrate", order: 0, defaultVisible: true, defaultOpacity: 1 },
  ],
  measurements: [
    { id: "m1-pitch", label: "M1 pitch", from: [-DIE.x / 2 - 60, mid(0), -DIE.levels[0].pitch / 2], to: [-DIE.x / 2 - 60, mid(0), DIE.levels[0].pitch / 2], attachTo: "m1" },
    { id: "m7-width", label: "M7 line width", from: [-DIE.x / 2 - 60, mid(6), -DIE.levels[6].width / 2], to: [-DIE.x / 2 - 60, mid(6), DIE.levels[6].width / 2], attachTo: "m7" },
    { id: "stack-h", label: "Stack height", from: [DIE.x / 2 + 80, 0, DIE.z / 2], to: [DIE.x / 2 + 80, DIE_Y.stackTop, DIE.z / 2] },
  ],
  supportedModes: ["solid", "xray", "wireframe"],
  supportsCutaway: true,
  effects: [
    { kind: "flow", id: "power-flow", name: "Supply current (conceptual)", paths: powerPaths, particlesPerPath: 16, speed: 900, size: 8, spread: 12, color: 0xfbbf24, colorEnd: 0xf97316 },
    { kind: "flow", id: "signal-hop", name: "A signal between cells (conceptual)", paths: signalPath, particlesPerPath: 18, speed: 1200, size: 7, spread: 3, color: 0x38bdf8, colorEnd: 0xa78bfa },
  ],
  fidelity: "schematic",
  fidelityNote:
    "Schematic section of a die's wiring. Pitches grow with height as in real stacks, but values are indicative of an advanced node, not a specific process; real dies have 12–18 levels and top metals several µm thick. Via placement is illustrative. Flows are conceptual.",
  sources: ["IRDS More Moore interconnect tables (indicative pitches)", "General dual-damascene BEOL process literature"],
  grid: { cellSize: 100, sectionSize: 500, fadeDistance: 9000 },
};
