/** The five electronics labs, in order. */
export const ELECTRONICS_LABS = [
  { id: "transistors", n: 1, title: "Transistor explorer", short: "Transistors", href: "/labs/transistor/", summary: "Planar, FinFET, gate-all-around nanowire and nanosheet transistors in 3D: rotate, cut, X-ray, explode and inspect every part." },
  { id: "switching", n: 2, title: "Transistor simulator", short: "Simulator", href: "/labs/transistor-simulator/", summary: "Set gate, drain and source voltages and watch the channel form, carriers move and the current respond, with an I–V graph." },
  { id: "logic", n: 3, title: "Logic gate lab", short: "Logic gates", href: "/labs/logic-gates/", summary: "NOT to XNOR: flip inputs, read truth tables and see which transistors conduct inside each CMOS gate." },
  { id: "circuits", n: 4, title: "Circuit builder", short: "Circuits", href: "/labs/circuit-builder/", summary: "Place input switches, gates and LEDs, wire them up and test adders, a multiplexer and a memory latch." },
  { id: "cpu", n: 5, title: "CPU architecture explorer", short: "CPU", href: "/labs/cpu/", summary: "ALU, registers, control unit, caches, memory and buses in 3D: follow one instruction at a time and see how the parts work together." },
] as const;

export type ElectronicsLabId = (typeof ELECTRONICS_LABS)[number]["id"];
