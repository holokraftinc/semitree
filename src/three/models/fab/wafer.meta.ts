import type { ComponentEducation, ComponentMeta, FlowSpec, ModelDefinition, Vec3 } from "../../types";

export type WaferSize = 150 | 200 | 300;

/** Nominal SEMI M1 values used for drawing; the lab UI shows them beside the drawn values. */
export const WAFER_NOMINAL: Record<WaferSize, { thicknessUm: number; mark: "notch" | "flat"; flatLength?: number; edgeExclusion: number }> = {
  150: { thicknessUm: 675, mark: "flat", flatLength: 57.5, edgeExclusion: 5 },
  200: { thicknessUm: 725, mark: "notch", edgeExclusion: 3 },
  300: { thicknessUm: 775, mark: "notch", edgeExclusion: 2 },
};

/** Drawn thickness of the surface films at 10× thickness exaggeration (mm). Real films are a few µm. */
export const FILM_DRAWN = { device: 0.25, interconnect: 0.35, passivation: 0.15 };

const EDU: Record<string, ComponentEducation> = {
  substrate: {
    purpose: "The silicon wafer itself.",
    function: "A thin, polished disc of single-crystal silicon. Chips are built in its top few micrometres; the rest is mechanical support.",
    beginner: "The thin, shiny silicon disc that chips are made on.",
    engineering: "CZ silicon, (100) surface, polished front side. The bulk is later thinned (back-grinding) before packaging.",
    related: ["wafer-edge", "notch", "surface-films"],
  },
  "wafer-edge": {
    purpose: "Mark the wafer's rounded edge.",
    function: "The edge is ground to a rounded bevel so it does not chip and so films and resist do not pile up there.",
    beginner: "The wafer's smooth, rounded rim (highlighted).",
    engineering: "SEMI M1 edge profile; the outer ≈ 0.3–0.5 mm is the bevel. The highlight ring is an annotation, not a physical part.",
    related: ["substrate", "edge-exclusion"],
  },
  "edge-exclusion": {
    purpose: "Show where no complete die is guaranteed.",
    function: "A ring at the edge where films are less uniform and handling touches the wafer; dies crossing it are not counted as good.",
    beginner: "A narrow ring at the edge that isn't used for chips.",
    engineering: "Typically 2 mm on 300 mm wafers, more on older sizes. Shown as a translucent ring.",
    related: ["wafer-edge", "partial-dies"],
  },
  notch: {
    purpose: "Show the crystal orientation.",
    function: "A small V-notch (200 and 300 mm) or a flat edge (150 mm) that tools use to align the wafer the same way every time.",
    beginner: "A tiny V-shaped cut that shows which way the crystal points.",
    engineering: "Notch: 1 mm deep, 90°, on the ⟨110⟩ direction for (100) wafers. The marker around it is an annotation.",
    related: ["substrate"],
  },
  "surface-films": {
    purpose: "Group the layers built on top of the silicon.",
    function: "Transistors, wiring and protective passivation, all within the top ≈ 10–15 µm.",
    beginner: "The thin layers on the wafer surface where the chips actually are.",
    engineering: "Drawn far thicker than real so they can be seen; select each layer for its real thickness.",
    related: ["film-device", "film-interconnect", "film-passivation"],
  },
  "film-device": {
    purpose: "Hold the transistors.",
    function: "The top ≈ 1 µm of silicon and the gate layers above it: the front end of line.",
    beginner: "The layer with billions of tiny switches.",
    engineering: "Real thickness ≈ 0.5–1 µm (wells are deeper). Drawn ≈ 250× thicker at 10× exaggeration.",
    related: ["film-interconnect"],
  },
  "film-interconnect": {
    purpose: "Wire the transistors together.",
    function: "10–15 levels of copper wires and vias in insulator: the back end of line.",
    beginner: "Many layers of tiny copper wires.",
    engineering: "Real thickness ≈ 5–15 µm, thicker wires higher up.",
    related: ["film-device", "film-passivation"],
  },
  "film-passivation": {
    purpose: "Protect the finished chips.",
    function: "Nitride and oxide (often polyimide) over the top wiring, with openings at the bond pads.",
    beginner: "A protective coat on top.",
    engineering: "Real thickness ≈ 1–5 µm.",
    related: ["film-interconnect"],
  },
  dies: {
    purpose: "The chips.",
    function: "Identical rectangles stepped across the wafer, one exposure field at a time; each becomes one chip after dicing.",
    beginner: "Each little rectangle is one chip.",
    engineering: "Die size and scribe width set how many fit (the de Vries estimate is shown in the panel). The drawn height is exaggerated.",
    related: ["die-featured", "scribe-lines", "partial-dies"],
  },
  "die-featured": {
    purpose: "One die to look at closely.",
    function: "A complete die near the centre.",
    beginner: "One chip, picked out so you can find it.",
    engineering: "Its corners must all lie inside the edge exclusion for it to count as a candidate good die.",
    related: ["dies"],
  },
  "partial-dies": {
    purpose: "Show the waste at the edge.",
    function: "Dies cut off by the edge or the edge exclusion. They are patterned (the scanner exposes whole fields) but can't become chips.",
    beginner: "Incomplete chips at the edge that are thrown away.",
    engineering: "Edge loss is why the area-only die count overestimates; larger wafers and smaller dies waste a smaller fraction.",
    related: ["edge-exclusion", "dies"],
  },
  "scribe-lines": {
    purpose: "Leave room to cut the dies apart.",
    function: "Narrow streets between dies where the dicing saw or laser cuts; they also carry test structures and alignment marks.",
    beginner: "The thin gaps between chips, where the wafer is cut.",
    engineering: "Typically 50–100 µm wide; drawn at the width you set.",
    related: ["dies"],
  },
  "dies-pass": {
    purpose: "Dies that passed every test.",
    function: "Bin 1: they go on to packaging.",
    beginner: "Good chips (green).",
    engineering: "Status colour; good-die maps drive pick-and-place after dicing.",
    related: ["dies-fail", "dies-parametric"],
  },
  "dies-fail": {
    purpose: "Dies that failed a functional test.",
    function: "Here each was hit by a killer defect.",
    beginner: "Broken chips (red).",
    engineering: "In real fabs failures come from defects and systematic process problems; spatial patterns point to the cause.",
    related: ["dies-pass", "defects-particle"],
  },
  "dies-parametric": {
    purpose: "Dies that work but are out of specification.",
    function: "Too slow, too leaky or too power-hungry because of process variation.",
    beginner: "Chips that work but not well enough (amber).",
    engineering: "Parametric fails are often binned for lower-grade products instead of scrapped.",
    related: ["dies-pass"],
  },
  "defects-particle": {
    purpose: "Particles found by inspection.",
    function: "Dust or flakes; often kill a die by blocking a pattern or shorting wires.",
    beginner: "Specks of dust (drawn much larger).",
    engineering: "Killer probability depends on particle size relative to the feature pitch.",
    related: ["defects-pattern", "dies-fail"],
  },
  "defects-pattern": {
    purpose: "Pattern defects found by inspection.",
    function: "Missing, bridged or misshapen features.",
    beginner: "Places where the printed pattern is wrong.",
    engineering: "Often linked to lithography focus/dose or etch problems.",
    related: ["defects-particle"],
  },
  "defects-scratch": {
    purpose: "Scratches found by inspection.",
    function: "Mechanical damage, usually from CMP or handling.",
    beginner: "Scratches (drawn as large marks).",
    engineering: "Scratches are line-shaped and kill several dies in a row; shown here as points.",
    related: ["defects-particle"],
  },
  "defects-residue": {
    purpose: "Residues found by inspection.",
    function: "Leftover resist, slurry or polymer; often harmless.",
    beginner: "Leftover dirt from earlier steps.",
    engineering: "Nuisance defects must be filtered out so real killers stand out.",
    related: ["defects-particle"],
  },
  "probe-card": {
    purpose: "Contact the die's pads for testing.",
    function: "A circuit board with fine needles that touch the bond pads while the tester runs.",
    beginner: "A board with tiny needles that test each chip.",
    engineering: "Cantilever, vertical or MEMS probes; advanced cards test many dies per touchdown.",
    related: ["dies"],
  },
  "inspection-head": {
    purpose: "Look for defects.",
    function: "Optics that scan the wafer with light and compare neighbouring dies.",
    beginner: "A camera-like scanner that looks for problems.",
    engineering: "Bright-field and dark-field (laser scattering) inspection; e-beam for the smallest defects.",
    related: ["defects-particle"],
  },
};

const NAMES: Record<string, string> = {
  substrate: "Silicon wafer",
  "wafer-edge": "Wafer edge (highlighted)",
  "edge-exclusion": "Edge exclusion zone",
  notch: "Notch / flat (highlighted)",
  "surface-films": "Surface layers",
  "film-device": "Device layer",
  "film-interconnect": "Interconnect stack",
  "film-passivation": "Passivation",
  dies: "Dies",
  "die-featured": "One die",
  "partial-dies": "Partial edge dies",
  "scribe-lines": "Scribe lines",
  "dies-pass": "Passed dies",
  "dies-fail": "Failed dies",
  "dies-parametric": "Out-of-spec dies",
  "defects-particle": "Particles",
  "defects-pattern": "Pattern defects",
  "defects-scratch": "Scratches",
  "defects-residue": "Residues",
  "probe-card": "Probe card",
  "inspection-head": "Inspection optics",
};

const MATERIAL: Record<string, ComponentMeta["material"]> = {
  substrate: "silicon",
  "wafer-edge": "annotation",
  "edge-exclusion": "edge-exclusion",
  notch: "annotation",
  "surface-films": "film-device",
  "film-device": "film-device",
  "film-interconnect": "film-interconnect",
  "film-passivation": "film-passivation",
  dies: "die-pattern",
  "die-featured": "die-pattern",
  "partial-dies": "die-partial",
  "scribe-lines": "die-partial",
  "dies-pass": "bin-pass",
  "dies-fail": "bin-fail",
  "dies-parametric": "bin-parametric",
  "defects-particle": "defect-marker",
  "defects-pattern": "defect-marker",
  "defects-scratch": "defect-marker",
  "defects-residue": "defect-marker",
  "probe-card": "fr4",
  "inspection-head": "steel",
};

const LAYER: Record<string, string> = {
  substrate: "silicon",
  "wafer-edge": "marks",
  notch: "marks",
  "edge-exclusion": "marks",
  "surface-films": "films",
  "film-device": "films",
  "film-interconnect": "films",
  "film-passivation": "films",
  dies: "dies",
  "die-featured": "dies",
  "partial-dies": "dies",
  "scribe-lines": "dies",
  "dies-pass": "dies",
  "dies-fail": "dies",
  "dies-parametric": "dies",
  "defects-particle": "defects",
  "defects-pattern": "defects",
  "defects-scratch": "defects",
  "defects-residue": "defects",
  "probe-card": "tools",
  "inspection-head": "tools",
};

const PARENT: Record<string, string> = { "film-device": "surface-films", "film-interconnect": "surface-films", "film-passivation": "surface-films" };
const EXPLODE: Record<string, number> = { "surface-films": 4, "film-device": 0, "film-interconnect": 4, "film-passivation": 8, dies: 18, "die-featured": 18, "partial-dies": 18, "scribe-lines": 18, "edge-exclusion": 18, "dies-pass": 18, "dies-fail": 18, "dies-parametric": 18 };

export function waferDefinition(d: WaferSize): ModelDefinition {
  const R = d / 2;
  const nom = WAFER_NOMINAL[d];
  const T = (nom.thicknessUm / 1000) * 10;
  const scale = d / 300;
  const components: ComponentMeta[] = Object.keys(NAMES).map((id) => ({
    id,
    name: NAMES[id],
    category: id === "substrate" ? "substrate" : id.startsWith("film") || id === "surface-films" ? "dielectric" : id.startsWith("die") || id.includes("dies") || id === "scribe-lines" ? "die" : id === "probe-card" || id === "inspection-head" ? "equipment" : "other",
    parentId: PARENT[id] ?? null,
    layerId: LAYER[id],
    material: MATERIAL[id],
    description: EDU[id].purpose,
    selectable: true,
    visible: true,
    explode: { direction: [0, 1, 0], distance: (EXPLODE[id] ?? 0) * scale },
    fidelity: id === "substrate" ? "proportional" : "schematic",
    labelPriority: ["substrate", "notch", "dies", "die-featured", "wafer-edge"].includes(id) ? 4 : 2,
    edu: { ...EDU[id], related: (EDU[id].related ?? []).filter((r) => r in NAMES) },
  }));
  const cam = (id: string, name: string, position: Vec3, target: Vec3) => ({ id, name, position, target });
  const presets = [
    cam("overview", "Overview", [0.55 * d, 0.62 * d, 0.95 * d], [0, 0, 0]),
    cam("top", "From above", [0, 1.35 * d, 0.01], [0, 0, 0]),
    cam("dies", "Dies close up", [0.1 * d, 0.16 * d, 0.22 * d], [0, T, 0]),
    cam("edge", "Edge close up", [R + 0.05 * d, 0.045 * d, 0.07 * d], [R - 2, T / 2, 0]),
    cam("notch", "Notch close up", [0.05 * d, 0.06 * d, -R - 0.08 * d], [0, T / 2, -R + 1]),
    cam("thickness", "Edge on", [R * 0.15, T * 1.2, R + 0.55 * d], [R * 0.15, T / 2, 0]),
    cam("layers", "Layers", [0.42 * d, 0.32 * d, 0.6 * d], [0, T + 6 * scale, 0]),
    cam("map", "Wafer map", [0, 1.4 * d, 0.5 * d], [0, 0, 0.04 * d]),
  ];
  const level = (id: string, name: string, description: string, cameraPreset: string, explosion = 0) => ({ id, name, description, cameraPreset, explosion });
  const head: Vec3 = [-0.25 * d, 0.32 * d, 0.1 * d];
  const scan: FlowSpec = {
    kind: "flow",
    id: "scan-light",
    name: "Inspection light scanning the surface",
    levels: ["inspect"],
    paths: [-0.6, -0.3, 0, 0.3, 0.6].map((f): Vec3[] => [head, [f * R, T + 0.5, 0.05 * d]]),
    particlesPerPath: 14,
    speed: d * 0.9,
    size: 7,
    spread: d * 0.004,
    color: 0xa5f3fc,
  };
  return {
    id: `wafer-${d}`,
    name: `${d} mm silicon wafer`,
    version: 1,
    category: "manufacturing",
    description: `A ${d} mm wafer with its dies, scribe lines, edge, ${nom.mark === "notch" ? "notch" : "orientation flat"} and surface layers.`,
    asset: { kind: "procedural", load: () => import("./wafer.build") },
    units: { symbol: "mm", metersPerUnit: 1e-3 },
    defaultCamera: presets[0],
    cameraPresets: presets,
    levels: [
      level("overview", "Overview", "The whole wafer.", "overview"),
      level("surface", "Surface", "The polished, patterned front surface from above.", "top"),
      level("dies", "Dies", "Dies stepped across the wafer, separated by scribe lines.", "dies"),
      level("edge", "Edge", "The rounded edge and the edge exclusion ring.", "edge"),
      level("notch", nom.mark === "notch" ? "Notch" : "Flat", "The orientation mark.", "notch"),
      level("thickness", "Thickness", "Seen edge-on: the wafer is very thin for its size.", "thickness"),
      level("layers", "Surface layers", "The films on top, lifted apart (drawn much thicker than real).", "layers", 1),
      level("inspect", "Inspection", "Optics scan for defects.", "map"),
      level("review", "Defect review", "Defects are classified by type.", "map"),
      level("probe", "Probing", "A probe card tests each die.", "dies"),
      level("bins", "Wafer map", "Every die gets a bin.", "map"),
    ],
    components,
    layers: [
      { id: "dies", name: "Dies and scribe lines", order: 5, defaultVisible: true, defaultOpacity: 1 },
      { id: "films", name: "Surface layers (exaggerated)", order: 4, defaultVisible: true, defaultOpacity: 1 },
      { id: "silicon", name: "Silicon substrate", order: 3, defaultVisible: true, defaultOpacity: 1 },
      { id: "marks", name: "Edge, notch and edge-exclusion markers", order: 6, defaultVisible: true, defaultOpacity: 1 },
      { id: "defects", name: "Defects (drawn much larger)", order: 7, defaultVisible: true, defaultOpacity: 1 },
      { id: "tools", name: "Probe card and inspection optics", order: 8, defaultVisible: true, defaultOpacity: 1 },
    ],
    measurements: [],
    supportedModes: ["solid", "xray", "wireframe"],
    supportsCutaway: true,
    effects: [scan],
    defaultParams: { d, dieW: 10, dieH: 10, scribe: 0.1, edgeExclusion: nom.edgeExclusion, exaggeration: 10, mode: "explore" },
    fidelity: "proportional",
    fidelityNote:
      "Diameter, notch or flat, die layout and edge exclusion are to scale. Thickness is drawn exaggerated (10× by default, adjustable); the surface layers and dies are drawn far thicker than their real few micrometres, and defect markers far larger than real defects.",
    sources: ["SEMI M1: Specification for polished single crystal silicon wafers", "de Vries, die-per-wafer estimate"],
    grid: { cellSize: 10, sectionSize: 50, fadeDistance: d * 6 },
  };
}

export const waferDefinitions = ([150, 200, 300] as const).map(waferDefinition);
