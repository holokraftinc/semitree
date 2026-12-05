import type { LabSection } from "../electronics/LabNav";

/** The packaging lab (one lab so far, built on existing models). */
export const PACKAGING_LABS = [
  {
    id: "packaging",
    n: 1,
    title: "Chip packaging explorer",
    short: "Packages",
    href: "/lab/packaging/",
    summary: "Open a flip-chip BGA and a 2.5D processor package in 3D: lid, thermal interface, die, bumps, underfill, interposer, substrate and solder balls.",
  },
] as const;

export const PACKAGING_SECTION: LabSection = { title: "Packaging lab", hub: "/lab/packaging/", labs: PACKAGING_LABS };
