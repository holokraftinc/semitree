/**
 * The chip depth explorer's journey: six levels from the package down to the
 * nanoscale channel. Each level names the engine model and exploration level
 * it shows, and which component to fly into when descending from it.
 */
export type Architecture = "planar-mosfet" | "finfet" | "gaa-nanosheet";

export const ARCHITECTURES: { id: Architecture; label: string; short: string; era: string }[] = [
  { id: "planar-mosfet", label: "Planar MOSFET", short: "Planar", era: "Until ≈ 22 nm-class nodes" },
  { id: "finfet", label: "FinFET", short: "FinFET", era: "≈ 16 nm to 3 nm-class nodes" },
  { id: "gaa-nanosheet", label: "Gate-all-around", short: "GAA", era: "3 nm / 2 nm-class nodes onward" },
];

export interface JourneyLevel {
  /** 1-based level number. */
  n: number;
  id: string;
  title: string;
  /** Breadcrumb label. */
  crumb: string;
  summary: string;
  /** Engine model for this level (level 5 uses the chosen architecture). */
  modelId: string | "architecture";
  /** Engine exploration level within that model. */
  engineLevel: string;
  /** Typical size of what is on screen, for orientation. */
  scaleHint: string;
  /** Component of this level's model to fly into when going one level deeper. */
  descendInto?: string;
  /** Show the conceptual flow animation on arrival. */
  flow: boolean;
}

export const JOURNEY: JourneyLevel[] = [
  {
    n: 1,
    id: "package",
    title: "Chip package",
    crumb: "Package",
    summary: "The complete processor: heat spreader, substrate and solder balls, soldered to a circuit board. Rotate, zoom, explode and select any part.",
    modelId: "processor-package",
    engineLevel: "package",
    scaleHint: "≈ 45 mm across",
    flow: false,
  },
  {
    n: 2,
    id: "thermal",
    title: "Thermal structure",
    crumb: "Thermal",
    summary: "A cross-section through the heat path: silicon die, thermal interface material and heat spreader. The animation shows heat moving up and spreading (conceptual).",
    modelId: "processor-package",
    engineLevel: "thermal",
    scaleHint: "≈ 5 mm tall stack",
    flow: true,
  },
  {
    n: 3,
    id: "interconnect",
    title: "Package interconnects",
    crumb: "Substrate",
    summary: "Lid removed: the silicon interposer with TSVs, microbumps and C4 bumps, substrate copper routing and solder balls. Pulses show signals travelling from the die to the board and to memory (conceptual).",
    modelId: "processor-package",
    engineLevel: "interconnect",
    scaleHint: "Bumps ≈ 40–150 µm apart",
    descendInto: "compute-die",
    flow: true,
  },
  {
    n: 4,
    id: "die",
    title: "Silicon die",
    crumb: "Die",
    summary: "A tiny section of the die: transistors at the bottom, eight copper wiring levels with vias and low-k dielectric above, and the thick power grid on top. Separate the levels to inspect each one.",
    modelId: "die-stack",
    engineLevel: "stack",
    scaleHint: "≈ 1.6 µm wide section",
    descendInto: "devices",
    flow: true,
  },
  {
    n: 5,
    id: "transistor",
    title: "Transistor architecture",
    crumb: "Transistor",
    summary: "One transistor: source, drain, gate, gate dielectric and channel. Switch between planar, FinFET and gate-all-around to see how the gate's grip on the channel has grown.",
    modelId: "architecture",
    engineLevel: "device",
    scaleHint: "≈ 100–200 nm across",
    descendInto: "gate",
    flow: true,
  },
  {
    n: 6,
    id: "nano",
    title: "Nanoscale structure",
    crumb: "Nanoscale",
    summary: "A slice through the channel at nanometre scale: gate electrode, high-k and interfacial oxide, inversion layer and depletion region. Switch the gate on and off to see the channel appear and vanish.",
    modelId: "nano-channel",
    engineLevel: "on",
    scaleHint: "Gate dielectric ≈ 2 nm",
    flow: true,
  },
];

export function modelForLevel(level: JourneyLevel, arch: Architecture): string {
  return level.modelId === "architecture" ? arch : level.modelId;
}

export function journeyLevel(n: number): JourneyLevel {
  return JOURNEY[Math.min(JOURNEY.length, Math.max(1, n)) - 1];
}

/** The explorer's engine models, by id, in journey order (for names in the library and notes). */
export const CHIP_MODELS: { id: string; name: string }[] = [
  { id: "processor-package", name: "Processor package" },
  { id: "die-stack", name: "Silicon die" },
  { id: "planar-mosfet", name: "Planar MOSFET" },
  { id: "finfet", name: "FinFET" },
  { id: "gaa-nanosheet", name: "Gate-all-around transistor" },
  { id: "nano-channel", name: "Nanoscale channel" },
];

export const chipModelName = (id: string | null | undefined): string => CHIP_MODELS.find((m) => m.id === id)?.name ?? (id ? id : "Chip");

/** The journey level (and architecture) that shows an engine model at an engine level. */
export function journeyFor(modelId: string, levelId?: string | null): { level: JourneyLevel; architecture: Architecture } | null {
  const arch = ARCHITECTURES.find((a) => a.id === modelId)?.id;
  const matches = JOURNEY.filter((j) => (j.modelId === "architecture" ? !!arch : j.modelId === modelId));
  if (!matches.length) return null;
  const level = matches.find((j) => j.engineLevel === levelId) ?? matches[0];
  return { level, architecture: arch ?? "finfet" };
}

/** A link that opens the explorer on a model, optionally focused on one of its parts. */
/**
 * Home of the explorer: the Inside a Chip lab. The original /lab/chip/ route
 * still opens the same explorer, so old links, saves and shares keep working.
 */
export const INSIDE_A_CHIP_PATH = "/labs/inside-a-chip/";

export function chipHref(t: { modelId: string; levelId?: string | null; componentId?: string | null }): string {
  const j = journeyFor(t.modelId, t.levelId);
  const q = new URLSearchParams();
  if (j) {
    q.set("level", j.level.id);
    if (j.level.modelId === "architecture") q.set("model", j.architecture);
  }
  if (t.componentId) q.set("component", t.componentId);
  const s = q.toString();
  return s ? `${INSIDE_A_CHIP_PATH}?${s}` : INSIDE_A_CHIP_PATH;
}
