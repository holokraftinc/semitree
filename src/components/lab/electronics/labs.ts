/** The five electronics labs, in order. */
export const ELECTRONICS_LABS = [
  { id: "transistors", n: 1, title: "Transistor explorer", short: "Transistors", href: "/lab/electronics/transistors/", summary: "Planar, FinFET, gate-all-around nanowire and nanosheet transistors in 3D: rotate, cut, X-ray, explode and inspect every part." },
  { id: "switching", n: 2, title: "Switching simulator", short: "Switching", href: "/lab/electronics/switching/", summary: "Set gate, drain and source voltages and watch the channel form, carriers move and the current respond, with an I–V graph." },
  { id: "logic", n: 3, title: "Logic gate builder", short: "Logic gates", href: "/lab/electronics/logic/", summary: "NOT to XNOR: flip inputs, read truth tables and see which transistors conduct inside each CMOS gate." },
  { id: "circuits", n: 4, title: "Circuit builder", short: "Circuits", href: "/lab/electronics/circuits/", summary: "Place switches, gates and lamps, wire them up and test adders, a multiplexer and a memory latch." },
  { id: "cpu", n: 5, title: "CPU architecture explorer", short: "CPU", href: "/lab/electronics/cpu/", summary: "A four-core processor in 3D: follow one instruction at a time through fetch, decode, execute, memory and write back." },
] as const;

export type ElectronicsLabId = (typeof ELECTRONICS_LABS)[number]["id"];
