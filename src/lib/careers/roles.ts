/**
 * Career roles in the semiconductor industry, connected to what Semitree
 * teaches (Phase 1, 2026-12-05; extended in Phase 11, 2026-12-06).
 *
 * These are general descriptions of common roles, written for students. They
 * are not job listings: Semitree does not list vacancies or salaries, and
 * links only to its own learning content and industry pages.
 */
export interface CareerRole {
  id: string;
  title: string;
  /** Where in the value chain (supply-chain stage slug, /supply-chain/<slug>). */
  stage: string;
  stageLabel: string;
  /** What the job is, in plain words. */
  summary: string;
  /** What a person in the role does day to day. */
  does: string[];
  /** Skills in plain words. */
  skills: string[];
  /** A typical starting background (degree or diploma). Not a requirement list. */
  background: string;
  /** Learning paths (category ids) that prepare you for it. */
  paths: string[];
  /** An ordered learning path: lesson refs (resolved by resolveLesson). */
  learning: string[];
  /** Labs that show the work (the first is the main one). */
  labs: { label: string; href: string }[];
  /** Recommended educational projects (ids in src/content/projects). */
  projects: string[];
  /** Industry segments in the India explorer where this work happens (ids of src/lib/india/explorer SEGMENTS). */
  segments: ("fab" | "atmp" | "osat" | "design" | "equipment" | "materials" | "research" | "startup")[];
}

export const CAREER_ROLES: CareerRole[] = [
  {
    id: "design-engineer",
    title: "RTL design engineer",
    stage: "chip-design",
    stageLabel: "Design",
    summary: "Describes the logic of a chip in a hardware language (RTL) and turns an idea into a circuit that can be built.",
    does: ["Writes the hardware description of blocks such as counters, ALUs and memories controllers", "Simulates the design and fixes mistakes", "Works with architects on what the chip must do", "Hands the design to synthesis and physical design"],
    skills: ["Digital logic", "Verilog or VHDL", "Computer architecture"],
    background: "B.E./B.Tech in electronics, electrical or computer engineering",
    paths: ["vlsi-design", "chip-architecture"],
    learning: ["learn:digital-electronics", "learn:combinational-circuits", "learn:sequential-circuits", "semi:rtl", "learn:verilog-introduction", "semi:synthesis"],
    labs: [{ label: "Logic Gate Lab", href: "/labs/logic-gates/" }, { label: "Circuit builder", href: "/labs/circuit-builder/" }, { label: "CPU architecture explorer", href: "/labs/cpu/" }],
    projects: ["half-adder", "full-adder", "simple-counter", "rtl-module"],
    segments: ["design", "startup"],
  },
  {
    id: "verification-engineer",
    title: "Verification engineer",
    stage: "chip-design",
    stageLabel: "Design",
    summary: "Writes tests and simulations that prove a chip design does what it should before anything is made.",
    does: ["Builds testbenches that drive a design with many inputs", "Checks outputs against what the design should do", "Tracks which behaviours have been tested", "Finds, reports and helps fix bugs"],
    skills: ["Testbenches", "SystemVerilog", "Debugging"],
    background: "B.E./B.Tech in electronics or computer engineering",
    paths: ["vlsi-design"],
    learning: ["learn:digital-electronics", "learn:sequential-circuits", "semi:rtl", "semi:verification", "semi:signoff"],
    labs: [{ label: "Circuit builder", href: "/labs/circuit-builder/" }, { label: "Logic Gate Lab", href: "/labs/logic-gates/" }],
    projects: ["fsm", "alu-4bit", "rtl-module"],
    segments: ["design"],
  },
  {
    id: "physical-design-engineer",
    title: "Physical design engineer",
    stage: "eda",
    stageLabel: "Design tools",
    summary: "Places millions of transistors and the wires between them on the die, and makes sure the layout meets timing and power targets.",
    does: ["Runs synthesis, floorplanning, placement and routing", "Checks timing, power and layout rules", "Fixes violations by changing the layout", "Prepares the final design for tape-out"],
    skills: ["Place and route", "Timing analysis", "EDA tools"],
    background: "B.E./B.Tech or M.Tech in electronics or VLSI",
    paths: ["vlsi-design", "chip-architecture"],
    learning: ["semi:synthesis", "semi:place-and-route", "semi:physical-design", "semi:signoff", "semi:tapeout"],
    labs: [{ label: "Inside a Chip", href: "/labs/inside-a-chip/" }, { label: "CPU architecture explorer", href: "/labs/cpu/" }],
    projects: ["take-a-chip-apart", "cache-architecture"],
    segments: ["design"],
  },
  {
    id: "dft-engineer",
    title: "DFT engineer",
    stage: "testing",
    stageLabel: "Testing",
    summary: "Adds test structures to a chip design so that manufacturing defects can be found in every chip made.",
    does: ["Adds scan chains and built-in self-test logic to a design", "Generates test patterns and checks how many faults they find", "Works with the test team so patterns run on the tester", "Debugs chips that fail the patterns"],
    skills: ["Digital design", "Fault models and test patterns", "Scripting"],
    background: "B.E./B.Tech or M.Tech in electronics or VLSI",
    paths: ["vlsi-design", "testing"],
    learning: ["learn:sequential-circuits", "semi:introduction-to-semiconductor-testing", "semi:test-methods", "semi:wafer-test", "semi:test-yield-reliability"],
    labs: [{ label: "Wafer explorer", href: "/labs/manufacturing/wafer/" }, { label: "Circuit builder", href: "/labs/circuit-builder/" }],
    projects: ["register", "chips-per-wafer"],
    segments: ["design", "osat"],
  },
  {
    id: "process-engineer",
    title: "Process engineer",
    stage: "fab",
    stageLabel: "Fab",
    summary: "Runs and improves one step of chip-making in a fab, such as lithography, etching or deposition, so wafers come out right every time.",
    does: ["Tunes a process step and keeps it stable", "Analyses measurement data to catch drift", "Investigates wafers that fail", "Works with equipment engineers on tool problems"],
    skills: ["Fab process steps", "Data analysis", "Materials science"],
    background: "B.E./B.Tech or M.Tech in chemical, materials, electrical engineering, or an M.Sc. in physics or chemistry",
    paths: ["manufacturing", "materials"],
    learning: ["semi:silicon", "semi:wafer", "semi:oxidation", "semi:photoresist", "semi:lithography", "semi:etching", "semi:metrology"],
    labs: [{ label: "Wafer Manufacturing Lab", href: "/labs/manufacturing/" }, { label: "Manufacturing process explorer", href: "/labs/manufacturing/process/" }, { label: "Wafer cross-section", href: "/labs/manufacturing/cross-section/" }],
    projects: ["manufacturing-flow", "chips-per-wafer"],
    segments: ["fab", "materials", "research"],
  },
  {
    id: "equipment-engineer",
    title: "Equipment engineer or technician",
    stage: "semiconductor-equipment",
    stageLabel: "Equipment",
    summary: "Installs, maintains and repairs the machines that make chips, and keeps them running in a cleanroom.",
    does: ["Installs and sets up tools in the cleanroom", "Does planned maintenance and replaces worn parts", "Diagnoses faults from tool logs and sensors", "Keeps records so a tool can be shown to run within limits"],
    skills: ["Machines and vacuum systems", "Troubleshooting", "Cleanroom practice"],
    background: "Diploma or B.E./B.Tech in mechanical, electrical or electronics engineering",
    paths: ["manufacturing"],
    learning: ["equipment:lithography", "equipment:deposition", "equipment:etching", "equipment:metrology", "equipment:inspection"],
    labs: [{ label: "Manufacturing process explorer", href: "/labs/manufacturing/process/" }, { label: "Wafer Manufacturing Lab", href: "/labs/manufacturing/" }],
    projects: ["manufacturing-flow"],
    segments: ["equipment", "fab"],
  },
  {
    id: "device-engineer",
    title: "Device engineer",
    stage: "fab",
    stageLabel: "Fab",
    summary: "Designs and tests the transistors themselves, tuning their shape and materials so they switch fast and leak little.",
    does: ["Studies how a transistor's shape sets speed and leakage", "Compares planar, FinFET and gate-all-around designs", "Measures devices and models the results", "Feeds findings back to process teams"],
    skills: ["Semiconductor physics", "Transistor behaviour", "Measurements"],
    background: "M.Tech, M.Sc. or PhD in electronics, physics or materials",
    paths: ["transistors", "fundamentals"],
    learning: ["semi:mosfet", "learn:transistor-as-a-switch", "learn:finfet", "learn:gate-all-around", "semi:cmos"],
    labs: [{ label: "Transistor Lab", href: "/labs/transistor/" }, { label: "Transistor simulator", href: "/labs/transistor-simulator/" }, { label: "Inside a Chip", href: "/labs/inside-a-chip/" }],
    projects: ["transistor-switch", "finfet-vs-gaa"],
    segments: ["research", "fab"],
  },
  {
    id: "packaging-engineer",
    title: "Packaging engineer (ATMP/OSAT)",
    stage: "packaging",
    stageLabel: "Assembly and packaging",
    summary: "Designs and runs the steps that turn a bare die into a finished chip: attaching, bonding, moulding and connecting it to the outside world.",
    does: ["Chooses the package type and materials for a chip", "Runs die attach, wire bonding or flip-chip steps", "Studies heat, stress and reliability of a package", "Solves problems that show up in assembly yield"],
    skills: ["Packaging processes", "Materials and heat", "Reliability"],
    background: "Diploma or B.E./B.Tech in mechanical, electronics, materials or production engineering",
    paths: ["packaging"],
    learning: ["semi:what-is-packaging", "semi:wire-bonding", "semi:flip-chip", "semi:wafer-level-packaging", "semi:chiplets", "semi:advanced-packaging"],
    labs: [{ label: "Chip Packaging Lab", href: "/lab/packaging/" }],
    projects: ["open-a-package", "take-a-chip-apart"],
    segments: ["atmp", "osat"],
  },
  {
    id: "test-engineer",
    title: "Test engineer",
    stage: "testing",
    stageLabel: "Testing",
    summary: "Writes the programs that test every chip on the wafer and after packaging, and finds out why some chips fail.",
    does: ["Writes and debugs test programs for a tester", "Sets test limits and checks measurement accuracy", "Analyses yield and failure patterns", "Works with design and packaging teams on failures"],
    skills: ["Test programs", "Electronics measurements", "Yield analysis"],
    background: "Diploma or B.E./B.Tech in electronics or electrical engineering",
    paths: ["testing"],
    learning: ["semi:introduction-to-semiconductor-testing", "semi:test-equipment", "semi:test-methods", "semi:wafer-test", "semi:final-test"],
    labs: [{ label: "Wafer explorer", href: "/labs/manufacturing/wafer/" }],
    projects: ["chips-per-wafer"],
    segments: ["osat", "atmp"],
  },
  {
    id: "supply-chain-professional",
    title: "Semiconductor supply chain professional",
    stage: "raw-materials",
    stageLabel: "Whole supply chain",
    summary: "Plans how materials, equipment, wafers and packaged chips move between companies and countries, and watches where supply can break.",
    does: ["Tracks suppliers of materials, tools and services", "Plans orders against factory schedules and lead times", "Looks for supply risks, such as one source for a key material", "Works with fabs, OSATs and equipment makers on delivery"],
    skills: ["Supplier discovery", "Logistics and planning", "Reading industry data"],
    background: "Any degree with an interest in operations: B.E./B.Tech, MBA or supply chain management",
    paths: ["supply-chain", "india"],
    learning: ["learn:semiconductor-value-chain", "learn:chip-business-models", "learn:india-fabs-and-materials", "learn:india-atmp-osat"],
    labs: [{ label: "Wafer Manufacturing Lab", href: "/labs/manufacturing/" }, { label: "Chip Packaging Lab", href: "/lab/packaging/" }],
    projects: ["manufacturing-flow", "chips-per-wafer"],
    segments: ["materials", "equipment", "fab", "osat", "atmp"],
  },
];
