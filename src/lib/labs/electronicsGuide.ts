/**
 * Lessons, examples and component relationships for the Phase 4 electronics
 * labs (/labs/transistor, /labs/transistor-simulator, /labs/logic-gates,
 * /labs/circuit-builder, /labs/cpu).
 *
 * Each lab follows the same pattern: a short lesson you step through (each
 * step sets the lab up to show one idea), examples of where the idea is used,
 * and a specifications panel built from the lab's own model. Lesson actions
 * are plain data so they can be tested without a browser; every lab applies
 * its own kind of action.
 *
 * Only well-documented, general facts go in examples. Dates and products are
 * named only where they are widely reported by the companies themselves.
 */

import type { Bit, GateType } from "@/lib/lab/logic";

export interface LessonStep<A> {
  id: string;
  title: string;
  body: string;
  /** What the lab does when the step opens. */
  action: A;
  /** One thing to try with the controls, shown under the text. */
  tryIt?: string;
}

export interface LabExample {
  title: string;
  body: string;
}

export interface LabGuide<A> {
  lessons: LessonStep<A>[];
  examples: LabExample[];
}

/* ------------------------------------------------------------------ */
/* Lab 1: transistor explorer                                          */
/* ------------------------------------------------------------------ */

export interface TransistorAction {
  model?: "planar-mosfet" | "finfet" | "gaa-nanowire" | "gaa-nanosheet";
  /** Part to select and focus. "channel" means the model's own channel part. */
  component?: string;
  /** Pull every part apart (true) or put them back (false). */
  explode?: boolean;
  /** Show one layer alone, or null to show every layer. */
  isolate?: string | null;
}

export const TRANSISTOR_GUIDE: LabGuide<TransistorAction> = {
  lessons: [
    {
      id: "meet",
      title: "Meet the planar MOSFET",
      body: "A transistor is a switch with three working terminals: source, drain and gate. This is the classic planar MOSFET, the shape used for decades. Drag to rotate it, scroll to zoom, and click any part to read about it.",
      action: { model: "planar-mosfet", explode: false, isolate: null },
      tryIt: "Rotate the model and find the gate on top.",
    },
    {
      id: "source-drain",
      title: "Source and drain",
      body: "Current enters at the source and leaves at the drain. Both are heavily doped regions of silicon on either side of the gate. In an n-type transistor they are rich in free electrons.",
      action: { component: "source" },
      tryIt: "Use Find a part to jump to the drain.",
    },
    {
      id: "gate",
      title: "The gate and its dielectric",
      body: "The gate never touches the silicon. A very thin insulator, the gate dielectric, separates them. A voltage on the gate acts through this insulator by its electric field alone, which is why a MOS transistor's gate draws almost no steady current.",
      action: { component: "gate-dielectric" },
    },
    {
      id: "channel",
      title: "Where the channel forms",
      body: "Under the gate is the channel region. With the gate off, the silicon here blocks current. With the gate on, its field gathers electrons into a thin layer that joins source to drain. The switching simulator shows this happening.",
      action: { component: "channel" },
    },
    {
      id: "explode",
      title: "Take it apart",
      body: "Exploding the model lifts every part away from the others so you can see how they stack: substrate at the bottom, then the channel, the gate stack and the metal contacts on top.",
      action: { explode: true, component: "gate" },
      tryIt: "Use the Explode control in the toolbar to set how far apart the parts go.",
    },
    {
      id: "finfet",
      title: "Stand the channel up: FinFET",
      body: "As transistors shrank, a gate on one face could no longer stop current leaking under it. The FinFET turns the channel into thin vertical fins so the gate wraps three sides of each one.",
      action: { model: "finfet", component: "channel", explode: false },
    },
    {
      id: "isolate",
      title: "Look at one layer on its own",
      body: "Isolating a layer hides everything else. Here only the channel layer is shown, so you can count the fins and see that drive strength comes in whole fins.",
      action: { isolate: "channel" },
      tryIt: "In Layers, press another layer's isolate button, then press it again to bring everything back.",
    },
    {
      id: "nanosheet",
      title: "Wrap it all the way: nanosheets",
      body: "In a gate-all-around transistor the gate surrounds every channel on all sides. Nanosheets are wide, flat channels stacked like shelves; their width can be tuned for more or less current.",
      action: { model: "gaa-nanosheet", component: "channel", isolate: null },
    },
    {
      id: "nanowire",
      title: "Compare: nanowires",
      body: "Nanowires are the round form of gate-all-around. A round channel gives the most even gate control, but each thin wire carries little current, which is why production moved to wider sheets.",
      action: { model: "gaa-nanowire", component: "channel" },
      tryIt: "Use the comparison table to see how far each gate wraps.",
    },
  ],
  examples: [
    {
      title: "Planar transistors are still everywhere",
      body: "Microcontrollers, power-management chips, sensors and many automotive chips are made on mature planar processes, where cost and reliability matter more than the smallest size.",
    },
    {
      title: "FinFET in phones and PCs",
      body: "Intel was first to ship FinFETs in volume, calling them tri-gate transistors, in its 22 nm processors of 2012. Most leading-edge phone and computer chips of the following decade used FinFETs.",
    },
    {
      title: "Gate-all-around at the leading edge",
      body: "Samsung began producing 3 nm chips with gate-all-around nanosheet transistors in 2022. TSMC's N2 process and Intel's 18A process (where it is called RibbonFET) also use nanosheets.",
    },
  ],
};

/* ------------------------------------------------------------------ */
/* Lab 2: transistor simulator                                         */
/* ------------------------------------------------------------------ */

export interface SimulatorAction {
  vg: number;
  vd: number;
  vs: number;
}

export const SIMULATOR_GUIDE: LabGuide<SimulatorAction> = {
  lessons: [
    {
      id: "off",
      title: "Gate at 0 V: OFF",
      body: "With no gate voltage there is no channel. Even with 1 V across drain and source, only a tiny leakage current flows. The badge on the view shows the state and current.",
      action: { vg: 0, vd: 1, vs: 0 },
      tryIt: "Raise the drain voltage: the current stays tiny.",
    },
    {
      id: "threshold",
      title: "Near the threshold",
      body: "As the gate voltage approaches the threshold (0.35 V in this model), a few electrons gather under the gate. The current grows about ten times for every small step in gate voltage, but the transistor is still mostly off.",
      action: { vg: 0.4, vd: 1, vs: 0 },
    },
    {
      id: "linear",
      title: "ON with a small drain voltage",
      body: "Well above threshold the gate has built a full channel. With only a small drain voltage the channel behaves like a resistor: double Vds and the current roughly doubles.",
      action: { vg: 1.2, vd: 0.15, vs: 0 },
      tryIt: "Nudge the drain voltage up a little and watch the current follow.",
    },
    {
      id: "saturation",
      title: "ON and saturated",
      body: "With a large drain voltage the channel pinches off near the drain. The current now depends mainly on the gate voltage, not the drain voltage. Digital circuits switch through this region.",
      action: { vg: 1.2, vd: 1.2, vs: 0 },
      tryIt: "Move the drain slider: the current barely changes.",
    },
    {
      id: "gate-controls",
      title: "The gate sets the current",
      body: "Lower the gate voltage while keeping the drain high and the current falls steeply. This is how a small gate signal controls a much larger flow: the basis of every amplifier and logic gate.",
      action: { vg: 0.8, vd: 1.2, vs: 0 },
    },
    {
      id: "source",
      title: "What the source voltage does",
      body: "What matters is the voltage between the terminals, not each one alone. Raising the source to 0.6 V cuts Vgs to 0.6 V, so the same 1.2 V gate now gives far less current.",
      action: { vg: 1.2, vd: 1.2, vs: 0.6 },
    },
    {
      id: "reversed",
      title: "Swap drain and source",
      body: "A MOSFET is symmetric. Put the drain below the source and the two simply swap roles: the current flows the other way.",
      action: { vg: 1.2, vd: 0, vs: 1 },
    },
  ],
  examples: [
    {
      title: "A logic gate is two switches",
      body: "Inside a CMOS inverter one transistor connects the output to the supply and the other to ground. The gate voltage turns one on and the other off. The logic gate lab shows this for every gate.",
    },
    {
      title: "Why chips leak power when idle",
      body: "An OFF transistor still lets a small current through, the leakage you saw at 0 V. Billions of transistors each leaking a little is a large part of a modern chip's idle power.",
    },
    {
      title: "Lower voltage, less power",
      body: "Switching power grows with the square of the supply voltage, so chips run their transistors at around 1 V or less. The threshold voltage limits how low that can go.",
    },
  ],
};

/* ------------------------------------------------------------------ */
/* Lab 3: logic gate lab                                               */
/* ------------------------------------------------------------------ */

export interface LogicAction {
  gate: GateType;
  inputs: Bit[];
}

export const LOGIC_GUIDE: LabGuide<LogicAction> = {
  lessons: [
    {
      id: "not",
      title: "NOT: the simplest gate",
      body: "A NOT gate, or inverter, outputs the opposite of its input. Inside it are just two transistors: a pMOS to the supply and an nMOS to ground.",
      action: { gate: "NOT", inputs: [0, 0] },
      tryIt: "Click input A and watch which transistor conducts.",
    },
    {
      id: "and",
      title: "AND: both must be 1",
      body: "AND outputs 1 only when every input is 1. Read the truth table on the right: three of the four rows give 0.",
      action: { gate: "AND", inputs: [1, 1] },
      tryIt: "Click a row in the truth table to set those inputs.",
    },
    {
      id: "or",
      title: "OR: either will do",
      body: "OR outputs 1 when at least one input is 1. Its Boolean expression is written A + B, where + means OR, not addition.",
      action: { gate: "OR", inputs: [1, 0] },
    },
    {
      id: "nand",
      title: "NAND: the workhorse",
      body: "NAND is AND followed by NOT. In CMOS it needs only four transistors, fewer than AND's six, because a single CMOS stage always inverts. Any logic at all can be built from NAND gates alone.",
      action: { gate: "NAND", inputs: [1, 1] },
      tryIt: "Compare the transistor count shown for NAND and AND.",
    },
    {
      id: "nor",
      title: "NOR: also universal",
      body: "NOR is OR followed by NOT. Its pMOS transistors sit in series and its nMOS in parallel: the mirror image of NAND.",
      action: { gate: "NOR", inputs: [0, 0] },
    },
    {
      id: "xor",
      title: "XOR: are they different?",
      body: "XOR outputs 1 when its inputs differ. Adding two bits gives a sum of A XOR B, which is why every adder is built around XOR gates.",
      action: { gate: "XOR", inputs: [1, 0] },
    },
    {
      id: "xnor",
      title: "XNOR: are they equal?",
      body: "XNOR is the opposite of XOR: 1 when both inputs match. Chains of XNOR gates compare whole numbers bit by bit.",
      action: { gate: "XNOR", inputs: [1, 1] },
      tryIt: "Turn the signal-path highlight off and on to trace the conducting path.",
    },
  ],
  examples: [
    { title: "Adders", body: "A half adder is one XOR (sum) and one AND (carry). Chained full adders add whole numbers inside every processor's ALU. Build one in the circuit builder." },
    { title: "NAND flash", body: "The flash memory in phones and SSDs is called NAND flash because its memory cells are connected in series strings, like the transistors in a NAND gate's pull-down network." },
    { title: "Parity and error checks", body: "XOR-ing the bits of a word gives its parity. Memory and data links use XOR-based codes to detect and correct errors." },
  ],
};

/* ------------------------------------------------------------------ */
/* Lab 4: circuit builder                                              */
/* ------------------------------------------------------------------ */

export interface CircuitAction {
  preset: string;
}

export const CIRCUIT_GUIDE: LabGuide<CircuitAction> = {
  lessons: [
    {
      id: "half-adder",
      title: "A half adder",
      body: "Two switches feed an XOR gate (the sum) and an AND gate (the carry). Click the switches to add two bits: 1 + 1 gives sum 0, carry 1, which is 10 in binary.",
      action: { preset: "half-adder" },
      tryIt: "Check every row of the truth table against binary addition.",
    },
    {
      id: "full-adder",
      title: "A full adder",
      body: "A full adder also takes a carry in from the bit below. Chain one per bit and you can add numbers of any width.",
      action: { preset: "full-adder" },
    },
    {
      id: "mux",
      title: "Choosing with a multiplexer",
      body: "A multiplexer passes one of two inputs to the output, picked by a select line. Processors use them everywhere to choose where data goes next.",
      action: { preset: "mux" },
      tryIt: "Flip the select switch and see which input reaches the LED.",
    },
    {
      id: "latch",
      title: "Memory from two gates",
      body: "Two NOR gates wired into each other form an SR latch. Set it, release the switch, and the output stays on: the circuit remembers one bit.",
      action: { preset: "sr-latch" },
    },
    {
      id: "nand",
      title: "Everything from NAND",
      body: "A NAND with both inputs joined acts as NOT, and NAND followed by NOT acts as AND. This is why NAND is called universal.",
      action: { preset: "nand-universal" },
    },
    {
      id: "build",
      title: "Build your own",
      body: "Start from an empty canvas. Add switches, gates and LEDs, then drag from an output port on the right of a part to an input port on the left of another. The lab refuses connections that are not allowed and says why.",
      action: { preset: "empty" },
      tryIt: "Build an OR gate from three NAND gates.",
    },
  ],
  examples: [
    { title: "Inside an ALU", body: "The arithmetic logic unit of a processor is a large circuit of adders and multiplexers like the ones here, with a select input that picks the operation." },
    { title: "Registers and SRAM", body: "Cross-coupled gates that hold a bit are the basis of latches, flip-flops and the SRAM cells used in processor caches." },
    { title: "Checked wiring", body: "Real chip-design tools check every connection too. Here an input can take only one wire and a wire must run from an output to an input." },
  ],
};

/* ------------------------------------------------------------------ */
/* Lab 5: CPU architecture explorer                                    */
/* ------------------------------------------------------------------ */

export interface CpuAction {
  /** Part to select and focus. */
  component?: string;
  /** Engine level to show (see the CPU model's levels). */
  level?: string;
  /** Reset the instruction-cycle demo. */
  reset?: boolean;
}

export const CPU_GUIDE: LabGuide<CpuAction> = {
  lessons: [
    {
      id: "overview",
      title: "The whole processor",
      body: "This block diagram shows a four-core processor on its board, with main memory (DRAM) beside it. The blocks are placed for clarity, not copied from a real chip's floor plan.",
      action: { level: "overview", reset: true },
    },
    {
      id: "control",
      title: "The control unit runs the show",
      body: "The control unit holds the program counter, fetches each instruction, decodes it and sends control signals telling every other block what to do in each step.",
      action: { component: "c0-control" },
    },
    {
      id: "registers",
      title: "Registers: the working memory",
      body: "Registers are a handful of very fast storage slots right next to the ALU. Instructions read their operands from registers and write results back to them.",
      action: { component: "c0-registers" },
    },
    {
      id: "alu",
      title: "The ALU does the arithmetic",
      body: "The arithmetic logic unit adds, subtracts and compares. It takes two values from the registers, the control unit tells it which operation to do, and the result goes back to a register.",
      action: { component: "c0-alu" },
    },
    {
      id: "cache",
      title: "Caches keep data close",
      body: "Main memory is far slower than the core. Caches keep recently used instructions and data nearby: a small L1 for each core, a larger L2 and an L3 shared by all cores.",
      action: { component: "c0-l1d" },
    },
    {
      id: "memory",
      title: "Memory and the buses between",
      body: "Data buses carry values between blocks: a ring links the cores to the shared L3, and the memory controller drives the DDR bus to the DRAM chips on the board.",
      action: { component: "memory-controller" },
    },
    {
      id: "run",
      title: "Run one instruction at a time",
      body: "Now press Step to run the program one stage at a time. Each step lights up the blocks involved and says what moved where. The relationships list shows which links are in use.",
      action: { reset: true },
      tryIt: "Step through the first LOAD and note the cache miss, then the hit on the second LOAD.",
    },
  ],
  examples: [
    { title: "Every app is these steps", body: "Opening a web page or a photo runs billions of fetch, decode, execute steps like these. Real processors overlap many instructions at once (pipelining) and run several per clock cycle." },
    { title: "Why caches matter", body: "A trip to DRAM takes tens of nanoseconds, enough time for a core to run hundreds of instructions. Good use of caches is often what makes software fast." },
    { title: "More cores, shared memory", body: "Each core here has its own control unit, registers, ALU and L1 and L2 caches, and all four share the L3 and memory. Phone and laptop processors are organised the same way, with more and different cores." },
  ],
};

/**
 * How the CPU blocks depend on each other. Every id must exist in the
 * cpu-architecture model (checked by electronicsGuide.test.ts). Ids are core 0's.
 */
export interface CpuLink {
  id: string;
  from: string;
  to: string;
  /** What passes along the link. */
  carries: string;
  /** Instruction-cycle stages that use it. */
  stages: Array<"fetch" | "decode" | "execute" | "memory" | "writeback">;
}

export const CPU_LINKS: CpuLink[] = [
  { id: "ctl-l1i", from: "c0-control", to: "c0-l1i", carries: "The program counter goes out; the next instruction comes back.", stages: ["fetch"] },
  { id: "ctl-regs", from: "c0-control", to: "c0-registers", carries: "Decoded register numbers select which registers to read and write.", stages: ["decode", "writeback"] },
  { id: "ctl-alu", from: "c0-control", to: "c0-alu", carries: "Control signals choose the operation: add, subtract or pass an address.", stages: ["execute"] },
  { id: "regs-alu", from: "c0-registers", to: "c0-alu", carries: "Operand values flow into the ALU.", stages: ["execute"] },
  { id: "alu-regs", from: "c0-alu", to: "c0-registers", carries: "The result is written back to a register.", stages: ["writeback"] },
  { id: "alu-l1d", from: "c0-alu", to: "c0-l1d", carries: "Load and store addresses go to the L1 data cache; data comes back or is written.", stages: ["memory"] },
  { id: "l1d-regs", from: "c0-l1d", to: "c0-registers", carries: "A loaded value is written into the destination register.", stages: ["writeback"] },
  { id: "l1-l2", from: "c0-l1d", to: "c0-l2", carries: "On an L1 miss the line is fetched from L2.", stages: ["memory"] },
  { id: "l2-l3", from: "c0-l2", to: "l3-cache", carries: "On an L2 miss the request travels the ring bus to the shared L3.", stages: ["memory"] },
  { id: "l3-mc", from: "l3-cache", to: "memory-controller", carries: "On an L3 miss the memory controller is asked for the line.", stages: ["memory"] },
  { id: "mc-dram", from: "memory-controller", to: "dram", carries: "The memory controller reads or writes DRAM over the DDR memory bus.", stages: ["memory"] },
];

/** Links in use for one instruction-cycle step: both ends are among the step's active blocks. */
export function activeCpuLinks(stage: CpuLink["stages"][number], active: readonly string[]): string[] {
  return CPU_LINKS.filter((l) => l.stages.includes(stage) && active.includes(l.from) && active.includes(l.to)).map((l) => l.id);
}
