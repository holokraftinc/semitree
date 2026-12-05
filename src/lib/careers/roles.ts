/**
 * Career roles in the semiconductor industry, connected to what Semitree
 * teaches (Phase 1, 2026-12-05).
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
  /** Skills in plain words. */
  skills: string[];
  /** A typical starting background (degree or diploma). Not a requirement list. */
  background: string;
  /** Learning paths (category ids) that prepare you for it. */
  paths: string[];
  /** A lab that shows the work. */
  lab: { label: string; href: string };
}

export const CAREER_ROLES: CareerRole[] = [
  {
    id: "design-engineer",
    title: "Chip design engineer",
    stage: "chip-design",
    stageLabel: "Design",
    summary: "Describes the logic of a chip in a hardware language and turns an idea into a circuit that can be built.",
    skills: ["Digital logic", "Verilog or VHDL", "Computer architecture"],
    background: "B.E./B.Tech in electronics, electrical or computer engineering",
    paths: ["vlsi-design", "chip-architecture"],
    lab: { label: "Logic Gate Lab", href: "/lab/electronics/logic/" },
  },
  {
    id: "verification-engineer",
    title: "Verification engineer",
    stage: "chip-design",
    stageLabel: "Design",
    summary: "Writes tests and simulations that prove a chip design does what it should before anything is made.",
    skills: ["Testbenches", "SystemVerilog", "Debugging"],
    background: "B.E./B.Tech in electronics or computer engineering",
    paths: ["vlsi-design"],
    lab: { label: "Circuit builder", href: "/lab/electronics/circuits/" },
  },
  {
    id: "physical-design-engineer",
    title: "Physical design engineer",
    stage: "eda",
    stageLabel: "Design tools",
    summary: "Places millions of transistors and the wires between them on the die, and makes sure the layout meets timing and power targets.",
    skills: ["Place and route", "Timing analysis", "EDA tools"],
    background: "B.E./B.Tech or M.Tech in electronics or VLSI",
    paths: ["vlsi-design", "chip-architecture"],
    lab: { label: "Inside a Chip", href: "/labs/inside-a-chip/" },
  },
  {
    id: "process-engineer",
    title: "Process engineer",
    stage: "fab",
    stageLabel: "Fab",
    summary: "Runs and improves one step of chip-making in a fab, such as lithography, etching or deposition, so wafers come out right every time.",
    skills: ["Fab process steps", "Data analysis", "Materials science"],
    background: "B.E./B.Tech or M.Tech in chemical, materials, electrical engineering, or an M.Sc. in physics or chemistry",
    paths: ["manufacturing", "materials"],
    lab: { label: "Wafer Manufacturing Lab", href: "/lab/manufacturing/" },
  },
  {
    id: "equipment-engineer",
    title: "Equipment engineer or technician",
    stage: "semiconductor-equipment",
    stageLabel: "Equipment",
    summary: "Installs, maintains and repairs the machines that make chips, and keeps them running in a cleanroom.",
    skills: ["Machines and vacuum systems", "Troubleshooting", "Cleanroom practice"],
    background: "Diploma or B.E./B.Tech in mechanical, electrical or electronics engineering",
    paths: ["manufacturing"],
    lab: { label: "Process explorer", href: "/lab/manufacturing/process/" },
  },
  {
    id: "device-engineer",
    title: "Device engineer",
    stage: "fab",
    stageLabel: "Fab",
    summary: "Designs and tests the transistors themselves, tuning their shape and materials so they switch fast and leak little.",
    skills: ["Semiconductor physics", "Transistor behaviour", "Measurements"],
    background: "M.Tech, M.Sc. or PhD in electronics, physics or materials",
    paths: ["transistors", "fundamentals"],
    lab: { label: "Transistor Lab", href: "/lab/electronics/transistors/" },
  },
  {
    id: "packaging-engineer",
    title: "Packaging engineer (ATMP/OSAT)",
    stage: "packaging",
    stageLabel: "Assembly and packaging",
    summary: "Designs and runs the steps that turn a bare die into a finished chip: attaching, bonding, moulding and connecting it to the outside world.",
    skills: ["Packaging processes", "Materials and heat", "Reliability"],
    background: "Diploma or B.E./B.Tech in mechanical, electronics, materials or production engineering",
    paths: ["packaging"],
    lab: { label: "Chip Packaging Lab", href: "/lab/packaging/" },
  },
  {
    id: "test-engineer",
    title: "Test engineer",
    stage: "testing",
    stageLabel: "Testing",
    summary: "Writes the programs that test every chip on the wafer and after packaging, and finds out why some chips fail.",
    skills: ["Test programs", "Electronics measurements", "Yield analysis"],
    background: "Diploma or B.E./B.Tech in electronics or electrical engineering",
    paths: ["testing"],
    lab: { label: "Wafer explorer", href: "/lab/manufacturing/wafer/" },
  },
];
