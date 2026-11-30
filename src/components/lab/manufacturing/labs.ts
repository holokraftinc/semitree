import type { LabSection } from "../electronics/LabNav";

/** The manufacturing labs, in order. */
export const MANUFACTURING_LABS = [
  { id: "wafer", n: 1, title: "Wafer explorer", short: "Wafer", href: "/lab/manufacturing/wafer/", summary: "A 150, 200 or 300 mm wafer in 3D: dies, scribe lines, edge, notch, thickness and surface layers, with nominal and drawn dimensions side by side." },
  { id: "process", n: 2, title: "Manufacturing process explorer", short: "Process", href: "/lab/manufacturing/process/", summary: "Ten stages from sand to tested wafer: grow the crystal, slice and polish, then oxidise, pattern, etch, deposit, implant, polish, wire up and test, with parameters and before/after views." },
  { id: "cross-section", n: 3, title: "Wafer cross-section", short: "Cross-section", href: "/lab/manufacturing/cross-section/", summary: "Scrub through the whole example flow in cross-section and switch individual materials on and off." },
] as const;

export type ManufacturingLabId = (typeof MANUFACTURING_LABS)[number]["id"];

export const MANUFACTURING_SECTION: LabSection = { title: "Manufacturing lab", hub: "/lab/manufacturing/", labs: MANUFACTURING_LABS };
