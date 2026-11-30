import { describe, expect, it } from "vitest";
import { createMachine, formatInstruction, runToEnd, step, STAGES } from "./cpu";

describe("toy CPU", () => {
  it("runs the default program to the right result", () => {
    const { machine, events } = runToEnd(createMachine());
    expect(machine.state.regs).toEqual([2, 7, 5, 12]);
    expect(machine.state.mem[10]).toBe(12);
    expect(machine.state.halted).toBe(true);
    // 5 instructions × 5 stages + HALT's fetch, decode, execute.
    expect(events).toHaveLength(28);
  });
  it("steps through the five stages in order", () => {
    let m = createMachine();
    const seen = [];
    for (let i = 0; i < 5; i++) {
      const r = step(m);
      seen.push(r.event.stage);
      m = r.machine;
    }
    expect(seen).toEqual(STAGES);
    expect(m.state.pc).toBe(1);
    expect(m.state.regs[1]).toBe(7);
  });
  it("misses the cache on the first load and hits after", () => {
    const { events } = runToEnd(createMachine());
    const mem = events.filter((e) => e.stage === "memory").map((e) => e.level);
    expect(mem).toEqual(["mem-miss", "mem-hit", "idle", "idle", "mem-write"]);
  });
  it("is immutable and stays halted", () => {
    const m = createMachine();
    step(m);
    expect(m.state.pc).toBe(0);
    const end = runToEnd(m).machine;
    expect(step(end).event.title).toBe("Halted");
  });
  it("formats instructions", () => {
    expect(formatInstruction({ op: "LOAD", rd: 1, addr: 8 })).toBe("LOAD R1, [0x08]");
    expect(formatInstruction({ op: "ADD", rd: 3, ra: 1, rb: 2 })).toBe("ADD R3, R1, R2");
  });
});
