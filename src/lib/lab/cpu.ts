/**
 * A toy processor for the CPU architecture explorer: four registers, sixteen
 * words of memory, six instructions and a five-stage cycle (fetch, decode,
 * execute, memory, write back) run one stage at a time with no pipelining.
 * A tiny data cache shows hits and misses. It teaches the order of events in
 * an instruction cycle; it is not a model of any real processor.
 */

export type Reg = 0 | 1 | 2 | 3;
export type Instruction =
  | { op: "LOAD"; rd: Reg; addr: number }
  | { op: "STORE"; rs: Reg; addr: number }
  | { op: "ADD" | "SUB"; rd: Reg; ra: Reg; rb: Reg }
  | { op: "HALT" };

export type Stage = "fetch" | "decode" | "execute" | "memory" | "writeback";
export const STAGES: Stage[] = ["fetch", "decode", "execute", "memory", "writeback"];
export const STAGE_NAMES: Record<Stage, string> = { fetch: "Fetch", decode: "Decode", execute: "Execute", memory: "Memory access", writeback: "Write back" };

/** Engine exploration level shown for each event (see the CPU model's levels). */
export type CpuLevel = "overview" | "fetch" | "decode" | "execute" | "mem-miss" | "mem-hit" | "mem-write" | "wb-alu" | "wb-load" | "idle";

export interface CpuState {
  pc: number;
  regs: [number, number, number, number];
  mem: number[];
  /** Instruction register: the instruction being executed. */
  ir: Instruction | null;
  /** Next stage to run. */
  stage: Stage;
  /** Values latched between stages. */
  latch: { a?: number; b?: number; result?: number; address?: number; data?: number };
  /** Cached memory lines (line index = address >> 2). */
  cachedLines: number[];
  halted: boolean;
  cycle: number;
}

export interface StepEvent {
  stage: Stage;
  level: CpuLevel;
  /** Components (in the 3D model) active in this step, the first is the focus. */
  active: string[];
  title: string;
  detail: string;
  /** Register or memory location changed, for highlighting. */
  changed?: { reg?: Reg; addr?: number; pc?: boolean };
}

export const LINE_WORDS = 4;

export const DEFAULT_PROGRAM: Instruction[] = [
  { op: "LOAD", rd: 1, addr: 8 },
  { op: "LOAD", rd: 2, addr: 9 },
  { op: "ADD", rd: 3, ra: 1, rb: 2 },
  { op: "SUB", rd: 0, ra: 1, rb: 2 },
  { op: "STORE", rs: 3, addr: 10 },
  { op: "HALT" },
];
export const DEFAULT_DATA: Record<number, number> = { 8: 7, 9: 5 };

const r = (n: Reg) => `R${n}`;
const hex = (a: number) => `0x${a.toString(16).toUpperCase().padStart(2, "0")}`;

export function formatInstruction(i: Instruction | null | undefined): string {
  if (!i) return "—";
  switch (i.op) {
    case "LOAD":
      return `LOAD ${r(i.rd)}, [${hex(i.addr)}]`;
    case "STORE":
      return `STORE ${r(i.rs)}, [${hex(i.addr)}]`;
    case "ADD":
    case "SUB":
      return `${i.op} ${r(i.rd)}, ${r(i.ra)}, ${r(i.rb)}`;
    case "HALT":
      return "HALT";
  }
}

/** Program in words 0..n, data elsewhere. Instructions are stored as objects; the index is their address. */
export interface Machine {
  program: Instruction[];
  state: CpuState;
}

export function createMachine(program: Instruction[] = DEFAULT_PROGRAM, data: Record<number, number> = DEFAULT_DATA): Machine {
  const mem = Array.from({ length: 16 }, (_, a) => data[a] ?? 0);
  return {
    program,
    state: { pc: 0, regs: [0, 0, 0, 0], mem, ir: null, stage: "fetch", latch: {}, cachedLines: [], halted: false, cycle: 0 },
  };
}

const C = {
  control: "c0-control",
  regs: "c0-registers",
  alu: "c0-alu",
  l1i: "c0-l1i",
  l1d: "c0-l1d",
  l2: "c0-l2",
  l3: "l3-cache",
  mc: "memory-controller",
  dram: "dram",
  ring: "ring-bus",
  membus: "memory-bus",
};

const nextStage = (s: Stage): Stage => STAGES[(STAGES.indexOf(s) + 1) % STAGES.length];

/** Run one stage. Returns the new machine (immutable) and what happened. */
export function step(m: Machine): { machine: Machine; event: StepEvent } {
  const s = structuredClone(m.state) as CpuState;
  const stage = s.stage;
  let event: StepEvent;
  if (s.halted) {
    return { machine: m, event: { stage, level: "idle", active: [C.control], title: "Halted", detail: "The program has finished. Reset to run it again." } };
  }
  const ir = s.ir;
  switch (stage) {
    case "fetch": {
      const inst = m.program[s.pc] ?? ({ op: "HALT" } as Instruction);
      s.ir = inst;
      s.latch = {};
      const at = s.pc;
      s.pc += 1;
      event = {
        stage,
        level: "fetch",
        active: [C.l1i, C.control],
        title: `Fetch the instruction at address ${at}`,
        detail: `The control unit sends the program counter (${at}) to the instruction cache, which returns "${formatInstruction(inst)}" into the instruction register. The program counter then moves on to ${s.pc}.`,
        changed: { pc: true },
      };
      break;
    }
    case "decode": {
      const i = ir!;
      let detail: string;
      if (i.op === "ADD" || i.op === "SUB") {
        s.latch.a = s.regs[i.ra];
        s.latch.b = s.regs[i.rb];
        detail = `The control unit reads the operation (${i.op}) and the register numbers. The register file supplies ${r(i.ra)} = ${s.latch.a} and ${r(i.rb)} = ${s.latch.b} to the ALU inputs.`;
      } else if (i.op === "STORE") {
        s.latch.data = s.regs[i.rs];
        detail = `The control unit sees a STORE: the value to store, ${r(i.rs)} = ${s.latch.data}, is read from the register file, and the address ${hex(i.addr)} comes from the instruction.`;
      } else if (i.op === "LOAD") {
        detail = `The control unit sees a LOAD into ${r(i.rd)} from address ${hex(i.addr)}, and sets up the steps that follow.`;
      } else {
        detail = "The control unit decodes HALT: the program stops after this instruction.";
      }
      event = { stage, level: "decode", active: [C.control, C.regs], title: `Decode ${formatInstruction(i)}`, detail };
      break;
    }
    case "execute": {
      const i = ir!;
      if (i.op === "ADD" || i.op === "SUB") {
        s.latch.result = i.op === "ADD" ? s.latch.a! + s.latch.b! : s.latch.a! - s.latch.b!;
        event = { stage, level: "execute", active: [C.alu, C.regs], title: `ALU computes ${s.latch.a} ${i.op === "ADD" ? "+" : "−"} ${s.latch.b}`, detail: `The arithmetic logic unit ${i.op === "ADD" ? "adds" : "subtracts"} its inputs and produces ${s.latch.result}.` };
      } else if (i.op === "LOAD" || i.op === "STORE") {
        s.latch.address = i.addr;
        event = { stage, level: "execute", active: [C.alu], title: `Address ${hex(i.addr)} ready`, detail: "For a memory instruction the ALU produces the address (here it comes straight from the instruction; real processors often add an offset to a register)." };
      } else {
        s.halted = true;
        event = { stage, level: "idle", active: [C.control], title: "Halt", detail: "HALT has no work for the ALU; the processor stops." };
      }
      break;
    }
    case "memory": {
      const i = ir!;
      if (i.op === "LOAD" || i.op === "STORE") {
        const line = i.addr >> 2;
        const hit = s.cachedLines.includes(line);
        if (!hit) s.cachedLines = [...s.cachedLines, line];
        if (i.op === "LOAD") {
          s.latch.data = s.mem[i.addr];
          event = hit
            ? { stage, level: "mem-hit", active: [C.l1d], title: `Cache hit: read ${hex(i.addr)}`, detail: `The data cache already holds this line, so the value ${s.latch.data} comes back in a few cycles.` }
            : {
                stage,
                level: "mem-miss",
                active: [C.mc, C.dram, C.l3, C.l2, C.l1d],
                title: `Cache miss: fetch ${hex(i.addr)} from memory`,
                detail: `The line isn't in any cache. The memory controller reads ${LINE_WORDS} words from DRAM over the memory bus; they are copied into the L3, L2 and L1 caches on the way. The value is ${s.latch.data}. A miss like this costs hundreds of cycles.`,
              };
        } else {
          s.mem[i.addr] = s.latch.data!;
          event = {
            stage,
            level: "mem-write",
            active: [C.l1d],
            title: `Store ${s.latch.data} to ${hex(i.addr)}`,
            detail: `${hit ? "The line is in the data cache, so" : "After the line is brought in,"} the value is written into the L1 data cache. It is copied out to DRAM later, when the line is evicted (write-back caching).`,
            changed: { addr: i.addr },
          };
        }
      } else {
        event = { stage, level: "idle", active: [C.control], title: "No memory access", detail: `${formatInstruction(i)} doesn't touch memory, so this stage does nothing.` };
      }
      break;
    }
    case "writeback": {
      const i = ir!;
      if (i.op === "ADD" || i.op === "SUB") {
        s.regs[i.rd] = s.latch.result!;
        event = { stage, level: "wb-alu", active: [C.regs, C.alu], title: `Write ${s.latch.result} to ${r(i.rd)}`, detail: "The ALU result is written back into the register file, ready for later instructions.", changed: { reg: i.rd } };
      } else if (i.op === "LOAD") {
        s.regs[i.rd] = s.latch.data!;
        event = { stage, level: "wb-load", active: [C.regs, C.l1d], title: `Write ${s.latch.data} to ${r(i.rd)}`, detail: "The loaded value is written into the destination register.", changed: { reg: i.rd } };
      } else {
        event = { stage, level: "idle", active: [C.control], title: "Nothing to write back", detail: `${formatInstruction(i)} doesn't produce a register result.` };
      }
      break;
    }
  }
  s.cycle += 1;
  s.stage = s.halted ? "fetch" : nextStage(stage);
  return { machine: { program: m.program, state: s }, event: event! };
}

/** Run to the end (for tests and "run all"). */
export function runToEnd(m: Machine, limit = 500): { machine: Machine; events: StepEvent[] } {
  const events: StepEvent[] = [];
  let cur = m;
  while (!cur.state.halted && events.length < limit) {
    const r = step(cur);
    events.push(r.event);
    cur = r.machine;
  }
  return { machine: cur, events };
}
