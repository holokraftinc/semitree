/**
 * Forwarding table for the removed 3D Labs and Projects sections (2026-12-15,
 * docs/LABS_AND_PROJECTS_REMOVAL.md).
 *
 * Only URLs with a genuine replacement on the remaining site are listed. Each
 * one is a small page (components/layout/MovedPage) that is noindex, points its
 * canonical at the replacement and forwards the browser there: GitHub Pages
 * cannot send a server 301, and a canonical on a noindex page is how a static
 * site tells search engines the move is permanent. Every other old 3D Labs or
 * Projects URL has no page any more and returns the 404 page.
 */

/** Old path (trailing slash) → replacement path. */
export const LABS_AND_PROJECTS_FORWARDS: Record<string, { to: string; title: string; message: string }> = {
  "/labs/manufacturing/": {
    to: "/manufacturing/",
    title: "Semiconductor manufacturing",
    message: "The manufacturing lab has been replaced by the manufacturing explorer.",
  },
  "/labs/manufacturing/process/": {
    to: "/manufacturing/",
    title: "Semiconductor manufacturing",
    message: "The process explorer has been replaced by the manufacturing explorer.",
  },
  "/lab/manufacturing/": {
    to: "/manufacturing/",
    title: "Semiconductor manufacturing",
    message: "The manufacturing lab has been replaced by the manufacturing explorer.",
  },
  "/lab/manufacturing/process/": {
    to: "/manufacturing/",
    title: "Semiconductor manufacturing",
    message: "The process explorer has been replaced by the manufacturing explorer.",
  },
  "/lab/packaging/": {
    to: "/semiconductors/packaging/",
    title: "Semiconductor packaging",
    message: "The packaging lab has been replaced by the packaging guide.",
  },
  "/projects/supply-chain-explorer/": {
    to: "/supply-chain/",
    title: "Supply chain explorer",
    message: "The supply chain research project is now the supply chain explorer.",
  },
  "/projects/manufacturing-tracker/": {
    to: "/manufacturing/",
    title: "Semiconductor manufacturing",
    message: "The manufacturing research project is now the manufacturing explorer.",
  },
  // Opportunities is hidden for now (docs/OPPORTUNITIES_HIDDEN.md): while it is, this old URL returns the 404 page.
  "/projects/industry/": {
    to: "/opportunities/",
    title: "Opportunities",
    message: "Industry problems are now listed under Opportunities.",
  },
};

/**
 * The manufacturing lab's lessons (/labs/manufacturing/<lesson>/, ids from
 * src/lib/labs/fabModules.ts) → the step of the manufacturing explorer that
 * covers the same process (/manufacturing/<step>/, slugs from
 * src/lib/knowledge/manufacturing.ts).
 */
export const FAB_LESSON_FORWARDS: Record<string, string> = {
  "silicon-purification": "silicon",
  "crystal-growth": "ingot",
  "wafer-slicing": "wafer",
  "wafer-polishing": "wafer",
  oxidation: "oxidation",
  photolithography: "lithography",
  etching: "etching",
  deposition: "deposition",
  "ion-implantation": "doping",
  doping: "doping",
  cmp: "cmp",
  metallization: "interconnect",
  inspection: "metrology",
  "wafer-testing": "wafer-test",
};

export const fabLessonForward = (lesson: string) => {
  const step = FAB_LESSON_FORWARDS[lesson];
  return step ? `/manufacturing/${step}/` : undefined;
};
