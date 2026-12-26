import { describe, expect, it, vi } from "vitest";
import { nodeSimulator } from "@/features/chip-lab/sim-studio/fixtures/node-engine";
import type { CompilerService } from "@/features/chip-lab/compiler/compiler-service";
import type { YosysService } from "@/features/chip-lab/synthesis/yosys-service";
import { checkCases, COUNTER_VCD_SHA256, vcdFingerprint } from "./engine-check";

// The Mac's limits, before anything reads them: the large design has more files than the website takes.
vi.hoisted(() => void (process.env.NEXT_PUBLIC_CHIP_LAB_PLACE = "mac"));

/** The compiler's and synthesis' cases have their own suites in src; here is what only this file adds. */
const simulator = nodeSimulator();
const cases = checkCases({ compiler: null as unknown as CompilerService, synthesis: null as unknown as YosysService, simulator });

describe("the engine check", () => {
  it("has a case for every kind of design, each named once", () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const id of ["compile-F", "compile-G", "compile-large", "simulate-A", "simulate-E", "simulate-H", "time-limit", "cancel", "waveform", "synthesis-counter"]) expect(cases.map((c) => c.id)).toContain(id);
  });

  it("knows the counter's waveform", async () => {
    await cases.find((c) => c.id === "simulate-E")!.run();
    expect(await vcdFingerprint((await simulator.waveform())!.bytes)).toBe(COUNTER_VCD_SHA256);
    await cases.find((c) => c.id === "waveform")!.run();
  }, 60_000);

  it("simulates the large design", () => cases.find((c) => c.id === "simulate-large")!.run().then(() => {}), 120_000);

  it("fails a case whose answer is wrong", async () => {
    const other = checkCases({ compiler: null as unknown as CompilerService, synthesis: null as unknown as YosysService, simulator: { ...simulator, waveform: async () => null } });
    await expect(other.find((c) => c.id === "waveform")!.run()).rejects.toThrow("there is no waveform");
  }, 60_000);
});
