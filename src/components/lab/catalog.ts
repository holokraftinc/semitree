/**
 * The 3D labs as the site presents them (lab hub, homepage, navigation).
 * Plain-language copy for students; every lab here exists and is linked to
 * its real route. Keep in step with src/lib/learn/labLaunch.ts (LABS).
 */
export interface LabCard {
  id: string;
  title: string;
  href: string;
  /** One or two plain sentences: what you do in the lab. */
  blurb: string;
  /** Short "you'll see" tags. */
  tags: string[];
  kind: "3D" | "2D";
}

/** The five labs featured on the homepage and at the top of /lab. */
export const FEATURED_LABS: LabCard[] = [
  {
    id: "chip",
    title: "Inside a Chip",
    href: "/labs/inside-a-chip/",
    blurb: "Start with a whole processor and zoom in six levels, through the package and the wiring, down to a single transistor.",
    tags: ["Package", "Interconnect", "Transistor"],
    kind: "3D",
  },
  {
    id: "transistors",
    title: "Transistor Lab",
    href: "/lab/electronics/transistors/",
    blurb: "Rotate, cut open and compare the four transistor shapes used in chips, from flat planar devices to today's nanosheets.",
    tags: ["Planar", "FinFET", "Gate-all-around"],
    kind: "3D",
  },
  {
    id: "manufacturing",
    title: "Wafer Manufacturing Lab",
    href: "/lab/manufacturing/",
    blurb: "Follow one silicon wafer from a crystal to a tested wafer: ten stages and forty steps, with before and after views.",
    tags: ["Wafer", "Lithography", "Etch and deposit"],
    kind: "3D",
  },
  {
    id: "logic",
    title: "Logic Gate Lab",
    href: "/lab/electronics/logic/",
    blurb: "Flip inputs and watch which transistors switch inside NOT, AND, OR and XOR gates, with live truth tables.",
    tags: ["CMOS", "Truth tables", "Gates"],
    kind: "2D",
  },
  {
    id: "packaging",
    title: "Chip Packaging Lab",
    href: "/lab/packaging/",
    blurb: "Lift a chip package apart layer by layer: lid, die, solder bumps, substrate and the balls that connect it to a board.",
    tags: ["Flip-chip", "2.5D", "Substrate"],
    kind: "3D",
  },
];

/** The other labs, shown below the featured ones on /lab. */
export const MORE_LABS: LabCard[] = [
  {
    id: "switching",
    title: "Switching simulator",
    href: "/lab/electronics/switching/",
    blurb: "Set the voltages on a transistor and watch the channel form and the current change, with an I–V graph.",
    tags: ["Voltage", "Current", "I–V curve"],
    kind: "3D",
  },
  {
    id: "circuits",
    title: "Circuit builder",
    href: "/lab/electronics/circuits/",
    blurb: "Wire switches, gates and lamps together and test an adder, a multiplexer and a memory latch.",
    tags: ["Adders", "Latches"],
    kind: "2D",
  },
  {
    id: "cpu",
    title: "CPU explorer",
    href: "/lab/electronics/cpu/",
    blurb: "Step one instruction at a time through a four-core processor: fetch, decode, execute, memory and write back.",
    tags: ["Cores", "Cache", "Instructions"],
    kind: "3D",
  },
  {
    id: "wafer",
    title: "Wafer explorer",
    href: "/lab/manufacturing/wafer/",
    blurb: "Compare 150, 200 and 300 mm wafers: dies, scribe lines, the notch, the edge and the surface layers.",
    tags: ["Wafer sizes", "Dies"],
    kind: "3D",
  },
  {
    id: "process",
    title: "Process explorer",
    href: "/lab/manufacturing/process/",
    blurb: "Run every step of a simplified chip-making flow and change the process settings.",
    tags: ["40 steps", "Parameters"],
    kind: "3D",
  },
  {
    id: "cross-section",
    title: "Wafer cross-section",
    href: "/lab/manufacturing/cross-section/",
    blurb: "Scrub through the flow in cross-section and switch each material on and off.",
    tags: ["Layers", "Materials"],
    kind: "2D",
  },
];
