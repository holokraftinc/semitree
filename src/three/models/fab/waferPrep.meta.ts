import type { ComponentEducation, ComponentMeta, FlowSpec, ModelDefinition, Vec3 } from "../../types";

export type PrepPhase = "shape" | "slice" | "edge" | "lap" | "etch" | "polish" | "clean";
export type PrepDiameter = 150 | 200 | 300;

/** Layout shared by meta and builder (mm). */
export function prepLayout(d: PrepDiameter) {
  const R = d / 2;
  return {
    R,
    blockLen: Math.round(d * 0.4),
    waferY: 100,
    tank: { w: d * 1.3, h: d * 1.25, depth: d * 0.6 },
  };
}

const EDU: Record<string, ComponentEducation> = {
  "ingot-block": {
    purpose: "The section of crystal that becomes wafers.",
    function: "Ground to the exact diameter, with an orientation groove along its length.",
    beginner: "A short piece of the silicon crystal, made perfectly round.",
    engineering: "Cropped from the body, ground to diameter, oriented by X-ray; the groove becomes each wafer's notch or flat.",
    related: ["grinding-wheel", "wire-web"],
  },
  "grinding-wheel": {
    purpose: "Grind the ingot to its exact diameter.",
    function: "A diamond wheel that traverses the rotating ingot.",
    beginner: "A spinning grinding wheel.",
    engineering: "Cylindrical (OD) grinding to ±0.2 mm, then the notch or flat is ground along the length.",
    related: ["ingot-block"],
  },
  "wire-web": {
    purpose: "Slice the ingot into many wafers at once.",
    function: "One long wire wound hundreds of times around grooved guides, moving at metres per second.",
    beginner: "Hundreds of thin wires that cut like an egg slicer.",
    engineering: "Diamond-coated wire (≈ 50–120 µm) or wire with abrasive slurry; kerf ≈ 100–200 µm. Drawn thicker and fewer than real.",
    related: ["wire-guides", "sliced-wafers"],
  },
  "wire-guides": {
    purpose: "Hold and drive the wire web.",
    function: "Grooved rollers whose groove pitch sets the wafer thickness.",
    beginner: "Rollers that hold the wires.",
    engineering: "Pitch = sliced thickness + kerf.",
    related: ["wire-web"],
  },
  "sliced-wafers": {
    purpose: "The wafers as cut.",
    function: "Thin slices with saw marks and a damaged surface; thicker than the final wafer.",
    beginner: "Fresh slices of silicon.",
    engineering: "As-cut wafers have ≈ 10–20 µm of subsurface damage and thickness variation that later steps remove.",
    related: ["wire-web", "ingot-block"],
  },
  wafer: {
    purpose: "The wafer being prepared.",
    function: "One wafer moving through edge grinding, lapping, etching, polishing and cleaning.",
    beginner: "One slice on its way to becoming a mirror-polished wafer.",
    engineering: "Drawn at true thickness relative to its diameter, so it looks very thin.",
    related: ["chuck"],
  },
  chuck: {
    purpose: "Hold the wafer.",
    function: "A vacuum chuck that grips the wafer from below.",
    beginner: "A holder that sucks the wafer flat.",
    engineering: "Porous ceramic or grooved vacuum chucks; flatness matters for grinding.",
  },
  "edge-wheel": {
    purpose: "Round the wafer's edge.",
    function: "A profiled diamond wheel that grinds the edge to a rounded bevel and shapes the notch.",
    beginner: "A small wheel that smooths the sharp edge.",
    engineering: "Edge profile per SEMI M1; a rounded edge resists chipping and edge-bead build-up.",
    related: ["wafer"],
  },
  "lapping-plates": {
    purpose: "Flatten both faces at once.",
    function: "Two counter-rotating plates (or grinding wheels) remove the saw damage and set thickness.",
    beginner: "Two big flat plates that grind both sides together.",
    engineering: "Lapping with alumina slurry, or double-side grinding for 300 mm; controls TTV to ≈ 1 µm.",
    related: ["wafer"],
  },
  tank: {
    purpose: "Hold the process chemicals.",
    function: "A quartz or PVDF tank for etching or cleaning.",
    beginner: "A bath for chemicals.",
    engineering: "Wet benches run sequences of tanks with recirculation, filtering and heating.",
    related: ["liquid", "carrier"],
  },
  liquid: {
    purpose: "Etch or clean the wafers.",
    function: "Acid or alkaline etchant, or RCA cleaning solutions and ultrapure water.",
    beginner: "The chemical the wafers are dipped in.",
    engineering: "Damage etch: HNO₃/HF/CH₃COOH or KOH. Clean: SC-1, SC-2, dilute HF, UPW rinse.",
    related: ["tank"],
  },
  carrier: {
    purpose: "Hold a batch of wafers in the bath.",
    function: "A cassette that keeps wafers upright and separated.",
    beginner: "A rack for wafers.",
    engineering: "Batch processing of 25–50 wafers; single-wafer spin cleaners are also common.",
    related: ["tank"],
  },
  platen: {
    purpose: "Carry the polishing pad.",
    function: "A large rotating table.",
    beginner: "A big spinning table.",
    engineering: "Platen and carrier rotate at tens of rpm; pressure and speed set removal (Preston's law).",
    related: ["polishing-pad", "polish-head"],
  },
  "polishing-pad": {
    purpose: "Polish the surface.",
    function: "A soft porous pad that holds the slurry against the wafer.",
    beginner: "A soft polishing cloth.",
    engineering: "Polyurethane or napped pads; a softer pad for the final touch polish.",
    related: ["platen"],
  },
  "polish-head": {
    purpose: "Press the wafer face-down on the pad.",
    function: "A rotating carrier that holds the wafer and applies controlled pressure.",
    beginner: "A holder that presses the wafer onto the pad.",
    engineering: "Multi-zone pressure heads control the removal profile across the wafer.",
    related: ["platen"],
  },
  "slurry-arm": {
    purpose: "Feed slurry to the pad.",
    function: "Drips colloidal silica slurry onto the pad.",
    beginner: "A nozzle dripping polishing liquid.",
    engineering: "Alkaline colloidal silica (≈ 20–100 nm particles).",
    related: ["polishing-pad"],
  },
  transducer: {
    purpose: "Shake particles loose.",
    function: "A megasonic plate (≈ 1 MHz) that drives tiny pressure waves through the cleaning liquid.",
    beginner: "A plate that vibrates very fast to loosen dust.",
    engineering: "Megasonic cleaning removes sub-100 nm particles with less damage than ultrasonics.",
    related: ["tank"],
  },
};

const NAMES: Record<string, string> = {
  "ingot-block": "Ingot section",
  "grinding-wheel": "Grinding wheel",
  "wire-web": "Wire web",
  "wire-guides": "Wire guide rollers",
  "sliced-wafers": "Sliced wafers",
  wafer: "Wafer",
  chuck: "Vacuum chuck",
  "edge-wheel": "Edge grinding wheel",
  "lapping-plates": "Lapping plates",
  tank: "Process tank",
  liquid: "Process liquid",
  carrier: "Wafer carrier",
  platen: "Polishing platen",
  "polishing-pad": "Polishing pad",
  "polish-head": "Polishing head",
  "slurry-arm": "Slurry arm",
  transducer: "Megasonic transducer",
};

const MATERIAL: Record<string, ComponentMeta["material"]> = {
  "ingot-block": "silicon",
  "grinding-wheel": "abrasive",
  "wire-web": "steel",
  "wire-guides": "graphite",
  "sliced-wafers": "silicon",
  wafer: "silicon",
  chuck: "steel",
  "edge-wheel": "abrasive",
  "lapping-plates": "abrasive",
  tank: "quartz",
  liquid: "process-liquid",
  carrier: "graphite",
  platen: "steel",
  "polishing-pad": "polishing-pad",
  "polish-head": "steel",
  "slurry-arm": "steel",
  transducer: "steel",
};

export function waferPrepDefinition(d: PrepDiameter): ModelDefinition {
  const L = prepLayout(d);
  const components: ComponentMeta[] = Object.keys(NAMES).map((id) => ({
    id,
    name: NAMES[id],
    category: ["ingot-block", "sliced-wafers", "wafer"].includes(id) ? "substrate" : id === "liquid" ? "process" : "equipment",
    parentId: null,
    layerId: ["ingot-block", "sliced-wafers", "wafer"].includes(id) ? "silicon" : id === "liquid" ? "chemistry" : "tools",
    material: MATERIAL[id],
    description: EDU[id].purpose,
    selectable: true,
    visible: true,
    explode: { direction: [0, 1, 0], distance: id === "polish-head" || id === "lapping-plates" ? d * 0.4 : 0 },
    fidelity: "proportional",
    labelPriority: ["wafer", "sliced-wafers", "ingot-block"].includes(id) ? 4 : 2,
    edu: { ...EDU[id], related: (EDU[id].related ?? []).filter((r) => r in NAMES) },
  }));
  const R = L.R;
  // Presets sit a little further out than tight framing, so the labs' side panels and step bar don't crowd the subject.
  const cam = (id: string, name: string, position: Vec3, target: Vec3, k = 1.3) => ({ id, name, position: position.map((v, i) => target[i] + (v - target[i]) * k) as Vec3, target });
  const presets = [
    cam("ingot", "Ingot", [d * 0.75, R + d * 0.75, d * 1.35], [0, R, 0]),
    cam("edge", "Wafer edge", [R + d * 0.2, L.waferY + d * 0.22, d * 0.42], [R * 0.75, L.waferY, 0]),
    cam("bench", "Bench", [d * 0.95, L.waferY + d * 0.75, d * 1.45], [0, L.waferY * 0.6, 0]),
    cam("tank", "Bath", [d * 1.05, L.tank.h * 1.05, d * 1.6], [0, L.tank.h * 0.45, 0]),
    cam("polisher", "Polisher", [d * 1.25, d * 1.0, d * 1.9], [0, 30, 0]),
  ];
  const level = (id: string, name: string, description: string, cameraPreset: string) => ({ id, name, description, cameraPreset, explosion: 0 });
  const bubbles = (id: string, name: string, levels: string[], color: number): FlowSpec => ({
    kind: "flow",
    id,
    name,
    levels,
    paths: [-0.35, -0.1, 0.15, 0.4].map((f): Vec3[] => [
      [f * L.tank.w, 12, (f - 0.1) * L.tank.depth * 0.6],
      [f * L.tank.w + 6, L.tank.h * 0.8, (f - 0.1) * L.tank.depth * 0.6],
    ]),
    particlesPerPath: 10,
    speed: d * 0.35,
    size: 6,
    spread: d * 0.03,
    color,
  });
  return {
    id: `wafer-prep-${d}`,
    name: `Wafer preparation (${d} mm)`,
    version: 1,
    category: "manufacturing",
    description: "From ingot to polished wafer: grinding, wire-saw slicing, edge rounding, lapping, etching, polishing and cleaning.",
    asset: { kind: "procedural", load: () => import("./waferPrep.build") },
    units: { symbol: "mm", metersPerUnit: 1e-3 },
    defaultCamera: presets[0],
    cameraPresets: presets,
    levels: [
      level("shape", "Grind and orient", "The ingot is ground to diameter and its orientation groove cut.", "ingot"),
      level("slice", "Slice", "A wire saw cuts the ingot into wafers.", "ingot"),
      level("edge", "Edge rounding", "The wafer edge is ground to a rounded profile.", "edge"),
      level("lap", "Lapping", "Both faces are ground flat and parallel.", "bench"),
      level("etch", "Damage etch", "A chemical etch removes the damaged surface.", "tank"),
      level("polish", "Polishing", "The front face is polished to a mirror finish.", "polisher"),
      level("clean", "Cleaning", "Megasonic RCA cleaning removes particles and metals.", "tank"),
    ],
    components,
    layers: [
      { id: "silicon", name: "Silicon (ingot and wafers)", order: 3, defaultVisible: true, defaultOpacity: 1 },
      { id: "tools", name: "Machines and fixtures", order: 2, defaultVisible: true, defaultOpacity: 1 },
      { id: "chemistry", name: "Liquids", order: 1, defaultVisible: true, defaultOpacity: 1 },
    ],
    measurements: [],
    supportedModes: ["solid", "xray", "wireframe"],
    supportsCutaway: true,
    effects: [
      bubbles("etch-bubbles", "Gas bubbles from the etch reaction", ["etch"], 0xe0f2fe),
      bubbles("megasonic", "Megasonic agitation lifting particles off", ["clean"], 0xa5f3fc),
      {
        kind: "flow",
        id: "slurry",
        name: "Slurry dripping onto the pad",
        levels: ["polish"],
        paths: [[[-R * 0.9, d * 0.42, -R * 0.2], [-R * 0.9, 24, -R * 0.2], [-R * 0.2, 22, -R * 0.1]]],
        particlesPerPath: 26,
        speed: d * 0.4,
        size: 8,
        spread: d * 0.012,
        color: 0xf8fafc,
      },
    ],
    defaultParams: { d, phase: "shape", progress: 1, kerf: 150, thickness: d === 150 ? 675 : d === 200 ? 725 : 775 },
    fidelity: "proportional",
    fidelityNote:
      "Machines are simplified to the parts that matter. The wire web is drawn with thicker, fewer wires and the sliced wafers are spread out to be visible; wafer thickness relative to diameter is true, which is why a wafer looks so thin.",
    sources: ["SEMI M1 (polished wafer specifications)", "Plummer, Deal & Griffin, Silicon VLSI Technology, ch. 3"],
    grid: { cellSize: 10, sectionSize: 50, fadeDistance: d * 8 },
  };
}

export const waferPrepDefinitions = ([150, 200, 300] as const).map(waferPrepDefinition);
