/**
 * India connections for the parts of a chip, shown on the "India" tab of the
 * Inside a Chip lab.
 *
 * EDITORIAL RULE: only verified, relevant facts. Every entry names a public
 * source (company or government page) and the date it was checked. Status
 * words follow the source ("under construction", "approved", "opened"); no
 * capacity, date or node is added that the source does not state. Where India
 * has no verified activity for a part, the tab says so instead of stretching
 * a link.
 */

export const CHECKED = "2026-12-05";

export interface Source {
  label: string;
  url: string;
}

export interface IndiaActivity {
  id: string;
  /** Who and where. */
  name: string;
  place: string;
  /** As stated by the source. */
  status: string;
  /** What it does that relates to the part, in one or two sentences. */
  what: string;
  source: Source;
}

/** Value-chain segments a part of a chip belongs to. */
export type SegmentId = "assembly-test" | "advanced-packaging" | "wafer-fab" | "chip-design";

export interface Segment {
  id: SegmentId;
  name: string;
  /** How this segment relates to chips, in plain words. */
  about: string;
  activities: IndiaActivity[];
}

const ACT = {
  micronSanand: {
    id: "micron-sanand",
    name: "Micron assembly and test facility",
    place: "Sanand, Gujarat",
    status: "Opened in 2026; commercial production begun",
    what: "Turns DRAM and NAND wafers from Micron's fabs into finished, tested memory and storage products.",
    source: { label: "Evertiq, 1 March 2026", url: "https://evertiq.com/design/2026-03-01-micron-opens-semiconductor-assembly-and-test-facility-in-india" },
  },
  tataJagiroad: {
    id: "tata-jagiroad",
    name: "Tata Electronics assembly and test (OSAT)",
    place: "Jagiroad, Assam",
    status: "Under construction",
    what: "Planned platforms: wire bond, flip chip, and Integrated Systems Packaging (several chips and parts in one package).",
    source: { label: "Tata Electronics, OSAT", url: "https://www.tataelectronics.com/osat" },
  },
  tataDholera: {
    id: "tata-dholera",
    name: "Tata Electronics wafer fab, with PSMC (Taiwan)",
    place: "Dholera, Gujarat",
    status: "Under construction",
    what: "Planned nodes 28 nm to 110 nm, up to 50,000 wafers a month, for chips such as power-management ICs, display drivers and microcontrollers.",
    source: { label: "Tata Group newsroom", url: "https://www.tata.com/newsroom/business/first-indian-fab-semiconductor-dholera" },
  },
  sclMohali: {
    id: "scl-mohali",
    name: "Semi-Conductor Laboratory (SCL)",
    place: "Mohali, Punjab",
    status: "Operating (a public sector unit under MeitY)",
    what: "India's government-owned CMOS fab, used by Indian institutes for chips such as IIT Madras's SHAKTI processors on its 180 nm process.",
    source: { label: "Semi-Conductor Laboratory (Wikipedia)", url: "https://en.wikipedia.org/wiki/Semi-Conductor_Laboratory" },
  },
  glassOdisha: {
    id: "3dgs-odisha",
    name: "3D Glass Solutions advanced packaging unit",
    place: "Info Valley, Bhubaneswar, Odisha",
    status: "Approved under the India Semiconductor Mission (August 2025)",
    what: "Glass panel substrates, advanced packaging and 3D heterogeneous integration modules: the kind of base that carries several dies side by side.",
    source: { label: "PIB, MeitY", url: "https://pib.gov.in/PressReleasePage.aspx?PRID=2155459" },
  },
  dli: {
    id: "ism-dli",
    name: "Design Linked Incentive (DLI) scheme",
    place: "India Semiconductor Mission",
    status: "Running",
    what: "Government support for Indian companies designing integrated circuits, chipsets, systems-on-chip and IP cores, with financial incentives and design infrastructure.",
    source: { label: "India Semiconductor Mission", url: "https://ism.gov.in/design-linked-incentive" },
  },
} satisfies Record<string, IndiaActivity>;

export const SEGMENTS: Record<SegmentId, Segment> = {
  "assembly-test": {
    id: "assembly-test",
    name: "Assembly, testing and packaging (ATMP / OSAT)",
    about: "Finished wafers are cut into dies, mounted on substrates, bumped or wire-bonded, sealed with lids and tested. This is the step that makes this part of the chip.",
    activities: [ACT.micronSanand, ACT.tataJagiroad],
  },
  "advanced-packaging": {
    id: "advanced-packaging",
    name: "Advanced packaging",
    about: "Placing several dies side by side or stacked on a fine-wired base (interposer or glass substrate), as in this 2.5D package.",
    activities: [ACT.glassOdisha, ACT.tataJagiroad],
  },
  "wafer-fab": {
    id: "wafer-fab",
    name: "Wafer fabrication",
    about: "Transistors and their wiring are built on silicon wafers in a fab.",
    activities: [ACT.tataDholera, ACT.sclMohali],
  },
  "chip-design": {
    id: "chip-design",
    name: "Chip design",
    about: "Engineers decide what the transistors and wires do, long before anything is made.",
    activities: [ACT.dli],
  },
};

export interface PartConnection {
  segments: SegmentId[];
  /** A sentence that keeps the link honest, e.g. what India does not make yet. */
  note?: string;
}

const ASSEMBLY: PartConnection = { segments: ["assembly-test"] };
const PACKAGING_25D: PartConnection = { segments: ["advanced-packaging", "assembly-test"] };
const SILICON: PartConnection = { segments: ["wafer-fab", "chip-design"] };
const PLANAR: PartConnection = {
  segments: ["wafer-fab", "chip-design"],
  note: "The nodes planned at Dholera (28 nm and larger) use planar transistors like this one.",
};
const ADVANCED_TRANSISTOR: PartConnection = {
  segments: ["chip-design"],
  note: "None of the fabs announced in India so far plans FinFET or gate-all-around nodes; the planned fab nodes are 28 nm and larger. India's link to these transistors today is design.",
};

/** By model id: a default for the model, plus overrides by component id. */
const BY_MODEL: Record<string, { default: PartConnection | null; parts?: Record<string, PartConnection | null> }> = {
  "processor-package": {
    default: ASSEMBLY,
    parts: {
      pcb: null,
      "pcb-laminate": null,
      "pcb-copper": null,
      interposer: PACKAGING_25D,
      "interposer-silicon": PACKAGING_25D,
      "interposer-tsvs": PACKAGING_25D,
      "interposer-rdl": PACKAGING_25D,
      microbumps: PACKAGING_25D,
      substrate: { segments: ["assembly-test", "advanced-packaging"] },
      "compute-die": SILICON,
      "die-silicon": SILICON,
      "die-beol": SILICON,
      "hbm-1": { segments: ["assembly-test"], note: "Micron's Sanand plant assembles and tests DRAM and NAND products; its source does not say it makes HBM stacks." },
      "hbm-2": { segments: ["assembly-test"], note: "Micron's Sanand plant assembles and tests DRAM and NAND products; its source does not say it makes HBM stacks." },
    },
  },
  "die-stack": { default: SILICON },
  "planar-mosfet": { default: PLANAR },
  finfet: { default: ADVANCED_TRANSISTOR },
  "gaa-nanosheet": { default: ADVANCED_TRANSISTOR },
  "gaa-nanowire": { default: ADVANCED_TRANSISTOR },
  "nano-channel": { default: SILICON },
};

export interface ResolvedConnection {
  segments: Segment[];
  note?: string;
}

/**
 * India connection for a part, or null when there is no verified link to
 * show. Undefined when the model is not covered at all.
 */
export function indiaConnection(modelId: string, componentId: string): ResolvedConnection | null | undefined {
  const m = BY_MODEL[modelId];
  if (!m) return undefined;
  const c = m.parts && componentId in m.parts ? m.parts[componentId] : m.default;
  if (!c) return null;
  return { segments: c.segments.map((s) => SEGMENTS[s]), note: c.note };
}

export const INDIA_MODELS = Object.keys(BY_MODEL);

/** Every activity, for tests and the sources list. */
export function allActivities(): IndiaActivity[] {
  return Object.values(ACT);
}
