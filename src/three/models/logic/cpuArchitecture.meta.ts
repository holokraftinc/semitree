import type { ComponentEducation, ComponentMeta, FlowPoint, FlowSpec, ModelDefinition, Vec3 } from "../../types";
import { CORE_W, DIE, DIE_TOP, DRAM, L3, MC, RING, centre, coreBlocks, coreX0, onRing } from "./cpuArchitecture.geometry";

type Role = "control" | "registers" | "alu" | "l1i" | "l1d" | "l2";

const EDU: Record<string, ComponentEducation> = {
  board: {
    purpose: "Holds the processor and the memory chips and wires them together.",
    function: "Copper traces on the board carry the memory bus between the processor and DRAM.",
    beginner: "The circuit board the processor and memory sit on.",
    engineering: "Multilayer PCB; DDR channels are length-matched, impedance-controlled trace groups.",
    process: "Laminated copper and glass-epoxy layers, drilled and plated.",
    related: ["memory-bus", "dram"],
  },
  die: {
    purpose: "The single piece of silicon all the processor's blocks are built on.",
    function: "Hosts billions of transistors, organised into the functional blocks shown here.",
    beginner: "The silicon chip itself. Every coloured block is a region of it.",
    engineering: "A client-class die is typically ≈ 100–250 mm²; blocks here are a schematic floor plan, not a real layout.",
    dimensions: "Drawn ≈ 24 × 16 mm",
    process: "Front-end transistor fabrication, then 12–18 copper wiring levels.",
    related: ["core-0", "l3-cache", "memory-controller"],
  },
  core: {
    purpose: "An independent processor that runs its own stream of instructions.",
    function: "Each core fetches, decodes and executes instructions with its own control unit, registers, ALU and private caches.",
    beginner: "One 'brain' of the processor. Four cores can work on four tasks at once.",
    engineering: "Real cores have many execution units, out-of-order scheduling, branch prediction and deep pipelines; this one shows only the essentials.",
    dimensions: "Drawn ≈ 4.8 × 7 mm",
    related: ["ring-bus", "l3-cache"],
  },
  control: {
    purpose: "Direct every step of the instruction cycle.",
    function: "Holds the program counter and instruction register, decodes each instruction and sends control signals to the other blocks.",
    beginner: "The conductor: it reads each instruction and tells the other parts what to do.",
    engineering: "Fetch and decode logic: program counter, instruction register, decoder, and in real cores branch prediction and micro-op queues.",
    process: "Standard-cell logic.",
    related: [],
  },
  registers: {
    purpose: "Hold the values the core is working on right now.",
    function: "A small, very fast memory read by the ALU and written with results. Here four registers, R0–R3.",
    beginner: "The core's scratch pad: a handful of numbers it can reach instantly.",
    engineering: "Multi-ported register file (real cores: 100+ physical registers with renaming); read in under a cycle.",
    process: "Custom SRAM or flip-flop arrays.",
    related: [],
  },
  alu: {
    purpose: "Do the arithmetic and logic.",
    function: "Adds, subtracts, compares and does bitwise operations on values from the registers.",
    beginner: "The calculator inside the core, built from millions of logic gates like the ones in the logic lab.",
    engineering: "Integer ALUs are built from adders (carry-lookahead or prefix trees), shifters and logic units; real cores have several plus floating-point and vector units.",
    process: "Standard-cell and custom datapath logic.",
    related: [],
  },
  l1i: {
    purpose: "Feed instructions to the core quickly.",
    function: "Small cache holding recently used instructions; the fetch stage reads it every cycle.",
    beginner: "A tiny, fast store of the next instructions so the core doesn't wait for main memory.",
    engineering: "Typically 32–64 KB, set-associative, ≈ 4-cycle latency.",
    process: "SRAM arrays.",
    related: [],
  },
  l1d: {
    purpose: "Feed data to the core quickly.",
    function: "Small cache for recently used data; loads and stores go here first.",
    beginner: "A tiny, fast store of the data the program is using.",
    engineering: "Typically 32–64 KB, 4–5 cycle latency, write-back.",
    process: "SRAM arrays.",
    related: [],
  },
  l2: {
    purpose: "Catch what misses the L1 caches.",
    function: "A larger private cache between the L1 caches and the shared L3.",
    beginner: "A bigger, slightly slower store behind the L1 caches.",
    engineering: "Typically 0.5–2 MB per core, ≈ 12–15 cycles.",
    process: "SRAM arrays.",
    related: [],
  },
  "l3-cache": {
    purpose: "Share a large cache between all cores.",
    function: "Last-level cache; data from DRAM passes through it, and cores can find each other's data here.",
    beginner: "A big shared store: slower than L1 and L2, still far faster than main memory.",
    engineering: "Typically 8–64 MB, sliced per core, ≈ 40–60 cycles; slices are reached over the ring bus.",
    process: "SRAM arrays; the largest area of many processor dies.",
    related: ["ring-bus", "memory-controller", "core-0"],
  },
  "memory-controller": {
    purpose: "Talk to main memory.",
    function: "Turns cache-line requests into DRAM commands and moves the data over the memory bus.",
    beginner: "The processor's link to the memory chips.",
    engineering: "Integrated DDR controller: schedules row activations, reads, writes and refresh; the physical interface (PHY) drives the bus.",
    process: "Logic plus analog interface circuits.",
    related: ["memory-bus", "dram", "ring-bus"],
  },
  "data-buses": {
    purpose: "Move data between blocks.",
    function: "On-die ring interconnect between cores, cache and controller, and the off-chip memory bus.",
    beginner: "The roads data travels on.",
    engineering: "Wide parallel links clocked at core speed on die; DDR channels off die.",
    process: "Upper copper wiring levels on the die; traces on the board.",
    related: ["ring-bus", "memory-bus"],
  },
  "ring-bus": {
    purpose: "Connect the cores, the L3 slices and the memory controller.",
    function: "A loop of wide wires with a stop at each block; requests and data travel around it.",
    beginner: "A circular road around the chip with a stop at every block.",
    engineering: "Bidirectional ring, tens of bytes per cycle per direction; larger chips use meshes instead.",
    process: "Upper metal levels.",
    related: ["l3-cache", "memory-controller", "core-0"],
  },
  "memory-bus": {
    purpose: "Carry data between the processor and DRAM.",
    function: "Groups of board traces (DDR channels) for data, address and commands.",
    beginner: "The wires from the processor to the memory chips.",
    engineering: "64-bit DDR channels (two 32-bit sub-channels for DDR5) at several GT/s; traces are length-matched.",
    process: "Printed-circuit traces.",
    related: ["memory-controller", "dram"],
  },
  dram: {
    purpose: "Main memory: hold the program and its data.",
    function: "Much larger than the caches but far slower; every cache miss ends here.",
    beginner: "The computer's main memory chips.",
    engineering: "DDR DRAM: capacitor cells needing refresh; ≈ 80–100 ns latency, hundreds of core cycles.",
    process: "DRAM process (different from logic), packaged and mounted on the board.",
    related: ["memory-bus", "memory-controller"],
  },
};

const ROLE_NAMES: Record<Role, string> = {
  control: "Control unit",
  registers: "Register file",
  alu: "ALU",
  l1i: "L1 instruction cache",
  l1d: "L1 data cache",
  l2: "L2 cache",
};
const ROLE_MATERIAL: Record<Role, ComponentMeta["material"]> = {
  control: "block-control",
  registers: "block-register",
  alu: "block-compute",
  l1i: "block-cache",
  l1d: "block-cache",
  l2: "block-cache",
};
const ROLE_LAYER: Record<Role, string> = { control: "compute", registers: "compute", alu: "compute", l1i: "caches", l1d: "caches", l2: "caches" };

const up = (d: number) => ({ direction: [0, 1, 0] as Vec3, distance: d });

function comp(c: Omit<ComponentMeta, "selectable" | "visible"> & { selectable?: boolean }): ComponentMeta {
  return { selectable: true, visible: true, ...c };
}

const components: ComponentMeta[] = [
  comp({ id: "board", name: "Circuit board", category: "substrate", parentId: null, layerId: "board", material: "fr4", description: "Board carrying the processor and memory.", explode: up(0) }),
  comp({ id: "die", name: "Processor die", category: "die", parentId: null, layerId: "die", material: "silicon", description: "The silicon chip.", explode: up(0), labelPriority: 2 }),
  ...[0, 1, 2, 3].flatMap((i): ComponentMeta[] => [
    comp({
      id: `core-${i}`,
      name: `Core ${i}`,
      category: "functional-block",
      parentId: null,
      layerId: "compute",
      material: "silicon",
      description: i === 0 ? "The core that runs the instruction-cycle demo." : "Another core, identical to core 0.",
      explode: up(2.4),
      labelPriority: i === 0 ? 5 : 3,
    }),
    ...(Object.keys(ROLE_NAMES) as Role[]).map((role) =>
      comp({
        id: `c${i}-${role}`,
        name: `${ROLE_NAMES[role]} (core ${i})`,
        category: "functional-block",
        parentId: `core-${i}`,
        layerId: ROLE_LAYER[role],
        material: ROLE_MATERIAL[role],
        description: EDU[role].purpose,
        explode: up(role === "alu" ? 1.2 : role === "registers" ? 0.9 : role === "control" ? 0.6 : 0.3),
        labelPriority: i === 0 ? 4 : 1,
      }),
    ),
  ]),
  comp({ id: "l3-cache", name: "L3 cache (shared)", category: "functional-block", parentId: null, layerId: "caches", material: "block-cache", description: "Shared last-level cache.", explode: up(1.6), labelPriority: 4 }),
  comp({ id: "memory-controller", name: "Memory controller", category: "functional-block", parentId: null, layerId: "memory", material: "block-io", description: "Link to main memory.", explode: up(1.6), labelPriority: 4 }),
  comp({ id: "data-buses", name: "Data buses", category: "bus", parentId: null, layerId: "interconnect", material: "copper", description: "Ring interconnect and memory bus.", explode: up(0.8), labelPriority: 2 }),
  comp({ id: "ring-bus", name: "Ring bus", category: "bus", parentId: "data-buses", layerId: "interconnect", material: "copper", description: "On-die interconnect.", explode: up(0), labelPriority: 3 }),
  comp({ id: "memory-bus", name: "Memory bus (DDR)", category: "bus", parentId: "data-buses", layerId: "interconnect", material: "copper", description: "Traces to the DRAM.", explode: up(0), labelPriority: 2 }),
  comp({ id: "dram", name: "DRAM (main memory)", category: "package", parentId: null, layerId: "memory", material: "dram-package", description: "Main memory chips.", explode: up(1.5), labelPriority: 3 }),
  ...DRAM.map((_, k) => comp({ id: `dram-${k + 1}`, name: `DRAM chip ${k + 1}`, category: "package", parentId: "dram", layerId: "memory", material: "dram-package", description: "One memory chip.", explode: up(0) })),
];

const roleOf = (id: string) => {
  const m = id.match(/^c\d-(.+)$/);
  if (m) return m[1];
  if (id.startsWith("core-")) return "core";
  if (id.startsWith("dram-")) return "dram";
  return id;
};
const ids = new Set(components.map((c) => c.id));
for (const c of components) {
  const e = EDU[roleOf(c.id)];
  if (!e) continue;
  const i = c.id.match(/^c(\d)-/)?.[1];
  // Core-internal relations point at the sibling blocks of the same core.
  const related =
    i !== undefined
      ? (["control", "registers", "alu", "l1i", "l1d", "l2"] as Role[]).filter((r) => `c${i}-${r}` !== c.id).map((r) => `c${i}-${r}`).slice(0, 4)
      : (e.related ?? []).filter((r) => ids.has(r));
  c.edu = { ...e, related };
}

/* --------------------------- Instruction-cycle flows --------------------------- */

const b0 = coreBlocks(0);
const P = (v: Vec3, c: string): FlowPoint => ({ p: v, c });
const over = 2.4; // height used to route over the core blocks
const cx0 = coreX0(0) + CORE_W / 2;
const at = (role: Role, lift = 0.15) => P(centre(b0[role], lift), `c0-${role}`);
const hop = (role: Role) => P([centre(b0[role])[0], DIE_TOP + over, centre(b0[role])[2]], `c0-${role}`);

function flow(id: string, name: string, levels: string[], paths: FlowPoint[][], color: number, colorEnd?: number, speed = 7): FlowSpec {
  return { kind: "flow", id, name, levels, paths, particlesPerPath: 18, speed, size: 10, spread: 0.12, color, colorEnd };
}

const sliceW = (L3.x1 - L3.x0 - 0.6) / 4;
const slice0: Vec3 = [L3.x0 + sliceW / 2, DIE_TOP + L3.h + 0.15, (L3.z0 + L3.z1) / 2];
const dramTop: Vec3 = [(DRAM[0].x0 + DRAM[0].x1) / 2, DRAM[0].h + 0.15, (DRAM[0].z0 + DRAM[0].z1) / 2];

const effects: FlowSpec[] = [
  flow("pc-out", "Program counter to instruction cache", ["fetch"], [[at("control"), at("l1i")]], 0xc084fc),
  flow("instruction-in", "Instruction to the control unit", ["fetch"], [[P([centre(b0.l1i)[0] + 0.5, centre(b0.l1i)[1], centre(b0.l1i)[2]], "c0-l1i"), P([centre(b0.control)[0] - 0.4, centre(b0.control)[1], centre(b0.control)[2]], "c0-control")]], 0x60a5fa, 0xc084fc),
  flow("decode", "Register numbers to the register file", ["decode"], [[at("control"), at("registers")]], 0xc084fc, 0x2dd4bf),
  flow("operands", "Operands to the ALU", ["execute"], [[at("registers", 0.05), at("alu", 0.05)], [at("registers", 0.45), at("alu", 0.45)]], 0x2dd4bf, 0xfb923c),
  flow(
    "cache-miss",
    "Cache line from DRAM to L1",
    ["mem-miss"],
    [
      [
        P(dramTop, "dram-1"),
        P([dramTop[0], 0.25, DIE.z1 + 0.2], "memory-bus"),
        P([(MC.x0 + MC.x1) / 2, DIE_TOP + MC.h + 0.15, (MC.z0 + MC.z1) / 2], "memory-controller"),
        P(onRing(RING.x0 + RING.w / 2, "cache"), "ring-bus"),
        P(slice0, "l3-cache"),
        P(onRing(cx0, "cache"), "ring-bus"),
        P(onRing(cx0, "core"), "ring-bus"),
        P([cx0, DIE_TOP + over, -1.0], "core-0"),
        hop("l2"),
        at("l2"),
        hop("l1d"),
        at("l1d"),
      ],
    ],
    0x4ade80,
    0x60a5fa,
    11,
  ),
  flow("cache-hit", "Data from the L1 cache", ["mem-hit"], [[at("l1d"), hop("l1d"), hop("registers"), at("registers")]], 0x60a5fa, 0x2dd4bf),
  flow("store", "Data to the L1 cache", ["mem-write"], [[at("registers"), hop("registers"), hop("l1d"), at("l1d")]], 0x2dd4bf, 0x60a5fa),
  flow("writeback-alu", "Result to the register file", ["wb-alu"], [[at("alu", 0.3), at("registers", 0.3)]], 0xfb923c, 0x2dd4bf),
  flow("writeback-load", "Loaded value to the register file", ["wb-load"], [[at("l1d"), hop("l1d"), hop("registers"), at("registers")]], 0x60a5fa, 0x2dd4bf),
];

const level = (id: string, name: string, description: string, cameraPreset = "core") => ({ id, name, description, cameraPreset, explosion: 0 });

export const cpuArchitectureDefinition: ModelDefinition = {
  id: "cpu-architecture",
  name: "Four-core processor (block diagram)",
  version: 1,
  category: "logic",
  description: "A schematic four-core processor: cores with control unit, registers, ALU and caches, a shared L3, a ring bus, a memory controller and DRAM.",
  asset: { kind: "procedural", load: () => import("./cpuArchitecture.build") },
  units: { symbol: "mm", metersPerUnit: 1e-3 },
  defaultCamera: { id: "overview", name: "Overview", position: [14, 24, 30], target: [-1, 0, 2] },
  cameraPresets: [
    { id: "overview", name: "Overview", position: [14, 24, 30], target: [-1, 0, 2] },
    { id: "core", name: "Core 0", position: [-1.5, 11, 8], target: [-8.6, 1, -3.6] },
    { id: "memory", name: "Memory path", position: [10, 30, 34], target: [-4, 0, 3] },
    { id: "top", name: "Floor plan", position: [-1, 38, 2.01], target: [-1, 0, 2] },
  ],
  levels: [
    level("overview", "Overview", "The whole processor: four cores, shared cache, interconnect and memory.", "overview"),
    level("fetch", "Fetch", "The control unit fetches the next instruction from the instruction cache."),
    level("decode", "Decode", "The control unit decodes the instruction and reads the source registers."),
    level("execute", "Execute", "The ALU computes a result or an address."),
    level("mem-miss", "Memory: cache miss", "The data isn't cached, so it comes from DRAM through the memory controller and caches.", "memory"),
    level("mem-hit", "Memory: cache hit", "The data is already in the L1 data cache."),
    level("mem-write", "Memory: store", "The value is written into the L1 data cache."),
    level("wb-alu", "Write back (ALU)", "The ALU result is written to the register file."),
    level("wb-load", "Write back (load)", "The loaded value is written to the register file."),
    level("idle", "Stage idle", "This stage has nothing to do for this instruction."),
  ],
  components,
  layers: [
    { id: "compute", name: "Cores: control, registers, ALU", order: 6, defaultVisible: true, defaultOpacity: 1 },
    { id: "caches", name: "Caches (L1, L2, L3)", order: 5, defaultVisible: true, defaultOpacity: 1 },
    { id: "interconnect", name: "Data buses", order: 4, defaultVisible: true, defaultOpacity: 1 },
    { id: "memory", name: "Memory controller and DRAM", order: 3, defaultVisible: true, defaultOpacity: 1 },
    { id: "die", name: "Die", order: 2, defaultVisible: true, defaultOpacity: 1 },
    { id: "board", name: "Board", order: 1, defaultVisible: true, defaultOpacity: 1 },
  ],
  measurements: [],
  supportedModes: ["solid", "xray", "wireframe"],
  supportsCutaway: true,
  effects,
  fidelity: "schematic",
  fidelityNote:
    "Schematic block diagram, not a real floor plan: block sizes, positions and heights are chosen for clarity, and real cores contain many more units. Colours show function, not material. Data movement is a conceptual illustration of a simplified, unpipelined instruction cycle.",
  sources: ["Hennessy & Patterson, Computer Architecture: A Quantitative Approach (cache hierarchy, instruction cycle)", "Patterson & Hennessy, Computer Organization and Design (five-stage datapath)"],
  grid: { cellSize: 1, sectionSize: 5, fadeDistance: 120 },
};
