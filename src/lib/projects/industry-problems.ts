/**
 * Industry project connection (Phase 11): real problems the semiconductor industry works on, each paired with the
 * educational project, lab and lesson in Semitree that teaches the underlying idea.
 *
 * These are EDUCATIONAL concepts. None of them is a real company tool, dataset or job, and the page says so. The
 * links go only to Semitree pages that exist (checked by the unit test).
 */
export interface IndustryProblem {
  id: string;
  title: string;
  /** The real-world problem, in plain words. */
  problem: string;
  /** What a student practises that relates to it (clearly an educational version). */
  concept: string;
  /** Educational projects (ids in src/content/projects). */
  projects: string[];
  /** Labs and tools (internal hrefs). */
  labs: { label: string; href: string }[];
  /** Lesson refs (resolved by resolveLesson). */
  lessons: string[];
  /** Real industry pages in Semitree to see the problem in context. */
  industry: { label: string; href: string }[];
  /** Career role ids that deal with this problem. */
  roles: string[];
}

export const INDUSTRY_PROBLEMS: IndustryProblem[] = [
  {
    id: "material-identification",
    title: "Semiconductor material identification",
    problem: "A fab and its suppliers must know exactly which material is in each layer and each chemical drum, because a wrong or impure material can ruin wafers.",
    concept: "Take a processor apart layer by layer and name the material and role of each layer.",
    projects: ["take-a-chip-apart", "finfet-vs-gaa"],
    labs: [{ label: "Wafer cross-section", href: "/labs/manufacturing/cross-section/" }, { label: "Inside a Chip", href: "/labs/inside-a-chip/" }],
    lessons: ["semi:silicon", "semi:deposition", "semi:metallization"],
    industry: [{ label: "Materials in the supply chain", href: "/semiconductors/materials/" }, { label: "Material suppliers in India", href: "/industry/map/india/?segment=materials#explorer" }],
    roles: ["process-engineer", "supply-chain-professional"],
  },
  {
    id: "supplier-discovery",
    title: "Supplier discovery",
    problem: "A growing industry needs to find which companies supply a material, a tool or a service, and where there is no supplier yet.",
    concept: "Follow one stage of the supply chain and list the company types that work there, using the verified directory.",
    projects: ["manufacturing-flow"],
    labs: [{ label: "Manufacturing process explorer", href: "/labs/manufacturing/process/" }],
    lessons: ["learn:semiconductor-value-chain", "learn:chip-business-models", "learn:india-fabs-and-materials"],
    industry: [
      { label: "Company directory", href: "/industry/companies/" },
      { label: "Supply chain stages", href: "/supply-chain/" },
      { label: "Supplier categories with no verified player yet", href: "/opportunities#gaps-h" },
    ],
    roles: ["supply-chain-professional"],
  },
  {
    id: "equipment-maintenance",
    title: "Equipment maintenance concepts",
    problem: "Chip-making tools run around the clock in a cleanroom, so teams plan maintenance and find faults early to keep wafers moving.",
    concept: "Walk the process flow, find which tool each step uses, and think through what would stop the line if that tool went down.",
    projects: ["manufacturing-flow"],
    labs: [{ label: "Manufacturing process explorer", href: "/labs/manufacturing/process/" }, { label: "Wafer Manufacturing Lab", href: "/labs/manufacturing/" }],
    lessons: ["equipment:lithography", "equipment:etching", "equipment:metrology", "equipment:inspection"],
    industry: [{ label: "Semiconductor equipment", href: "/semiconductors/equipment/" }, { label: "Equipment companies in India", href: "/industry/map/india/?segment=equipment#explorer" }],
    roles: ["equipment-engineer", "process-engineer"],
  },
  {
    id: "packaging-visualization",
    title: "Packaging process visualization",
    problem: "ATMP and OSAT teams turn a bare die into a finished chip through many steps, and engineers need to see how each step changes the package.",
    concept: "Open a chip package in 3D, follow each step from die attach to moulding, and note what can go wrong at each one.",
    projects: ["open-a-package"],
    labs: [{ label: "Chip Packaging Lab", href: "/lab/packaging/" }],
    lessons: ["semi:what-is-packaging", "semi:wire-bonding", "semi:flip-chip", "semi:advanced-packaging"],
    industry: [{ label: "Packaging overview", href: "/semiconductors/packaging/" }, { label: "ATMP facilities in India", href: "/industry/map/india/?segment=atmp#explorer" }, { label: "OSAT in India", href: "/industry/map/india/?segment=osat#explorer" }],
    roles: ["packaging-engineer", "test-engineer"],
  },
  {
    id: "wafer-defect-classification",
    title: "Wafer defect classification concepts",
    problem: "Defects on a wafer cluster in different patterns, and fabs sort them into classes to find which step caused them and to protect yield.",
    concept: "Work out how many chips fit on a wafer, then see how defects at the edge or in a cluster change how many good chips remain.",
    projects: ["chips-per-wafer"],
    labs: [{ label: "Wafer explorer", href: "/labs/manufacturing/wafer/" }, { label: "Wafer yield calculator", href: "/semiconductors/tools/wafer-yield/" }],
    lessons: ["semi:metrology", "semi:wafer-test", "semi:test-yield-reliability"],
    industry: [{ label: "Testing overview", href: "/semiconductors/testing/" }, { label: "Testing stage of the supply chain", href: "/supply-chain/testing/" }],
    roles: ["test-engineer", "process-engineer", "dft-engineer"],
  },
];
