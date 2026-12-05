/**
 * Hands-on projects (Phase 1, 2026-12-05).
 *
 * Each project is a short, guided task done in labs and tools that already
 * exist on Semitree. Steps link straight into the lab, in the right state,
 * through labHref (the same deep links lessons use), so every link is checked
 * by build-projects.test.ts. These are not graded yet: progress tracking for
 * projects is planned (docs/DEVELOPMENT_ROADMAP.md, R5).
 *
 * Not to be confused with lib/projects/projects.ts, Semitree's own research
 * projects (India map, company database, …), which still live at /projects/<slug>.
 */
import { labHref, type LabTarget } from "@/lib/learn/labLaunch";

export type ProjectLevel = "beginner" | "intermediate" | "advanced";

export const LEVEL_META: Record<ProjectLevel, { label: string; blurb: string }> = {
  beginner: { label: "Beginner", blurb: "No background needed. Start here if you are new to chips." },
  intermediate: { label: "Intermediate", blurb: "For when you know what a transistor and a logic gate are." },
  advanced: { label: "Advanced", blurb: "Longer builds that combine several labs." },
};

export interface ProjectStep {
  text: string;
  /** A lab to open for this step (validated), or a plain site path. */
  lab?: LabTarget;
  href?: string;
  linkLabel?: string;
}

export interface BuildProject {
  id: string;
  level: ProjectLevel;
  title: string;
  /** One or two plain sentences: what you will make or find out. */
  summary: string;
  minutes: number;
  /** Skills in plain words. */
  skills: string[];
  steps: ProjectStep[];
  /** Lessons to read first or alongside (lesson refs, e.g. "learn:inside-a-chip"). */
  lessons: string[];
  /** Learning-path (category) id this project belongs to. */
  category: string;
}

export const BUILD_PROJECTS: BuildProject[] = [
  {
    id: "switch-a-transistor",
    level: "beginner",
    title: "Switch a transistor on and off",
    summary: "Use the gate voltage to turn a transistor on and off, and watch the current change on a live graph.",
    minutes: 15,
    skills: ["What a transistor does", "Threshold voltage", "Reading an I–V graph"],
    steps: [
      { text: "Open the switching simulator with the transistor off. No current flows.", lab: { lab: "switching", preset: "off" } },
      { text: "Raise the gate voltage to just below the threshold and see a tiny leakage current.", lab: { lab: "switching", preset: "weak" } },
      { text: "Turn it fully on and watch the channel fill with carriers and the current jump.", lab: { lab: "switching", preset: "sat" } },
      { text: "Note the gate voltage where the current starts to rise: that is the threshold voltage." },
    ],
    lessons: ["learn:transistor-as-a-switch"],
    category: "transistors",
  },
  {
    id: "take-a-chip-apart",
    level: "beginner",
    title: "Take a processor apart",
    summary: "Start with a whole chip package and zoom in, level by level, until you reach a single transistor.",
    minutes: 20,
    skills: ["Parts of a chip package", "What a die is", "Scale from millimetres to nanometres"],
    steps: [
      { text: "Open the chip explorer at the package and click the heat spreader, the substrate and the solder balls.", lab: { lab: "chip", level: "package" } },
      { text: "Go in to the silicon die and find where the wiring layers sit.", lab: { lab: "chip", level: "die" } },
      { text: "Keep going to a single transistor and read how small it is on the scale bar.", lab: { lab: "chip", level: "transistor" } },
      { text: "Write down the size at each level: package, die, transistor. How many times smaller is each one?" },
    ],
    lessons: ["learn:inside-a-chip"],
    category: "chip-architecture",
  },
  {
    id: "half-adder",
    level: "beginner",
    title: "Build a circuit that adds two bits",
    summary: "Wire two switches, an XOR gate and an AND gate into a half adder, the circuit that adds 1 + 1.",
    minutes: 15,
    skills: ["Logic gates", "Truth tables", "Binary addition"],
    steps: [
      { text: "See how a NAND gate is made from four transistors.", lab: { lab: "logic", preset: "NAND" } },
      { text: "Open the half adder in the circuit builder.", lab: { lab: "circuits", preset: "half-adder" } },
      { text: "Flip the two switches through all four combinations and check each row of the truth table." },
      { text: "Explain why 1 + 1 gives sum 0 and carry 1." },
    ],
    lessons: ["learn:logic-gates-from-transistors"],
    category: "fundamentals",
  },
  {
    id: "nand-everything",
    level: "intermediate",
    title: "Build every gate from NAND",
    summary: "NAND is a universal gate. Use only NAND gates to make NOT, AND and OR, and test each one.",
    minutes: 30,
    skills: ["Universal gates", "Logic design", "Testing a circuit"],
    steps: [
      { text: "Open the NAND-only example: a NOT and an AND made from NANDs.", lab: { lab: "circuits", preset: "nand-universal" } },
      { text: "On an empty canvas, build an OR gate from three NANDs (invert each input, then NAND them).", lab: { lab: "circuits", preset: "empty" } },
      { text: "Compare your circuit's truth table with the OR gate in the logic lab.", lab: { lab: "logic", preset: "OR" } },
    ],
    lessons: ["learn:logic-gates-from-transistors"],
    category: "chip-architecture",
  },
  {
    id: "finfet-vs-gaa",
    level: "intermediate",
    title: "Compare FinFET and gate-all-around transistors",
    summary: "Cut open a FinFET and a nanosheet transistor and work out why chipmakers moved from one to the other.",
    minutes: 25,
    skills: ["Transistor shapes", "Gate control", "Why leakage matters"],
    steps: [
      { text: "Open the FinFET and select its fins.", lab: { lab: "transistors", model: "finfet", component: "fins" } },
      { text: "Switch to the nanosheet and select the stacked sheets.", lab: { lab: "transistors", model: "gaa-nanosheet", component: "nanosheets" } },
      { text: "Count how many sides of the channel the gate touches in each one." },
      { text: "In two sentences, explain why wrapping the gate around the channel helps at small sizes." },
    ],
    lessons: ["learn:finfet", "learn:gate-all-around"],
    category: "transistors",
  },
  {
    id: "chips-per-wafer",
    level: "intermediate",
    title: "Work out how many chips fit on a wafer",
    summary: "Pick a die size, see the dies on a real wafer layout, then estimate how many good chips you would get.",
    minutes: 20,
    skills: ["Wafer sizes", "Dies per wafer", "Yield"],
    steps: [
      { text: "Open a 300 mm wafer and look at the dies, scribe lines and edge.", lab: { lab: "wafer", model: "wafer-300" } },
      { text: "Use the die-per-wafer calculator for a 10 mm × 10 mm die.", href: "/semiconductors/tools/die-per-wafer", linkLabel: "Open the calculator" },
      { text: "Use the yield calculator to estimate how many of those dies work.", href: "/semiconductors/tools/wafer-yield", linkLabel: "Open the calculator" },
      { text: "Double the die area and repeat. What happens to the number of good chips?" },
    ],
    lessons: ["learn:anatomy-of-a-wafer"],
    category: "manufacturing",
  },
  {
    id: "open-a-package",
    level: "intermediate",
    title: "Open up a chip package",
    summary: "Lift a flip-chip package apart and trace how a signal gets from the silicon die to the circuit board.",
    minutes: 15,
    skills: ["Flip-chip packaging", "Bumps and solder balls", "Heat paths"],
    steps: [
      { text: "Open the flip-chip package and select the bumps under the die.", lab: { lab: "packaging", model: "flip-chip-bga", component: "c4-bumps" } },
      { text: "Choose “Inside the package” to lift the layers apart.", lab: { lab: "packaging", model: "flip-chip-bga", level: "inside" } },
      { text: "Switch to the 2.5D package and find the silicon interposer.", lab: { lab: "packaging", model: "processor-package", component: "interposer" } },
      { text: "List the parts a signal passes through, from die to board." },
    ],
    lessons: ["semi:flip-chip"],
    category: "packaging",
  },
  {
    id: "full-adder",
    level: "advanced",
    title: "Build a 2-bit adder",
    summary: "Start from a full adder, then chain two of them so your circuit can add two numbers from 0 to 3.",
    minutes: 45,
    skills: ["Full adders", "Carry chains", "Building bigger circuits from small ones"],
    steps: [
      { text: "Open the full adder and check its truth table for all eight input combinations.", lab: { lab: "circuits", preset: "full-adder" } },
      { text: "On an empty canvas, build two full adders and connect the carry out of the first to the carry in of the second.", lab: { lab: "circuits", preset: "empty" } },
      { text: "Test 1 + 1, 2 + 1 and 3 + 3. Check that the three output lamps show the right binary answer." },
    ],
    lessons: ["learn:logic-gates-from-transistors"],
    category: "vlsi-design",
  },
  {
    id: "make-a-transistor",
    level: "advanced",
    title: "Make a transistor, step by step",
    summary: "Run the main fab steps on a wafer, from growing oxide to the first metal layer, and watch the transistor take shape in cross-section.",
    minutes: 45,
    skills: ["Oxidation", "Lithography", "Etch, implant and metal"],
    steps: [
      { text: "Grow the first oxide layer on the polished wafer.", lab: { lab: "process", step: "oxidize" } },
      { text: "Expose and develop the photoresist, then etch the oxide.", lab: { lab: "process", step: "expose" } },
      { text: "Implant the source and drain.", lab: { lab: "process", step: "sd-implant" } },
      { text: "Watch the same steps in cross-section, from the oxide to the first copper layer.", lab: { lab: "cross-section", step: "oxidize" } },
      { text: "Name the material added or removed at each step." },
    ],
    lessons: ["semi:oxidation", "semi:lithography", "semi:etching"],
    category: "manufacturing",
  },
  {
    id: "trace-an-instruction",
    level: "advanced",
    title: "Follow one instruction through a CPU",
    summary: "Step through fetch, decode, execute, memory and write-back, and see which part of the processor does each job.",
    minutes: 30,
    skills: ["Processor pipeline", "Registers and memory", "Program counter"],
    steps: [
      { text: "Open the CPU explorer and run the sample program one step at a time.", lab: { lab: "cpu" } },
      { text: "Watch the program counter and the register values change at each stage." },
      { text: "Write down which stage reads memory and which stage writes the result." },
    ],
    lessons: ["learn:how-a-processor-runs-an-instruction"],
    category: "chip-architecture",
  },
];

/** The link for a step (lab deep link or plain path), if it has one. */
export function stepHref(s: ProjectStep): string | undefined {
  if (s.lab) return labHref(s.lab);
  return s.href;
}

export const PROJECT_LEVELS: ProjectLevel[] = ["beginner", "intermediate", "advanced"];
export const projectsAt = (level: ProjectLevel) => BUILD_PROJECTS.filter((p) => p.level === level);
