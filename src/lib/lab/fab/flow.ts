/**
 * The manufacturing journey: ten stages, each a list of steps with
 * instructions, two levels of explanation, optional parameters, the 3D view
 * to show and (for stages 3–9) the process operation that changes the
 * emulated cross-section.
 *
 * Stages 3–9 build ONE example: a simple n-channel transistor with tungsten
 * contacts and two copper wiring levels. Real flows have hundreds of steps,
 * repeat these modules many times and differ between logic, memory, power,
 * analog and MEMS devices and between fabs.
 */
import { lithoResolution } from "@/lib/calculations/semi/lithography";
import {
  DEPOSITION,
  DOPANTS,
  EXPOSURE_SOURCES,
  SI_CONSUMED_PER_OXIDE,
  WAFER_SPEC,
  diffusionLength,
  dopingForResistivity,
  imageBlurSigma,
  implantRange,
  ingotLength,
  oxideThickness,
  peakConcentration,
  prestonRate,
  resistThickness,
  scheilRatio,
  wafersFromIngot,
  type DepositionTechnique,
  type Dopant,
  type ExposureSource,
  type OxidationAmbient,
  type WaferDiameter,
} from "./physics";
import {
  GRID,
  MASKS,
  SLICE_IZ,
  alignMask,
  anneal,
  coatResist,
  col,
  createState,
  deposit,
  develop,
  etch,
  expose,
  implant,
  junctionDepth,
  materialTop,
  oxidize,
  polish,
  softBake,
  stripResist,
  thicknessAt,
  topography,
  type FabState,
  type FilmMaterial,
  type MaskId,
} from "./process";

export type ParamValue = number | string;
export type StepValues = Record<string, ParamValue>;
export type FlowValues = Record<string, StepValues>;

export type ParamSpec =
  | { id: string; label: string; kind: "range"; min: number; max: number; step: number; unit?: string; default: number; log?: boolean; hint?: string }
  | { id: string; label: string; kind: "choice"; options: Array<{ value: string; label: string }>; default: string; hint?: string };

export interface Readout {
  label: string;
  value: string;
}

export type ModelView = "crystal-growth" | "wafer-prep" | "process-cell" | "wafer-test";

export interface FlowContext {
  values: FlowValues;
  /** Parameter value of any step (own step if stepId omitted). */
  get: (paramId: string, stepId?: string) => ParamValue;
  num: (paramId: string, stepId?: string) => number;
  str: (paramId: string, stepId?: string) => string;
}

export interface ProcessStep {
  id: string;
  title: string;
  /** What the learner does at this step. */
  instruction: string;
  beginner: string;
  engineering: string;
  /** How the wafer is different afterwards. */
  change: string;
  params?: ParamSpec[];
  /** 3D: model and exploration level. */
  model: ModelView;
  level: string;
  /** Stages 3–9: the operation on the emulated cross-section (p = progress 0..1). */
  fab?: (s: FabState, c: FlowContext, p: number) => FabState;
  /** Mask shown in the aligner during this step. */
  mask?: MaskId;
  readouts?: (c: FlowContext, after?: FabState, before?: FabState) => Readout[];
  /** A step that repeats earlier modules in condensed form. */
  repeats?: string;
}

export interface StageKnowledge {
  why: string;
  materials: string[];
  equipment: string[];
  output: string;
  quality: string[];
  next: string;
}

export interface Stage {
  n: number;
  id: string;
  title: string;
  short: string;
  summary: string;
  steps: ProcessStep[];
  knowledge: StageKnowledge;
  /** How this stage differs between real flows. */
  variation: string;
}

/* ------------------------------- Helpers ------------------------------- */

const fmt = (v: number, d = 0) => v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });
const sci = (v: number) => {
  if (!Number.isFinite(v) || v <= 0) return "0";
  const e = Math.floor(Math.log10(v));
  const m = v / 10 ** e;
  return `${m.toFixed(1)} × 10${sup(e)}`;
};
const SUP: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
export const sup = (n: number) => String(n).split("").map((c) => SUP[c] ?? c).join("");
export const formatSci = sci;
const nm = (v: number) => `${fmt(v, v < 20 ? 1 : 0)} nm`;

/** Index of the column at the middle of the source region, in the cross-section slice. */
const SOURCE_IX = 50;
const GATE_IX = 80;

const range = (id: string, label: string, min: number, max: number, step: number, def: number, unit?: string, extra: Partial<Extract<ParamSpec, { kind: "range" }>> = {}): ParamSpec => ({
  id,
  label,
  kind: "range",
  min,
  max,
  step,
  default: def,
  unit,
  ...extra,
});
const choice = (id: string, label: string, options: Array<[string, string]>, def: string, hint?: string): ParamSpec => ({
  id,
  label,
  kind: "choice",
  options: options.map(([value, l]) => ({ value, label: l })),
  default: def,
  hint,
});

/** Condensed lithography: coat, bake, align, expose and develop with sensible settings. */
function litho(s: FabState, mask: MaskId, source: ExposureSource = "KrF", na = 0.8, dose = 1, p = 1): FabState {
  let t = coatResist(s, 600);
  t = softBake(t);
  t = alignMask(t, mask);
  t = expose(t, { wavelength: EXPOSURE_SOURCES[source].wavelength, na, dose });
  return develop(t, p);
}

const maxThickness = (s: FabState, m: FilmMaterial) => {
  let best = 0;
  for (let i = 0; i < s.stacks.length; i++) best = Math.max(best, s.stacks[i].filter((g) => g.m === m).reduce((a, g) => a + g.t, 0));
  return best;
};

/* -------------------------------- Stages -------------------------------- */

export const STAGES: Stage[] = [
  {
    n: 1,
    id: "crystal",
    title: "Silicon purification and crystal growth",
    short: "Crystal",
    summary: "Purify silicon to better than 99.9999999 % and grow it into one large single crystal.",
    variation:
      "Most wafers for chips come from Czochralski (CZ) crystals like this one. Power devices and detectors often use float-zone silicon, which is purer because it never touches a crucible, and some processes start from wafers with an epitaxial layer on top.",
    knowledge: {
      why: "Transistors only work reliably in a crystal with almost no impurities and no grain boundaries. Every atom has to sit in the same lattice, in the same orientation, across the whole wafer.",
      materials: ["Quartzite (SiO₂) and carbon, reduced to metallurgical-grade silicon (≈ 98–99 %)", "Trichlorosilane (SiHCl₃), distilled and decomposed on hot rods (Siemens process) into polysilicon of 9N–11N purity", "Dopant: boron (p-type) or phosphorus (n-type), added to the melt", "Argon gas; a quartz crucible inside a graphite susceptor"],
      equipment: ["Arc furnace and Siemens reactors (at the polysilicon plant)", "Czochralski crystal puller: chamber, crucible, graphite heaters, seed shaft, magnet (for large crystals)"],
      output: "A single-crystal ingot: 1–2 m long, up to 300 mm in diameter (with a few mm extra for grinding), with known orientation and resistivity.",
      quality: ["Dislocations: removed by the thin Dash neck at the start", "Oxygen from the quartz crucible (≈ 10¹⁷–10¹⁸ cm⁻³)", "Resistivity changes along the ingot as dopant segregates into the melt", "Vacancy and interstitial defects set by pull rate and temperature gradient"],
      next: "The ingot is ground to an exact diameter, marked for orientation and sliced into wafers.",
    },
    steps: [
      {
        id: "feedstock",
        title: "Pure polysilicon feedstock",
        instruction: "Look at the chunks of polysilicon loaded into the quartz crucible. Select them to read how they were purified.",
        beginner: "Chips start as sand. It is turned into silicon, then purified until only about one atom in a billion is not silicon. That pure silicon arrives as rough chunks.",
        engineering: "Metallurgical-grade Si (carbothermic reduction of SiO₂) is converted to trichlorosilane, purified by fractional distillation, and deposited on heated silicon rods in Siemens reactors at ≈ 1100 °C to give electronic-grade polysilicon (9N–11N).",
        change: "The crucible is filled with solid polysilicon chunks; nothing is crystalline yet.",
        model: "crystal-growth",
        level: "feedstock",
        readouts: () => [
          { label: "Metallurgical-grade Si", value: "≈ 98–99 % pure" },
          { label: "Electronic-grade polysilicon", value: "99.9999999 % (9N) or better" },
        ],
      },
      {
        id: "melt",
        title: "Melt the charge and add dopant",
        instruction: "Choose the wafer size, which sets the charge, and the resistivity you want. Press Play to heat the crucible past silicon's melting point.",
        beginner: "The heaters melt the silicon into a glowing liquid at more than 1400 °C. A tiny, exact amount of boron is added so the finished silicon conducts the right amount.",
        engineering: "The charge is melted under argon at slightly above 1414 °C. Boron is added to the melt to set the target resistivity; quartz dissolving into the melt is the main source of oxygen in CZ silicon.",
        change: "The solid chunks become a pool of molten silicon containing a controlled amount of boron.",
        model: "crystal-growth",
        level: "melt",
        params: [
          choice("diameter", "Wafer size", [["150", "150 mm"], ["200", "200 mm"], ["300", "300 mm"]], "300"),
          range("rho", "Target resistivity", 1, 30, 1, 10, "Ω·cm", { hint: "A typical p-type CMOS substrate is 1–20 Ω·cm." }),
        ],
        readouts: (c) => {
          const d = Number(c.str("diameter")) as WaferDiameter;
          const na = dopingForResistivity(c.num("rho"), "p");
          return [
            { label: "Charge", value: `≈ ${WAFER_SPEC[d].czChargeKg} kg in a ${Math.round(WAFER_SPEC[d].crucibleMm / 25.4)}″ crucible` },
            { label: "Melt temperature", value: "> 1414 °C (silicon melting point)" },
            { label: "Boron in the crystal", value: `${sci(na)} cm⁻³` },
            { label: "That is", value: `≈ 1 boron atom per ${sci(5e22 / na)} silicon atoms` },
          ];
        },
      },
      {
        id: "neck",
        title: "Dip the seed and grow the neck",
        instruction: "Pick the crystal orientation. The seed crystal sets it for the whole ingot. Press Play to dip the seed and pull a thin neck.",
        beginner: "A small, perfect crystal (the seed) touches the melt. Silicon freezes onto it, copying its pattern of atoms. Pulling quickly at first makes a thin neck that leaves defects behind.",
        engineering: "The seed is dipped, then pulled fast (several mm/min) to grow a ≈ 3 mm Dash neck; dislocations from the thermal shock grow out of its surface, giving a dislocation-free crystal. Seed and crucible counter-rotate.",
        change: "A thin, dislocation-free crystal neck grows down from the seed into the melt.",
        model: "crystal-growth",
        level: "neck",
        params: [choice("orientation", "Crystal orientation", [["100", "(100): most CMOS"], ["111", "(111): some bipolar, power"]], "100")],
        readouts: (c) => [
          { label: "Orientation", value: c.str("orientation") === "100" ? "(100) surface: low interface-trap density, standard for MOS" : "(111) surface: faster oxidation, used in some bipolar and power devices" },
          { label: "Neck diameter", value: "≈ 3–5 mm" },
        ],
      },
      {
        id: "growth",
        title: "Grow the ingot body",
        instruction: "Set the pull rate and press Play. Watch the crystal widen at the shoulder, grow a long body and the melt level fall.",
        beginner: "The crystal is pulled up slowly while turning. Silicon keeps freezing onto its bottom, so it grows into a long cylinder. Slower pulling makes a wider, calmer crystal.",
        engineering: "Diameter is controlled by pull rate and heater power (optical meniscus sensing). For 300 mm crystals pull rates are ≈ 0.4–1 mm/min; the ratio of pull rate to axial temperature gradient (V/G) sets whether vacancy or interstitial defects dominate.",
        change: "Most of the melt has frozen into a long single-crystal cylinder; boron has slowly concentrated in the remaining melt.",
        model: "crystal-growth",
        level: "growth",
        params: [range("pull", "Pull rate", 0.3, 1.5, 0.05, 0.8, "mm/min")],
        readouts: (c) => {
          const d = Number(c.str("diameter", "melt")) as WaferDiameter;
          const kg = WAFER_SPEC[d].czChargeKg * 0.85;
          const L = ingotLength(kg, d + 6);
          const hours = L / c.num("pull") / 60;
          const na = dopingForResistivity(c.num("rho", "melt"), "p");
          return [
            { label: "Body length", value: `≈ ${fmt(L / 10)} cm (85 % of the charge, ${d + 6} mm before grinding)` },
            { label: "Growth time", value: `≈ ${fmt(hours, 0)} h` },
            { label: "Boron, seed end → tail end", value: `${sci(na)} → ${sci(na * scheilRatio("boron", 0.85))} cm⁻³` },
          ];
        },
      },
      {
        id: "ingot",
        title: "The finished single-crystal ingot",
        instruction: "The ingot is lifted out and cooled. Rotate it and select it to see its orientation mark and properties.",
        beginner: "The result is one giant crystal of silicon. Every atom lines up with every other atom along its whole length.",
        engineering: "After the tail cone is grown (to avoid thermal-shock dislocations) the crystal is cooled slowly. Orientation is confirmed by X-ray diffraction before grinding; resistivity and oxygen are measured on test slices.",
        change: "We now have a single-crystal ingot with a known orientation, ready for shaping.",
        model: "crystal-growth",
        level: "ingot",
        readouts: (c) => {
          const d = Number(c.str("diameter", "melt")) as WaferDiameter;
          return [
            { label: "Ingot", value: `≈ ${d + 6} mm diameter, ${fmt(ingotLength(WAFER_SPEC[d].czChargeKg * 0.85, d + 6) / 10)} cm long` },
            { label: "Orientation", value: `(${c.str("orientation", "neck")})` },
          ];
        },
      },
    ],
  },
  {
    n: 2,
    id: "wafering",
    title: "Wafer slicing and polishing",
    short: "Wafering",
    summary: "Shape the ingot, slice it into thin wafers and give them a flat, mirror-smooth, perfectly clean surface.",
    variation: "Wafer makers differ in sequence (grinding instead of lapping, double-side polishing for 300 mm) and many wafers get an epitaxial layer or SOI structure before they reach the chip fab.",
    knowledge: {
      why: "Lithography focuses images to within tens of nanometres, so wafers must be extremely flat, smooth, uniformly thick and clean, with an orientation mark the tools can find.",
      materials: ["Diamond-coated or slurry wire", "Grinding wheels", "Acid or alkaline etchants (HNO₃/HF or KOH)", "Polishing pads and colloidal silica slurry", "RCA cleaning chemicals (NH₄OH/H₂O₂, HCl/H₂O₂, dilute HF)"],
      equipment: ["Cylindrical grinder and X-ray orientation tool", "Multi-wire saw", "Edge grinder", "Lapping or double-side grinding machine", "Etch baths", "Double-side and final polishers", "Megasonic wet benches, inspection tools"],
      output: "Polished prime wafers: 775 µm thick (300 mm), flatness within ≈ 1 µm over the wafer and sub-nanometre surface roughness.",
      quality: ["Total thickness variation (TTV) and local flatness", "Saw damage and micro-cracks", "Edge chips", "Particles and metal contamination", "Surface roughness"],
      next: "Wafers go in sealed carriers to a chip fab, where the first step is often to grow an oxide.",
    },
    steps: [
      {
        id: "shape",
        title: "Grind the ingot and mark its orientation",
        instruction: "Look at the ground ingot. The groove along its side becomes the notch (or flat) on every wafer.",
        beginner: "The rough crystal is ground into a perfect cylinder, and a groove is cut along its side to show which way the atoms line up.",
        engineering: "Seed and tail cones are cropped; the body is ground to diameter (300.0 mm ± 0.2). X-ray diffraction finds the <110> direction and a notch (200/300 mm) or flats (≤ 150 mm) are ground along the length.",
        change: "The ingot has an exact diameter and an orientation groove.",
        model: "wafer-prep",
        level: "shape",
      },
      {
        id: "slice",
        title: "Slice the ingot into wafers",
        instruction: "Set the wire saw's kerf (the width of material each wire removes) and press Play to cut.",
        beginner: "Hundreds of thin wires move back and forth and cut the whole ingot into wafers at once, like an egg slicer.",
        engineering: "A multi-wire saw (diamond wire or slurry) cuts the ingot in one pass; kerf loss is ≈ 100–200 µm per cut. Wafers are cut thicker than the final spec to leave material for grinding, etching and polishing.",
        change: "The ingot becomes a stack of rough wafers with saw marks and surface damage.",
        model: "wafer-prep",
        level: "slice",
        params: [range("kerf", "Kerf (cut width)", 80, 250, 10, 150, "µm")],
        readouts: (c) => {
          const d = Number(c.str("diameter", "melt")) as WaferDiameter;
          const L = ingotLength(WAFER_SPEC[d].czChargeKg * 0.85, d + 6);
          const w = wafersFromIngot(L, WAFER_SPEC[d].thicknessUm, c.num("kerf"));
          return [
            { label: "Cut thickness", value: `${w.slicedUm} µm (final ${WAFER_SPEC[d].thicknessUm} µm)` },
            { label: "Wafers from this ingot", value: `≈ ${fmt(w.wafers)}` },
            { label: "Silicon lost as kerf", value: `${fmt(w.kerfLoss * 100, 0)} %` },
          ];
        },
      },
      {
        id: "edge",
        title: "Round the edge",
        instruction: "Press Play to grind the wafer's edge to a rounded bevel and cut the notch profile.",
        beginner: "Sharp wafer edges chip easily, and chips become dirt. The edge is ground smooth and round.",
        engineering: "Edge profiling (bevel) prevents chipping during handling and stops resist or films piling up at the edge (edge bead). The notch is ground at the same time.",
        change: "The wafer has a rounded edge and a precise notch.",
        model: "wafer-prep",
        level: "edge",
      },
      {
        id: "lap",
        title: "Grind both faces flat",
        instruction: "Press Play to grind the faces flat and parallel.",
        beginner: "Both faces are ground until the wafer is the same thickness everywhere and very flat.",
        engineering: "Lapping or double-side grinding removes saw marks and sets thickness and TTV (≈ 50–80 µm removed). It leaves a damaged layer a few µm deep.",
        change: "Saw marks are gone; the wafer is flat and parallel but its surface is still damaged.",
        model: "wafer-prep",
        level: "lap",
      },
      {
        id: "etch",
        title: "Etch away the damage",
        instruction: "Press Play to dip the wafers in etchant.",
        beginner: "A chemical bath dissolves the thin layer that grinding damaged.",
        engineering: "Acid (HNO₃/HF/CH₃COOH) or alkaline (KOH) etching removes ≈ 10–20 µm per side of mechanically damaged silicon and relieves stress.",
        change: "The damaged surface layer is removed.",
        model: "wafer-prep",
        level: "etch",
      },
      {
        id: "polish",
        title: "Polish to a mirror finish",
        instruction: "Press Play to polish the front surface.",
        beginner: "A soft pad and a slurry of tiny silica particles polish the surface until it is smoother than a mirror.",
        engineering: "Chemical-mechanical polishing with colloidal silica in alkaline slurry, stock removal ≈ 10 µm, then a final touch polish; roughness below 0.2 nm RMS.",
        change: "The front surface is mirror-smooth and flat at the nanometre level.",
        model: "wafer-prep",
        level: "polish",
        readouts: () => [
          { label: "After grinding", value: "roughness ≈ 0.1–1 µm" },
          { label: "After polishing", value: "roughness < 0.2 nm RMS" },
        ],
      },
      {
        id: "clean",
        title: "Clean and inspect",
        instruction: "Press Play to run the wafers through the cleaning baths.",
        beginner: "The wafers are washed in ultra-pure chemicals and water until almost no dust or metal is left, then checked.",
        engineering: "RCA clean: SC-1 (NH₄OH/H₂O₂/H₂O) removes particles and organics, SC-2 (HCl/H₂O₂/H₂O) removes metals, dilute HF strips the chemical oxide. Laser scanning counts particles down to ≈ 20–30 nm.",
        change: "A clean, polished, inspected prime wafer, ready for the fab.",
        model: "wafer-prep",
        level: "clean",
        readouts: (c) => {
          const d = Number(c.str("diameter", "melt")) as WaferDiameter;
          return [
            { label: "Nominal thickness", value: `${WAFER_SPEC[d].thicknessUm} µm (SEMI M1)` },
            { label: "Orientation mark", value: WAFER_SPEC[d].orientation === "notch" ? "notch" : "primary flat" },
          ];
        },
      },
    ],
  },
  {
    n: 3,
    id: "oxidation",
    title: "Oxidation",
    short: "Oxidation",
    summary: "Grow a layer of silicon dioxide by reacting the silicon surface with oxygen or steam in a hot furnace.",
    variation: "Oxidation appears many times in a flow: thin gate and pad oxides, sacrificial oxides and screen oxides. Modern logic isolates transistors with shallow trench isolation (oxide deposited into etched trenches) instead of the grown field oxide shown here.",
    knowledge: {
      why: "Silicon dioxide insulates, protects the surface, masks dopants and can be grown with an almost perfect interface to silicon. Here it isolates the transistor from its neighbours.",
      materials: ["Silicon wafer", "Dry oxygen (O₂) or steam (H₂O, from H₂ + O₂ torch)", "Nitrogen purge; sometimes chlorine-bearing gas for cleaning"],
      equipment: ["Horizontal or vertical furnace with quartz tube and wafer boat", "Rapid thermal oxidation for thin oxides", "Ellipsometer to measure thickness"],
      output: "A uniform oxide film of a planned thickness (here the field oxide).",
      quality: ["Thickness and uniformity", "Interface traps and fixed charge", "Contamination (sodium, metals)", "Stress and defects at the oxide–silicon interface"],
      next: "Lithography defines where the oxide must be opened for the transistor.",
    },
    steps: [
      {
        id: "oxidize",
        title: "Grow the field oxide",
        instruction: "Choose dry oxygen or steam, a temperature and a time. Press Play and compare before and after: the oxide grows above and below the original surface.",
        beginner: "In a furnace at about 1000 °C, oxygen reacts with the silicon surface and turns it into glass (silicon dioxide). The glass grows down into the silicon as well as up.",
        engineering: "Deal–Grove: x² + A·x = B(t + τ). Oxidant diffuses through the growing oxide and reacts at the Si/SiO₂ interface; growth is linear when thin and parabolic when thick. Wet oxidation is ≈ 10× faster. 0.44 nm of Si is consumed per nm of oxide.",
        change: "A layer of silicon dioxide now covers the wafer, and the silicon surface sits lower than before.",
        model: "process-cell",
        level: "oxidation",
        params: [
          choice("ambient", "Ambient", [["wet", "Wet (steam)"], ["dry", "Dry oxygen"]], "wet"),
          range("temp", "Temperature", 850, 1200, 25, 1000, "°C"),
          range("time", "Time", 10, 240, 5, 25, "min"),
        ],
        fab: (s, c, p) => oxidize(s, { ambient: c.str("ambient") as OxidationAmbient, tempC: c.num("temp"), minutes: c.num("time") }, p),
        readouts: (c) => {
          const x = oxideThickness(c.str("ambient") as OxidationAmbient, c.num("temp"), c.num("time"));
          return [
            { label: "Oxide thickness", value: nm(x) },
            { label: "Silicon consumed", value: nm(x * SI_CONSUMED_PER_OXIDE) },
            { label: "Grows above the old surface", value: nm(x * (1 - SI_CONSUMED_PER_OXIDE)) },
          ];
        },
      },
    ],
  },
  {
    n: 4,
    id: "lithography",
    title: "Photolithography",
    short: "Lithography",
    summary: "Print the pattern of a mask into a light-sensitive resist on the wafer.",
    variation: "Leading-edge layers use 193 nm immersion scanners with multiple patterning, or EUV at 13.5 nm; older and less critical layers use i-line or KrF. Negative-tone resists and reversed masks are common too. A modern chip needs 40–80+ mask layers.",
    knowledge: {
      why: "Every structure on a chip has a shape and position that comes from a mask. Lithography transfers that pattern so that the next step (etch or implant) only acts where it should.",
      materials: ["Photoresist (polymer + photoactive compound + solvent)", "Adhesion promoter (HMDS)", "Mask (reticle): chrome on quartz", "Developer: tetramethylammonium hydroxide (TMAH) solution"],
      equipment: ["Coater/developer track: spin coater, hot plates", "Stepper or scanner: light source, mask stage, reduction lens (usually 4×), wafer stage", "Overlay and CD metrology"],
      output: "A resist stencil on the wafer: openings where the mask was clear (positive resist).",
      quality: ["Critical dimension (CD) and its uniformity", "Overlay to earlier layers", "Focus and dose window", "Resist defects and line-edge roughness"],
      next: "Etching (or implantation) uses the resist as a stencil.",
    },
    steps: [
      {
        id: "coat",
        title: "Spin-coat photoresist",
        instruction: "Set the spin speed and press Play. Faster spinning gives thinner resist.",
        beginner: "A few drops of liquid resist land in the middle of the wafer, which then spins fast so the resist spreads into a thin, even film.",
        engineering: "Resist is dispensed and spun at 1000–6000 rpm; thickness ∝ 1/√ω (and viscosity). An HMDS prime improves adhesion. The edge bead is removed with solvent.",
        change: "A smooth, even resist film covers the oxide.",
        model: "process-cell",
        level: "coat",
        params: [range("rpm", "Spin speed", 1000, 6000, 250, 3000, "rpm")],
        fab: (s, c, p) => coatResist(s, resistThickness(c.num("rpm")), p),
        readouts: (c) => [{ label: "Resist thickness", value: nm(resistThickness(c.num("rpm"))) }],
      },
      {
        id: "bake",
        title: "Soft bake",
        instruction: "Press Play to bake the wafer on a hot plate.",
        beginner: "A short bake dries the resist so it is firm and sticks well.",
        engineering: "Soft (post-apply) bake at ≈ 90–110 °C for ≈ 60 s drives out most of the solvent, densifying the film by a few percent and improving adhesion and exposure uniformity.",
        change: "The resist is a little thinner and firm.",
        model: "process-cell",
        level: "bake",
        fab: (s, _c, p) => softBake(s, p),
      },
      {
        id: "align",
        title: "Align the mask",
        instruction: "The active-area mask moves over the wafer. Try an overlay error and see the window shift.",
        beginner: "The pattern has to land exactly where it should, so the tool lines the mask up with marks already on the wafer.",
        engineering: "The scanner measures alignment marks and corrects translation, rotation and magnification; overlay budgets for critical layers are a few nm. This first layer sets the reference for later ones.",
        change: "The mask is positioned above the wafer; nothing has changed on the wafer yet.",
        model: "process-cell",
        level: "align",
        mask: "active",
        params: [range("shift", "Overlay error", -80, 80, 5, 0, "nm")],
        fab: (s, c) => alignMask(s, "active", c.num("shift")),
      },
      {
        id: "expose",
        title: "Expose",
        instruction: "Choose the light source, lens NA and dose, then press Play. Light through the clear part of the mask changes the resist.",
        beginner: "Ultraviolet light shines through the mask. Where the mask is clear, the light changes the resist so it will dissolve later.",
        engineering: "The aerial image is the mask pattern blurred by the lens (here a Gaussian with σ ≈ 0.25 λ/NA). Resist clears where image × dose ≥ threshold. Under-dose prints narrower openings; over-dose prints wider ones.",
        change: "The exposed resist is chemically changed (a latent image) but still in place.",
        model: "process-cell",
        level: "expose",
        mask: "active",
        params: [
          choice("source", "Light source", [["i-line", "i-line 365 nm"], ["KrF", "KrF 248 nm"], ["ArF", "ArF 193 nm"]], "i-line"),
          range("na", "Numerical aperture", 0.45, 0.93, 0.01, 0.6),
          range("dose", "Dose (× dose-to-size)", 0.6, 1.6, 0.05, 1),
        ],
        fab: (s, c, p) => expose(s, { wavelength: EXPOSURE_SOURCES[c.str("source") as ExposureSource].wavelength, na: c.num("na"), dose: c.num("dose") }, p),
        readouts: (c) => {
          const l = EXPOSURE_SOURCES[c.str("source") as ExposureSource].wavelength;
          const r = lithoResolution({ wavelength: l * 1e-9, numericalAperture: c.num("na"), k1: 0.4 });
          return [
            { label: "Smallest printable feature", value: r.ok ? `≈ ${nm(r.value.resolution * 1e9)} (Rayleigh, k₁ = 0.4)` : "—" },
            { label: "Image blur (σ)", value: nm(imageBlurSigma(l, c.num("na"))) },
            { label: "This window", value: "900 nm wide: easy for any source" },
          ];
        },
      },
      {
        id: "develop",
        title: "Develop",
        instruction: "Press Play to rinse the wafer in developer.",
        beginner: "A developer liquid washes away the resist that was hit by light, leaving a stencil.",
        engineering: "Positive resist: exposed regions dissolve in aqueous TMAH; a post-exposure bake usually comes first. CD and overlay are measured before etching; out-of-spec wafers are stripped and reworked.",
        change: "There is now an opening in the resist above where the transistor will go.",
        model: "process-cell",
        level: "develop",
        fab: (s, _c, p) => develop(s, p),
        readouts: (_c, after) => (after ? [{ label: "Opening at the slice", value: nm(openingWidth(after)) }] : []),
      },
    ],
  },
  {
    n: 5,
    id: "etching",
    title: "Etching",
    short: "Etching",
    summary: "Remove material where the resist leaves it exposed, transferring the pattern into the film below.",
    variation: "Dry (plasma) etching dominates patterning because it etches straight down; wet etching is still used for cleans, oxide strips and some non-critical layers. Each material and feature needs its own etch chemistry and endpoint.",
    knowledge: {
      why: "The resist pattern is temporary and too soft to use directly. Etching copies it into the oxide, polysilicon, insulator or metal that form the device.",
      materials: ["Plasma gases such as CF₄/CHF₃ (oxide), HBr/Cl₂ (silicon), O₂ (resist strip)", "Wet etchants such as buffered HF (oxide)"],
      equipment: ["Reactive ion etch (RIE) and inductively coupled plasma chambers", "Wet benches", "Plasma asher for resist strip", "Endpoint detection (optical emission)"],
      output: "The film is patterned exactly like the resist stencil; the resist is then removed.",
      quality: ["Anisotropy (vertical sidewalls) and undercut", "Selectivity to the layer underneath and to resist", "Over-etch and damage", "Uniformity across the wafer", "Residues"],
      next: "New films are deposited on the patterned surface.",
    },
    steps: [
      {
        id: "etch-oxide",
        title: "Etch the oxide window",
        instruction: "Choose plasma (dry) or liquid (wet) etching and an over-etch. Press Play. Wet etching cuts sideways under the resist too.",
        beginner: "The wafer is exposed to a chemical that eats oxide. The resist protects the oxide under it; the oxide in the opening is removed down to the silicon.",
        engineering: "Dry RIE with fluorocarbon chemistry is anisotropic (ion-driven) and selective to Si (≈ 20:1 here); buffered HF is isotropic and almost perfectly selective, undercutting the resist by about the etch depth. Over-etch compensates for thickness and rate non-uniformity.",
        change: "The oxide has a window down to bare silicon where the resist was open.",
        model: "process-cell",
        level: "etch",
        params: [choice("mode", "Etch type", [["dry", "Dry (plasma)"], ["wet", "Wet (HF)"]], "dry"), range("over", "Over-etch", 0, 60, 5, 20, "%")],
        fab: (s, c, p) => {
          const wet = c.str("mode") === "wet";
          return etch(s, { targets: ["oxide"], depth: maxThickness(s, "oxide") * (1 + c.num("over") / 100), anisotropy: wet ? 0 : 0.97, selectivity: wet ? 500 : 20, resistErosion: wet ? 0 : 0.25 }, p);
        },
        readouts: (c, after, before) => {
          const t = before ? maxThickness(before, "oxide") : 0;
          const wet = c.str("mode") === "wet";
          const out: Readout[] = [
            { label: "Oxide to remove", value: nm(t) },
            { label: "Undercut under the resist", value: wet ? `≈ ${nm(t * (1 + c.num("over") / 100))}` : "≈ 0 nm" },
          ];
          if (after && before) out.push({ label: "Silicon lost in the window", value: nm(Math.max(0, before.si[col(80, SLICE_IZ)] - after.si[col(80, SLICE_IZ)])) });
          return out;
        },
      },
      {
        id: "strip",
        title: "Strip the resist",
        instruction: "Press Play to remove the resist with an oxygen plasma.",
        beginner: "The resist has done its job, so it is burned off, leaving the patterned oxide.",
        engineering: "Oxygen-plasma ashing followed by a wet clean (e.g. sulphuric acid–peroxide) removes the resist and residues.",
        change: "The pattern now exists in the oxide itself: a window of bare silicon surrounded by field oxide.",
        model: "process-cell",
        level: "strip",
        fab: (s, _c, p) => stripResist(s, p),
      },
    ],
  },
  {
    n: 6,
    id: "deposition",
    title: "Deposition",
    short: "Deposition",
    summary: "Add thin films on top of the wafer: here the gate dielectric, the polysilicon gate and the spacers.",
    variation: "Each film is matched to a technique: ALD for ultra-thin, conformal films; CVD for most dielectrics and polysilicon; PVD for metals and liners; epitaxy for crystalline silicon or SiGe. Advanced transistors use high-k/metal gates formed after the source and drain (gate-last).",
    knowledge: {
      why: "Chips are built up from dozens of films: insulators, conductors and semiconductors. Deposition adds them with controlled thickness, composition and coverage.",
      materials: ["ALD precursors such as HfCl₄ or TEMAHf with water", "Silane (SiH₄) for polysilicon", "Dichlorosilane + ammonia for silicon nitride", "Sputtering targets for metals"],
      equipment: ["ALD reactors", "LPCVD furnaces", "PECVD chambers", "PVD (sputter) chambers", "Epitaxy reactors"],
      output: "Thin films of known thickness: here a gate stack patterned into a 200 nm gate with nitride spacers.",
      quality: ["Thickness and uniformity", "Step coverage (conformality)", "Film stress, density and composition", "Particles", "Interface quality"],
      next: "The gate and spacers act as a mask for implanting the source and drain.",
    },
    steps: [
      {
        id: "gate-dielectric",
        title: "Deposit the gate dielectric (ALD)",
        instruction: "Choose the number of ALD cycles and press Play. Each cycle adds about one tenth of a nanometre.",
        beginner: "An extremely thin insulating film is built up one layer of atoms at a time. It will separate the gate from the channel.",
        engineering: "Atomic layer deposition alternates self-limiting precursor and oxidant pulses (≈ 0.1 nm/cycle for HfO₂). Older flows grow a thermal SiO₂ gate oxide instead. Films under 8 nm are drawn at 8 nm so they stay visible.",
        change: "A thin, perfectly even high-k film covers everything.",
        model: "process-cell",
        level: "deposit",
        params: [range("cycles", "ALD cycles", 20, 80, 5, 40)],
        fab: (s, c, p) => deposit(s, { material: "gate-dielectric", thickness: c.num("cycles") * 0.1, conformality: 1 }, p),
        readouts: (c) => [{ label: "Gate dielectric", value: `${fmt(c.num("cycles") * 0.1, 1)} nm of HfO₂` }],
      },
      {
        id: "poly",
        title: "Deposit polysilicon (LPCVD)",
        instruction: "Set the film thickness and press Play.",
        beginner: "A layer of silicon made of many tiny crystals is deposited from a gas. It will become the gate electrode.",
        engineering: "LPCVD from silane at ≈ 620 °C, ≈ 10 nm/min. The film is highly conformal; it is later doped to conduct well.",
        change: "Polysilicon covers the whole surface, following its steps.",
        model: "process-cell",
        level: "deposit",
        params: [range("thickness", "Thickness", 100, 300, 10, 150, "nm")],
        fab: (s, c, p) => deposit(s, { material: "poly", thickness: c.num("thickness"), conformality: DEPOSITION.lpcvd.conformality }, p),
        readouts: (c) => [{ label: "Deposition time", value: `≈ ${fmt(c.num("thickness") / 10)} min at ≈ 10 nm/min` }],
      },
      {
        id: "gate-pattern",
        title: "Pattern the gate",
        instruction: "This repeats stages 4 and 5 with the gate mask. Pick the light source and press Play. With i-line light the 200 nm gate is too small to print.",
        beginner: "The lithography and etching steps run again, this time with a mask that keeps only a narrow strip of polysilicon: the gate.",
        engineering: "Coat, expose (gate mask, a 200 nm chrome line), develop, then anisotropic HBr/Cl₂ etch of the poly stopping on the gate dielectric, a dielectric etch, and strip. The gate length is the most critical dimension on the chip.",
        change: "A narrow polysilicon gate on its dielectric crosses the active area.",
        repeats: "Lithography and etching, with the gate mask",
        model: "process-cell",
        level: "etch",
        mask: "gate",
        params: [choice("source", "Light source", [["KrF", "KrF 248 nm"], ["ArF", "ArF 193 nm"], ["i-line", "i-line 365 nm"]], "KrF")],
        fab: (s, c, p) => {
          let t = litho(s, "gate", c.str("source") as ExposureSource, c.str("source") === "i-line" ? 0.6 : 0.8);
          t = etch(t, { targets: ["poly"], depth: maxThickness(s, "poly") * 1.15, anisotropy: 0.98, selectivity: 50, resistErosion: 0.2 }, p);
          t = etch(t, { targets: ["gate-dielectric"], depth: maxThickness(s, "gate-dielectric") * 1.3 * p, anisotropy: 0.98, selectivity: 30 });
          return p >= 1 ? stripResist(t) : t;
        },
        readouts: (_c, after) => (after ? [{ label: "Printed gate length", value: gateLength(after) > 0 ? nm(gateLength(after)) : "no gate printed" }] : []),
      },
      {
        id: "spacer-film",
        title: "Deposit the spacer film",
        instruction: "Compare deposition techniques: choose one and press Play. Watch how thickly each one coats the sides of the gate.",
        beginner: "A film of silicon nitride is deposited over the gate. How well it coats the gate's sides depends on the method.",
        engineering: "Conformality differs: ALD and LPCVD coat sidewalls almost as thickly as tops; PECVD less; sputtering (PVD) much less because atoms arrive in straight lines. Spacers are normally LPCVD or ALD nitride.",
        change: "Nitride covers the gate, thicker or thinner on its sides depending on the technique.",
        model: "process-cell",
        level: "deposit",
        params: [
          choice("technique", "Technique", [["lpcvd", "LPCVD"], ["ald", "ALD"], ["pecvd", "PECVD"], ["pvd", "PVD (sputter)"]], "lpcvd"),
          range("thickness", "Thickness", 40, 120, 10, 80, "nm"),
        ],
        fab: (s, c, p) => deposit(s, { material: "spacer", thickness: c.num("thickness"), conformality: DEPOSITION[c.str("technique") as DepositionTechnique].conformality }, p),
        readouts: (c) => {
          const d = DEPOSITION[c.str("technique") as DepositionTechnique];
          return [
            { label: "Technique", value: d.name },
            { label: "Sidewall ÷ top thickness", value: fmt(d.conformality, 2) },
            { label: "Typical rate", value: d.rate },
            { label: "Temperature", value: d.temperature },
          ];
        },
      },
      {
        id: "spacer-etch",
        title: "Etch back to form spacers",
        instruction: "Press Play. A vertical plasma etch with no mask removes the flat parts of the film and leaves it only on the gate's sides.",
        beginner: "Etching straight down removes the film everywhere except along the sides of the gate, leaving two thin walls.",
        engineering: "Blanket anisotropic etch of the nominal thickness plus over-etch; the thicker vertical film at the gate sidewalls survives as spacers, which offset the source/drain implant from the gate edge.",
        change: "Thin nitride spacers line both sides of the gate.",
        model: "process-cell",
        level: "etch",
        fab: (s, c, p) => etch(s, { targets: ["spacer"], depth: c.num("thickness", "spacer-film") * 1.1, anisotropy: 1, selectivity: 15 }, p),
        readouts: (_c, after) => (after ? [{ label: "Spacer width at the base", value: nm(spacerWidth(after)) }] : []),
      },
    ],
  },
  {
    n: 7,
    id: "implant",
    title: "Ion implantation and doping",
    short: "Doping",
    summary: "Shoot dopant ions into the silicon to make n-type and p-type regions, then anneal to activate them.",
    variation: "A CMOS flow has 10–20 implants: wells, threshold adjust, halos, extensions and deep source/drain for both n- and p-channel transistors, each with its own mask, species, energy and dose. Some regions are doped in-situ during epitaxy instead.",
    knowledge: {
      why: "The p-type substrate becomes a transistor only when n-type source and drain regions are formed next to the gate. Implantation places an exact number of dopant atoms at a chosen depth.",
      materials: ["Dopant gases or solids: arsine or arsenic, phosphine, boron trifluoride", "Masks: resist, the gate and spacers, oxide"],
      equipment: ["Ion implanter: ion source, mass-analysing magnet, accelerator, beam scanner, end station with Faraday dose measurement", "Rapid thermal anneal (RTA) or furnace"],
      output: "n⁺ source and drain regions aligned to the gate (self-aligned), with a p–n junction around each.",
      quality: ["Dose accuracy and uniformity", "Depth and junction depth", "Channelling", "Crystal damage and its repair", "Dopant activation and diffusion"],
      next: "The device is covered with insulator, which is then planarised.",
    },
    steps: [
      {
        id: "sd-implant",
        title: "Implant the source and drain",
        instruction: "Choose the dopant, energy and dose, then press Play. The gate, spacers and field oxide block the ions; they only reach the silicon beside the gate.",
        beginner: "Dopant atoms are turned into ions and fired at the wafer. Where they hit bare silicon they bury themselves just below the surface, turning it n-type.",
        engineering: "Implanted atoms come to rest in a roughly Gaussian profile around the projected range Rp with straggle ΔRp; dose sets the area under it. Energy here sets Rp; the gate and spacers mask the channel so the source and drain are self-aligned.",
        change: "Dopant ions are buried beside the gate; the crystal there is damaged and the dopants are not yet active.",
        model: "process-cell",
        level: "implant",
        params: [
          choice("dopant", "Dopant", [["arsenic", "Arsenic (n-type)"], ["phosphorus", "Phosphorus (n-type)"], ["boron", "Boron (p-type)"]], "arsenic"),
          range("energy", "Energy", 5, 80, 5, 30, "keV"),
          range("dose", "Dose", 13, 16, 0.25, 15, "log₁₀ cm⁻²", { log: true }),
        ],
        fab: (s, c, p) => implant(s, { dopant: c.str("dopant") as Dopant, keV: c.num("energy"), dose: 10 ** c.num("dose") }, p),
        readouts: (c, after) => {
          const d = c.str("dopant") as Dopant;
          const { rp, drp } = implantRange(d, c.num("energy"));
          const out: Readout[] = [
            { label: "Projected range Rp", value: nm(rp) },
            { label: "Straggle ΔRp", value: nm(drp) },
            { label: "Peak concentration", value: `${sci(peakConcentration(10 ** c.num("dose"), drp))} cm⁻³` },
          ];
          if (DOPANTS[d].type === "p") out.push({ label: "Note", value: "Boron in p-type silicon makes no junction: for a p-channel transistor the region would first get an n-well." });
          else if (after) out.push({ label: "Junction depth (source)", value: nm(junctionDepth(after, col(SOURCE_IX, SLICE_IZ))) });
          return out;
        },
      },
      {
        id: "anneal",
        title: "Anneal to activate",
        instruction: "Set the anneal temperature and time and press Play. Longer, hotter anneals spread the dopants deeper.",
        beginner: "A quick, very hot heat treatment repairs the crystal and lets the dopant atoms take their places in it, so they can conduct.",
        engineering: "Rapid thermal anneal recrystallises the damaged layer and activates dopants; profiles broaden by √(2Dt) with Arrhenius diffusivity (intrinsic values; enhanced diffusion is left out). Advanced nodes use spike or laser anneals to keep junctions shallow.",
        change: "The source and drain are active n-type regions with p–n junctions to the p-type substrate.",
        model: "process-cell",
        level: "anneal",
        params: [range("temp", "Temperature", 900, 1100, 10, 1000, "°C"), range("time", "Time", 1, 60, 1, 10, "s")],
        fab: (s, c, p) => anneal(s, { tempC: c.num("temp"), seconds: c.num("time") }, p),
        readouts: (c, after) => {
          const d = c.str("dopant", "sd-implant") as Dopant;
          const out: Readout[] = [{ label: `${DOPANTS[d].name} diffusion length`, value: nm(diffusionLength(d, c.num("temp"), c.num("time"))) }];
          if (after && DOPANTS[d].type === "n") out.push({ label: "Junction depth (source)", value: nm(junctionDepth(after, col(SOURCE_IX, SLICE_IZ))) });
          out.push({ label: "Substrate (p-type)", value: `${sci(dopingForResistivity(c.num("rho", "melt"), "p"))} cm⁻³ boron` });
          return out;
        },
      },
    ],
  },
  {
    n: 8,
    id: "cmp",
    title: "Chemical mechanical planarization",
    short: "CMP",
    summary: "Cover the device with insulator and polish it flat so the next layers can be patterned.",
    variation: "CMP is used many times: for trench isolation, the pre-metal dielectric, tungsten plugs and every copper wiring level. Pads, slurries and endpoint methods differ for each material.",
    knowledge: {
      why: "Each layer adds bumps. Lithography can only focus on a nearly flat surface, and metal wiring needs flat insulator, so the surface is polished flat.",
      materials: ["Deposited oxide (PECVD or HDP)", "Slurry: abrasive particles (silica, ceria) in a chemical solution", "Polyurethane polishing pad"],
      equipment: ["PECVD/HDP-CVD chamber", "CMP polisher: rotating platen and pad, wafer carrier, slurry dispense, pad conditioner", "Post-CMP cleaner", "Thickness metrology"],
      output: "A flat insulator surface over the transistor, the right thickness above the gate.",
      quality: ["Remaining thickness and uniformity", "Dishing and erosion", "Scratches", "Slurry residue"],
      next: "Contact holes are etched through the flat insulator.",
    },
    steps: [
      {
        id: "ild",
        title: "Deposit the insulator",
        instruction: "Set the oxide thickness and press Play. The film follows the bumps of the gate.",
        beginner: "A thick layer of glass-like insulator covers the transistor. It is lumpy because it follows the shape underneath.",
        engineering: "Pre-metal dielectric (PMD) by PECVD or HDP-CVD oxide, often doped (BPSG); topography from the gate stack is replicated in the film surface.",
        change: "A thick oxide covers everything, with bumps over the gate and field oxide.",
        model: "process-cell",
        level: "deposit",
        params: [range("thickness", "Thickness", 500, 1000, 50, 700, "nm")],
        fab: (s, c, p) => deposit(s, { material: "ild", thickness: c.num("thickness"), conformality: DEPOSITION.pecvd.conformality }, p),
        readouts: (_c, after) => (after ? [{ label: "Surface step height", value: nm(topography(after).step) }] : []),
      },
      {
        id: "planarize",
        title: "Polish it flat",
        instruction: "Set pad pressure, speed and time, then press Play. High spots are polished first until the surface is flat.",
        beginner: "The wafer is pressed face-down onto a spinning pad with a chemical slurry. It is ground and dissolved at the same time until it is flat.",
        engineering: "Removal follows Preston's equation, RR = Kp·P·V. Raised areas see higher local pressure and are removed first, so step height falls with removal; the polish stops at a target thickness above the gate.",
        change: "The insulator surface is flat; the gate is buried at a controlled depth below it.",
        model: "process-cell",
        level: "cmp",
        params: [range("pressure", "Pressure", 10, 40, 1, 24, "kPa"), range("speed", "Pad speed", 0.5, 2, 0.1, 1, "m/s"), range("time", "Time", 0.5, 4, 0.1, 2, "min")],
        fab: (s, c, p) => polish(s, cmpPlane(s, c), p),
        readouts: (c, after, before) => {
          const rate = prestonRate(c.num("pressure"), c.num("speed"));
          const out: Readout[] = [
            { label: "Removal rate (Preston)", value: `${fmt(rate)} nm/min` },
            { label: "Planned removal", value: nm(rate * c.num("time")) },
          ];
          if (before && after) out.push({ label: "Step height", value: `${nm(topography(before).step)} → ${nm(topography(after).step)}` });
          if (before && cmpPlane(before, c) > topography(before).max - rate * c.num("time") + 1) out.push({ label: "Endpoint", value: "Stopped 150 nm above the gate to protect it" });
          return out;
        },
      },
    ],
  },
  {
    n: 9,
    id: "metallization",
    title: "Metallization",
    short: "Metal",
    summary: "Connect the transistor: tungsten contacts down to it, then copper wires and vias above.",
    variation: "Older chips use aluminium wires patterned by etching; modern chips use copper damascene (trenches filled and polished) with 10–15+ wiring levels, low-k insulators and, at the smallest pitches, cobalt or ruthenium. Here two levels show the idea.",
    knowledge: {
      why: "A transistor is useless until it is wired up. Contacts reach the silicon and gate; layers of wires and vias connect billions of transistors into circuits and bring power and signals to the pads.",
      materials: ["Titanium/titanium nitride liner and tungsten (contacts)", "Low-k dielectric between wires", "Tantalum nitride/tantalum barrier and copper seed", "Electroplated copper"],
      equipment: ["Lithography and plasma etch again", "ALD/CVD (liner, tungsten)", "PVD (barrier, seed)", "Electroplating cells", "CMP polishers"],
      output: "Source, drain and gate connected through tungsten contacts to copper metal 1, and the drain on up through a via to metal 2.",
      quality: ["Contact resistance", "Voids in fills", "Barrier coverage (copper must not reach the silicon)", "Electromigration and reliability", "Dishing and erosion after CMP", "Shorts between neighbouring lines"],
      next: "When all levels are built and covered with passivation, every die is inspected and tested.",
    },
    steps: [
      {
        id: "contacts",
        title: "Open the contact holes",
        instruction: "This repeats lithography and etching with the contact mask. Press Play to etch holes down to the source, drain and gate.",
        beginner: "Small holes are etched through the insulator so metal can reach the transistor.",
        engineering: "Contact litho (ArF here) and a high-aspect-ratio oxide etch that stops on silicon and on the gate (silicide in real flows). Contact CD and the etch stop are critical.",
        change: "Holes reach down to the source and drain (and, off this slice, the gate).",
        repeats: "Lithography and etching, with the contact mask",
        model: "process-cell",
        level: "etch",
        mask: "contact",
        fab: (s, _c, p) => {
          let t = litho(s, "contact", "ArF", 0.85, 1.15);
          t = etch(t, { targets: ["ild"], depth: maxThickness(s, "ild") * 1.15, anisotropy: 0.98, selectivity: 30, resistErosion: 0.3 }, p);
          return p >= 1 ? stripResist(t) : t;
        },
      },
      {
        id: "tungsten",
        title: "Fill the contacts with tungsten",
        instruction: "Press Play to line the holes with titanium nitride and fill them with tungsten.",
        beginner: "The holes are lined with a thin barrier and filled with tungsten metal, which flows into narrow holes well.",
        engineering: "Ti/TiN liner (adhesion and barrier against fluorine) by CVD/ALD, then WF₆ + H₂ CVD tungsten fills conformally from the walls inward.",
        change: "Tungsten fills the holes and covers the surface.",
        model: "process-cell",
        level: "deposit",
        fab: (s, _c, p) => {
          const t = deposit(s, { material: "liner", thickness: 10, conformality: 1 }, Math.min(1, p * 3));
          return p > 0.34 ? deposit(t, { material: "tungsten", thickness: 120, conformality: 1 }, (p - 0.34) / 0.66) : t;
        },
      },
      {
        id: "w-cmp",
        title: "Polish back to plugs",
        instruction: "Press Play to polish off the tungsten on top, leaving plugs in the holes.",
        beginner: "Polishing removes the metal from the top surface, leaving metal only inside the holes: the contacts.",
        engineering: "Tungsten CMP stops on the oxide; slight over-polish removes the liner from the field. The result: isolated W plugs flush with the PMD.",
        change: "Tungsten contact plugs sit flush in the flat insulator.",
        model: "process-cell",
        level: "cmp",
        fab: (s, _c, p) => polish(s, materialTop(s, "ild") - 10, p),
      },
      {
        id: "m1-trench",
        title: "Etch trenches for metal 1",
        instruction: "Press Play to deposit a low-k insulator and etch trenches where the first wires go (lithography and etching again).",
        beginner: "Another insulator layer goes on, and grooves are etched into it in the shape of the wires.",
        engineering: "Single damascene: low-k inter-metal dielectric (IMD), metal-1 litho, trench etch stopping on the PMD and tungsten (an etch-stop layer in real flows), strip.",
        change: "Trenches in a new insulator expose the tops of the contacts.",
        repeats: "Deposition, lithography and etching, with the metal 1 mask",
        model: "process-cell",
        level: "etch",
        mask: "metal1",
        fab: (s, _c, p) => {
          let t = deposit(s, { material: "imd", thickness: 250, conformality: 0.6 });
          t = litho(t, "metal1", "ArF", 0.85);
          t = etch(t, { targets: ["imd"], depth: 275, anisotropy: 0.98, selectivity: 20, resistErosion: 0.3 }, p);
          return p >= 1 ? stripResist(t) : t;
        },
      },
      {
        id: "m1-plate",
        title: "Fill with copper",
        instruction: "Set how much copper to plate above the surface and press Play.",
        beginner: "A thin barrier and a copper seed layer are sputtered in, then copper is electroplated until it fills the trenches and covers the surface.",
        engineering: "PVD TaN/Ta barrier and Cu seed, then electroplating with additives that fill bottom-up (superfill) and leave an overburden. The barrier keeps copper, a fast diffuser, out of the silicon.",
        change: "Copper fills the trenches and covers the wafer.",
        model: "process-cell",
        level: "plate",
        params: [range("overburden", "Overburden", 100, 500, 25, 250, "nm")],
        fab: (s, c, p) => {
          const t = deposit(s, { material: "barrier", thickness: 10, conformality: 0.6 }, Math.min(1, p * 4));
          return p > 0.25 ? deposit(t, { material: "copper", thickness: c.num("overburden"), conformality: 1, mode: "fill" }, (p - 0.25) / 0.75) : t;
        },
      },
      {
        id: "m1-cmp",
        title: "Polish to copper wires",
        instruction: "Press Play to polish away the excess copper and barrier.",
        beginner: "Polishing removes all the copper above the insulator, leaving separate copper wires in the grooves.",
        engineering: "Multi-step Cu CMP: bulk copper, then barrier, stopping on the IMD. Wide lines dish and dense areas erode slightly (not modelled).",
        change: "Copper metal-1 wires sit in the insulator, each connected to a contact.",
        model: "process-cell",
        level: "cmp",
        fab: (s, _c, p) => polish(s, materialTop(s, "imd") - 5, p),
      },
      {
        id: "via-m2",
        title: "Add a via and metal 2",
        instruction: "Press Play to build the next level in one go: insulator, via and trench etch, barrier, copper and polish (dual damascene).",
        beginner: "The same idea repeats one level up: a hole (via) connects the drain's wire to a new wire above it.",
        engineering: "Dual damascene: IMD deposition, via and trench patterning (via-first here), one barrier/seed and plating fills both, then CMP. Real chips repeat this for every level, with wider, thicker wires higher up.",
        change: "A copper via joins metal 1 to a metal 2 wire above it.",
        repeats: "Deposition, lithography, etching, deposition and CMP, with the via and metal 2 masks",
        model: "process-cell",
        level: "plate",
        mask: "metal2",
        fab: (s, _c, p) => {
          const imdTop = materialTop(s, "imd");
          let t = deposit(s, { material: "imd", thickness: 420, conformality: 0.6 });
          t = litho(t, "via", "ArF", 0.85, 1.15);
          t = etch(t, { targets: ["imd"], depth: 430, anisotropy: 0.98, selectivity: 30 });
          t = stripResist(t);
          t = litho(t, "metal2", "ArF", 0.85);
          t = etch(t, { targets: ["imd"], depth: 220, anisotropy: 0.98, selectivity: 30 });
          t = stripResist(t);
          t = deposit(t, { material: "barrier", thickness: 10, conformality: 0.6 });
          t = deposit(t, { material: "copper", thickness: 200, conformality: 1, mode: "fill" }, p);
          return p >= 1 ? polish(t, imdTop + 420 - 5) : t;
        },
      },
    ],
  },
  {
    n: 10,
    id: "test",
    title: "Inspection and testing",
    short: "Test",
    summary: "Find defects, test every die electrically and sort them into good and bad.",
    variation: "Inspection happens throughout the flow, not only at the end: after critical lithography, etch and CMP steps. Test programs differ per product; memory adds repair (redundant rows), and some products are tested again after packaging or as known-good dies.",
    knowledge: {
      why: "Some dies are always ruined by particles or process variation. Finding them early saves the cost of packaging bad chips and shows the fab where its process is drifting.",
      materials: ["Probe cards with hundreds to thousands of fine needles or MEMS probes", "Test programs (vectors, parametric limits)"],
      equipment: ["Optical (bright-field, dark-field) and e-beam inspection tools", "SEM defect review", "Wafer prober and automatic test equipment (ATE)", "Parametric testers for test structures in the scribe lines"],
      output: "A wafer map: every die's bin (good, failed and why), used to pick good dies after dicing.",
      quality: ["Yield per wafer and its pattern", "Defect density and type", "Test coverage", "Probe marks and damage"],
      next: "The wafer is thinned and diced; good dies go on to packaging and final test.",
    },
    steps: [
      {
        id: "inspect",
        title: "Scan for defects",
        instruction: "Set the defect density and press Play to scan the wafer. Each red mark is a defect the inspection tool found.",
        beginner: "A tool shines light across the wafer and looks for anything that scatters it: dust, scratches or broken patterns.",
        engineering: "Bright-field and dark-field optical inspection compares each die image with its neighbours (die-to-die) and flags differences; sensitivity is traded against throughput.",
        change: "The wafer has a map of defect locations.",
        model: "wafer-test",
        level: "inspect",
        params: [range("density", "Defect density", 0.05, 2, 0.05, 0.3, "per cm²")],
      },
      {
        id: "review",
        title: "Classify the defects",
        instruction: "Select a defect group to read what each type means.",
        beginner: "Some defects are harmless; others kill a chip. Engineers look at samples under an electron microscope to sort them.",
        engineering: "SEM review samples defects and classifies them (particle, pattern, scratch, residue); automatic classification links them to the tool or step that caused them.",
        change: "Each defect has a type; killer defects are known.",
        model: "wafer-test",
        level: "review",
      },
      {
        id: "probe",
        title: "Probe every die",
        instruction: "Set the die size and press Play. The probe card steps from die to die and tests each one.",
        beginner: "A card with tiny needles touches the pads of each chip in turn, and a tester checks that it works.",
        engineering: "The prober aligns the wafer and indexes die by die (or many at once); ATE runs continuity, leakage, parametric and functional tests, and records a bin for each die.",
        change: "Every complete die has been tested.",
        model: "wafer-test",
        level: "probe",
        params: [range("die", "Die size", 4, 25, 1, 10, "mm")],
      },
      {
        id: "bins",
        title: "Sort the dies",
        instruction: "Look at the wafer map: green dies passed, red ones failed, grey ones at the edge are incomplete. Compare the measured yield with the simple models.",
        beginner: "The test results become a colour map. Only the good dies will be packaged and sold.",
        engineering: "Bins feed yield analysis: Poisson Y = e^(−D·A) treats killer defects as random; Murphy's model allows clustering. Spatial patterns (edge rings, scratches) point to specific tools.",
        change: "Each die is classified; the good ones are known.",
        model: "wafer-test",
        level: "bins",
      },
    ],
  },
];

/* --------------------------------- Running --------------------------------- */

export const ALL_STEPS = STAGES.flatMap((st) => st.steps.map((step) => ({ stage: st, step })));
export const stepIndex = (id: string) => ALL_STEPS.findIndex((s) => s.step.id === id);

export function defaultValues(): FlowValues {
  const v: FlowValues = {};
  for (const { step } of ALL_STEPS) v[step.id] = Object.fromEntries((step.params ?? []).map((p) => [p.id, p.default]));
  return v;
}

export function context(values: FlowValues, stepId: string): FlowContext {
  const get = (paramId: string, sid = stepId) => {
    const v = values[sid]?.[paramId];
    if (v !== undefined) return v;
    const spec = ALL_STEPS.find((s) => s.step.id === sid)?.step.params?.find((p) => p.id === paramId);
    if (!spec) throw new Error(`Unknown parameter ${sid}.${paramId}`);
    return spec.default;
  };
  return { values, get, num: (p, s) => Number(get(p, s)), str: (p, s) => String(get(p, s)) };
}

/** Substrate boron concentration from the resistivity chosen in stage 1. */
export const substrateDoping = (values: FlowValues) => dopingForResistivity(context(values, "melt").num("rho"), "p");

/**
 * Runs the emulated cross-section through the fab steps, caching each
 * state by the parameters of every step up to it, so a change only
 * recomputes from the changed step on.
 */
export class FlowRunner {
  private cache = new Map<string, FabState>();

  constructor(private limit = 64) {}

  private key(values: FlowValues, upto: number) {
    const parts = [substrateDoping(values).toPrecision(4)];
    for (let i = 0; i <= upto; i++) {
      const s = ALL_STEPS[i].step;
      if (s.fab) parts.push(`${s.id}:${JSON.stringify(values[s.id] ?? {})}`);
    }
    return parts.join("|");
  }

  /** State after step `index` (fully done), or before any fab step for earlier indices. */
  after(values: FlowValues, index: number): FabState {
    if (index < 0 || !ALL_STEPS.slice(0, index + 1).some((s) => s.step.fab)) return createState(substrateDoping(values));
    const k = this.key(values, index);
    const hit = this.cache.get(k);
    if (hit) return hit;
    const prev = this.after(values, index - 1);
    const step = ALL_STEPS[index].step;
    const out = step.fab ? step.fab(prev, context(values, step.id), 1) : prev;
    this.cache.set(k, out);
    if (this.cache.size > this.limit) this.cache.delete(this.cache.keys().next().value as string);
    return out;
  }

  /** State partway through step `index` (progress 0..1). */
  during(values: FlowValues, index: number, progress: number): FabState {
    const step = ALL_STEPS[index].step;
    const before = this.after(values, index - 1);
    if (!step.fab || progress >= 1) return this.after(values, index);
    if (progress <= 0) return before;
    return step.fab(before, context(values, step.id), progress);
  }
}

/* ----------------------------- Measurements ----------------------------- */

/** Width of the resist opening along the slice (nm). */
export function openingWidth(s: FabState): number {
  let n = 0;
  for (let ix = 0; ix < GRID.nx; ix++) if (!s.stacks[col(ix, SLICE_IZ)].some((g) => g.m === "resist" || g.m === "resist-exposed")) n++;
  return n * GRID.dx;
}

/** Printed gate length at the slice (nm): width of the polysilicon line. */
export function gateLength(s: FabState): number {
  let n = 0;
  for (let ix = 40; ix < 120; ix++) if (thicknessAt(s, ix, SLICE_IZ, "poly") > 20) n++;
  return n * GRID.dx;
}

/** Width of the spacer at its base on the source side of the gate (nm). */
export function spacerWidth(s: FabState): number {
  let n = 0;
  for (let ix = GATE_IX - 1; ix > 0; ix--) {
    const st = s.stacks[col(ix, SLICE_IZ)];
    if (st.some((g) => g.m === "poly")) continue;
    if (st.some((g) => g.m === "spacer" && g.t > 5)) n++;
    else break;
  }
  return n * GRID.dx;
}

/** CMP target height: the planned removal, but never closer than 150 nm above the top of the gate. */
function cmpPlane(s: FabState, c: FlowContext): number {
  const planned = topography(s).max - prestonRate(c.num("pressure"), c.num("speed")) * c.num("time");
  const gateTop = materialTop(s, "poly");
  return Math.max(planned, (Number.isFinite(gateTop) ? gateTop : materialTop(s, "oxide")) + 150);
}

export { MASKS };
