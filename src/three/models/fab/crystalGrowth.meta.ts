import type { ComponentEducation, ComponentMeta, FlowSpec, ModelDefinition, Vec3 } from "../../types";
import { CZ_SIZES, czLayout, ingotRestPosition, type CzDiameter } from "./crystalGrowth.geometry";

const EDU: Record<string, ComponentEducation> = {
  chamber: {
    purpose: "Keep air out and hold the hot zone.",
    function: "A water-cooled steel vessel filled with flowing argon at low pressure; the tall pull chamber above holds the growing crystal.",
    beginner: "The big steel tank of the crystal puller.",
    engineering: "Argon at ≈ 10–50 mbar sweeps silicon monoxide away from the melt; large pullers add a magnet to calm melt convection (MCZ).",
    related: ["heater", "crucible"],
  },
  heater: {
    purpose: "Melt the silicon and hold it just above its melting point.",
    function: "Resistance-heated graphite around the crucible; its power and the pull rate together set the crystal diameter.",
    beginner: "Glowing-hot graphite heaters around the pot.",
    engineering: "Tens to hundreds of kW; the axial temperature gradient at the interface (G) matters as much as the pull rate (V).",
    related: ["susceptor", "melt"],
  },
  susceptor: {
    purpose: "Support the soft quartz crucible.",
    function: "A graphite cup that holds the crucible's shape at 1400+ °C and spreads the heat.",
    beginner: "A graphite cup that the quartz pot sits in.",
    engineering: "Quartz softens near the melting point of silicon, so it needs the rigid graphite support.",
    related: ["crucible", "heater"],
  },
  crucible: {
    purpose: "Hold the molten silicon.",
    function: "A high-purity fused-quartz crucible, rotated and raised slowly during growth.",
    beginner: "The quartz pot that holds the melt.",
    engineering: "It slowly dissolves, which puts ≈ 10¹⁷–10¹⁸ cm⁻³ oxygen into CZ silicon; crucibles are used once.",
    dimensions: "Drawn to the typical size for this ingot diameter",
    related: ["melt", "susceptor"],
  },
  feedstock: {
    purpose: "The raw material: ultra-pure polysilicon.",
    function: "Chunks of electronic-grade polysilicon from the Siemens process, loaded into the crucible.",
    beginner: "Rough lumps of extremely pure silicon.",
    engineering: "9N–11N purity; dopant is added as a doped silicon alloy chip to reach the target resistivity.",
    related: ["crucible"],
  },
  melt: {
    purpose: "Liquid silicon that freezes onto the crystal.",
    function: "Molten silicon just above 1414 °C. As the crystal grows the melt level would fall, so the crucible is raised to keep its surface at the same height.",
    beginner: "Glowing liquid silicon.",
    engineering: "Dopants segregate: boron (k₀ ≈ 0.8) is partly rejected by the growing crystal, so the melt slowly gets richer in boron.",
    related: ["crucible", "crystal"],
  },
  "seed-shaft": {
    purpose: "Lower, rotate and pull the seed.",
    function: "A cable or shaft with a chuck that holds the seed crystal.",
    beginner: "The wire that slowly lifts the crystal.",
    engineering: "Pull rate is controlled to ≈ 0.01 mm/min; seed and crucible counter-rotate.",
    related: ["seed"],
  },
  seed: {
    purpose: "Give the crystal its orientation.",
    function: "A small single crystal; silicon freezes onto it copying its lattice exactly.",
    beginner: "A small perfect crystal that the big one grows from.",
    engineering: "Its axis (usually ⟨100⟩) becomes the ingot axis; wafers cut across it have (100) faces.",
    related: ["crystal", "seed-shaft"],
  },
  crystal: {
    purpose: "The single-crystal ingot.",
    function: "Neck, shoulder, body and tail; only the cylindrical body becomes wafers.",
    beginner: "One giant crystal of silicon.",
    engineering: "Grown a few mm oversize, then ground to diameter. Shown with its neck thickened so it stays visible.",
    related: ["neck", "body", "melt"],
  },
  neck: {
    purpose: "Get rid of dislocations.",
    function: "A thin section grown quickly after seeding; dislocations from the thermal shock grow out to its surface.",
    beginner: "A very thin neck that leaves defects behind.",
    engineering: "Dash necking: ≈ 3 mm diameter, ≈ 100–200 mm long, pulled at several mm/min.",
    related: ["seed", "crystal"],
  },
  shoulder: {
    purpose: "Widen the crystal to full diameter.",
    function: "A cone grown by slowing the pull rate.",
    beginner: "The crystal widens like a shoulder.",
    engineering: "The shoulder angle is controlled to avoid dislocations and to waste little silicon.",
    related: ["crystal", "body"],
  },
  body: {
    purpose: "The part that becomes wafers.",
    function: "A long cylinder of constant diameter.",
    beginner: "The long straight part of the crystal.",
    engineering: "Diameter is held to ≈ ±1 mm by optical meniscus control; resistivity changes slowly along its length.",
    related: ["crystal", "shoulder"],
  },
  tail: {
    purpose: "End the crystal without damaging it.",
    function: "A cone grown by speeding up the pull; a sudden break from the melt would send dislocations back up the body.",
    beginner: "The pointed end of the crystal.",
    engineering: "Thermal shock at separation can create slip dislocations up to about one diameter back into the body.",
    related: ["body"],
  },
  "growth-axis": {
    purpose: "Show the crystal orientation.",
    function: "Marks the crystal axis, copied from the seed. Wafers are later cut perpendicular to it.",
    beginner: "An arrow showing which way the atoms line up.",
    engineering: "Drawn for explanation; real ingots are oriented by X-ray diffraction before grinding the notch or flat.",
    related: ["crystal", "seed"],
  },
  cradle: {
    purpose: "Support the finished ingot.",
    function: "V-blocks the cooled ingot rests on before it is cropped and ground.",
    beginner: "A stand for the finished crystal.",
    engineering: "300 mm ingots weigh 200–300 kg and are handled with hoists.",
  },
};

const NAMES: Record<string, string> = {
  chamber: "Puller chamber",
  heater: "Graphite heater",
  susceptor: "Graphite susceptor",
  crucible: "Quartz crucible",
  feedstock: "Polysilicon chunks",
  melt: "Silicon melt",
  "seed-shaft": "Seed cable and chuck",
  seed: "Seed crystal",
  crystal: "Silicon crystal",
  neck: "Neck",
  shoulder: "Shoulder (crown)",
  body: "Body",
  tail: "Tail",
  "growth-axis": "Crystal axis",
  cradle: "Ingot cradle",
};

const LAYER: Record<string, string> = {
  chamber: "chamber",
  heater: "hot-zone",
  susceptor: "hot-zone",
  crucible: "hot-zone",
  feedstock: "silicon",
  melt: "silicon",
  "seed-shaft": "chamber",
  seed: "silicon",
  crystal: "silicon",
  neck: "silicon",
  shoulder: "silicon",
  body: "silicon",
  tail: "silicon",
  "growth-axis": "annotation",
  cradle: "chamber",
};

const MATERIAL: Record<string, ComponentMeta["material"]> = {
  chamber: "steel",
  heater: "graphite",
  susceptor: "graphite",
  crucible: "quartz",
  feedstock: "polysilicon",
  melt: "silicon-melt",
  "seed-shaft": "steel",
  seed: "silicon",
  crystal: "silicon",
  neck: "silicon",
  shoulder: "silicon",
  body: "silicon",
  tail: "silicon",
  "growth-axis": "annotation",
  cradle: "steel",
};

const PARENT: Record<string, string> = { neck: "crystal", shoulder: "crystal", body: "crystal", tail: "crystal" };

export function crystalGrowthDefinition(d: CzDiameter): ModelDefinition {
  const L = czLayout(d);
  const components: ComponentMeta[] = Object.keys(NAMES).map((id) => ({
    id,
    name: NAMES[id],
    category: ["chamber", "heater", "susceptor", "crucible", "seed-shaft", "cradle"].includes(id) ? "equipment" : id === "growth-axis" ? "other" : "process",
    parentId: PARENT[id] ?? null,
    layerId: LAYER[id],
    material: MATERIAL[id],
    description: EDU[id].purpose,
    selectable: true,
    visible: true,
    explode: { direction: id === "chamber" ? [0, 0, -1] : [0, 1, 0], distance: id === "chamber" ? L.chamberR * 1.5 : 0 },
    fidelity: "proportional",
    labelPriority: ["crystal", "melt", "crucible", "seed", "feedstock"].includes(id) ? 4 : 2,
    edu: { ...EDU[id], related: (EDU[id].related ?? []).filter((r) => r in NAMES) },
  }));

  const H = L.pullTop - L.chamberBottom;
  const yMid = (L.pullTop + L.chamberBottom) / 2;
  const rest = ingotRestPosition(L);
  const ingotLen = L.bodyFull + L.crownH + L.tailH + L.neckL;
  const cam = (id: string, name: string, position: Vec3, target: Vec3) => ({ id, name, position, target });
  const presets = [
    cam("overview", "Whole puller", [H * 0.55, yMid + H * 0.1, H * 1.05], [L.chamberR * 0.3, yMid - H * 0.12, 0]),
    cam("hot-zone", "Crucible", [L.chamberR * 1.2, L.crucibleR * 0.9, L.chamberR * 2.6], [0, -L.crucibleH * 0.3, 0]),
    cam("crystal", "Growing crystal", [L.chamberR * 1.6, L.bodyFull * 0.45, L.chamberR * 3.2], [0, L.bodyFull * 0.35, 0]),
    cam("ingot", "Finished ingot", [rest[0], rest[1] + ingotLen * 0.35, rest[2] + ingotLen * 0.95], [rest[0], rest[1], rest[2]]),
  ];

  const cut = { axis: "z" as const, offset: 0.5 };
  const level = (id: string, name: string, description: string, cameraPreset: string, withCut = true) => ({ id, name, description, cameraPreset, cutaway: withCut ? cut : undefined, explosion: 0 });

  const r = L.R;
  const flows: FlowSpec[] = [
    {
      kind: "flow",
      id: "argon",
      name: "Argon flowing down past the crystal and over the melt",
      levels: ["melt", "neck", "growth"],
      paths: [-1, 1].map((s): Vec3[] => [
        [s * (r + 40), L.chamberTop + 500, 0],
        [s * (r + 40), 60, 0],
        [s * (L.crucibleR - 30), 25, 0],
        [s * (L.crucibleR + 80), -L.crucibleH * 0.5, 0],
      ]),
      particlesPerPath: 22,
      speed: 260,
      size: 7,
      spread: 25,
      color: 0x93c5fd,
      colorEnd: 0xe0f2fe,
    },
    {
      kind: "flow",
      id: "convection",
      name: "Convection in the melt (rising at the hot wall, sinking under the crystal)",
      levels: ["melt", "neck", "growth"],
      paths: [-1, 1].map((s): Vec3[] => [
        [s * L.crucibleR * 0.25, -10, 0],
        [s * L.crucibleR * 0.85, -12, 0],
        [s * L.crucibleR * 0.88, -60, 0],
        [s * L.crucibleR * 0.3, -70, 0],
        [s * L.crucibleR * 0.25, -12, 0],
      ]),
      particlesPerPath: 14,
      speed: 90,
      size: 7,
      spread: 6,
      color: 0xfde68a,
      colorEnd: 0xf97316,
    },
  ];

  return {
    id: `crystal-growth-${d}`,
    name: `Czochralski crystal puller (${d} mm crystal)`,
    version: 1,
    category: "manufacturing",
    description: "A cut-open Czochralski puller: quartz crucible, graphite hot zone, silicon melt and the growing single crystal.",
    asset: { kind: "procedural", load: () => import("./crystalGrowth.build") },
    units: { symbol: "mm", metersPerUnit: 1e-3 },
    defaultCamera: presets[0],
    cameraPresets: presets,
    levels: [
      level("feedstock", "Feedstock", "Polysilicon chunks fill the crucible.", "hot-zone"),
      level("melt", "Melting", "The heaters melt the charge.", "hot-zone"),
      level("neck", "Seeding and necking", "The seed dips into the melt and a thin neck grows.", "hot-zone"),
      level("growth", "Body growth", "The crystal is pulled up while it grows.", "overview"),
      level("ingot", "Finished ingot", "The cooled ingot, out of the puller.", "ingot", false),
    ],
    components,
    layers: [
      { id: "silicon", name: "Silicon (feedstock, melt, crystal)", order: 3, defaultVisible: true, defaultOpacity: 1 },
      { id: "hot-zone", name: "Hot zone: crucible, susceptor, heater", order: 2, defaultVisible: true, defaultOpacity: 1 },
      { id: "chamber", name: "Chamber and pulling mechanism", order: 1, defaultVisible: true, defaultOpacity: 1 },
      { id: "annotation", name: "Crystal axis marker", order: 4, defaultVisible: true, defaultOpacity: 1 },
    ],
    measurements: [],
    supportedModes: ["solid", "xray", "wireframe"],
    supportsCutaway: true,
    effects: flows,
    defaultParams: { phase: "feedstock", progress: 1, d },
    fidelity: "proportional",
    fidelityNote: `Proportions follow a typical puller for ${d} mm crystals (${Math.round(CZ_SIZES[d].crucible / 25.4)}″ crucible, ≈ ${CZ_SIZES[d].charge} kg charge); the melt level and crystal length come from mass balance. The neck is drawn thicker than its real ≈ 3 mm, the hot zone is simplified, and argon and convection flows are illustrations.`,
    sources: ["Zulehner, Czochralski growth of silicon (J. Cryst. Growth 65, 1983)", "Plummer, Deal & Griffin, Silicon VLSI Technology, ch. 3"],
    grid: { cellSize: 50, sectionSize: 250, fadeDistance: H * 4 },
  };
}

export const crystalGrowthDefinitions = ([150, 200, 300] as const).map(crystalGrowthDefinition);
