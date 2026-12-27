import { place } from "../platform/words";

/** The Mac app runs people's own projects, on their own Mac. */
const LARGE = place.offline;

/** The longest real-time limit a project's settings can hold. The Mac app allows all of it; the website stops at its own limit and keeps the setting. */
export const LONGEST_RUN_SECONDS = 1_800;

/**
 * Every bound on a Chip Lab simulation, in one place.
 *
 * The simulator (Icarus Verilog's vvp, WebAssembly) runs synchronously inside a Web Worker, so the page enforces the
 * wall-clock limit and Cancel by terminating the worker. Everything else is enforced inside the worker, while vvp
 * runs, by hooks that stop it the moment a bound is crossed:
 *
 *  - simulated time: a watchdog thread added to the compiled program calls $finish at the limit;
 *  - value-change events and waveform size: counted as vvp writes the VCD file;
 *  - printed output: counted as vvp writes to stdout ($display, $monitor);
 *  - memory: WebAssembly memory may not grow past the cap.
 *
 * A run stopped by any limit is never PASS (see test-result.ts).
 */
export const SIM_LIMITS = {
  /** Wall-clock time for compile + simulation, once the toolchain has downloaded. Catches zero-delay loops. */
  runTimeoutMs: 15_000,
  /** The longest wall-clock limit a learner can choose in the workspace's run settings. */
  maxRunTimeoutMs: LARGE ? LONGEST_RUN_SECONDS * 1000 : 60_000,
  /** Time to download and start the toolchain (first run on a slow phone connection). */
  loadTimeoutMs: 120_000,
  /**
   * Simulated time, in steps of the design's time precision (the smallest unit of any `timescale). With
   * `timescale 1ns/1ps that is 1 ms of simulated time, about 100,000 cycles of a 100 MHz clock.
   */
  maxSimSteps: 1_000_000_000n,
  /** The same, when the run's settings ask for more. On the Mac 1 s of simulated time in steps of 1 ps. */
  maxChosenSimSteps: LARGE ? 1_000_000_000_000n : 1_000_000_000n,
  /** Value changes written to the waveform (one per signal change). */
  maxValueChanges: 2_000_000,
  /** Bytes of the waveform (VCD) file. */
  maxVcdBytes: 32 * 1024 * 1024,
  /** Characters printed by the simulation before it is stopped (a runaway $display loop). */
  maxStdoutChars: 1_000_000,
  /** Characters of printed output kept and shown. */
  keptStdoutChars: 200_000,
  /** WebAssembly memory of the simulator. */
  maxMemoryBytes: 512 * 1024 * 1024,
  /** Signals loaded into the waveform viewer. */
  maxSignals: 4_000,
} as const;

export type LimitKind = "sim-time" | "events" | "vcd-size" | "output" | "memory" | "wall-clock";

/** Thrown from inside a hook to stop vvp; carries which limit was hit. */
export class LimitHit extends Error {
  constructor(readonly limit: LimitKind) {
    super(`Semitree simulation limit: ${limit}`);
    this.name = "LimitHit";
  }
}

/** Marker printed by the watchdog when the simulated-time limit is reached. */
export const TIME_LIMIT_MARKER = "__SEMITREE_TIME_LIMIT__";
/** Name of the watchdog's scope; hidden from the waveform. */
export const WATCHDOG_SCOPE = "__semitree_limit";

/** The design's time precision exponent (e.g. -12 for 1 ps) from a compiled vvp program, or null. */
export function programPrecision(program: string): number | null {
  const m = /^:vpi_time_precision ([+-]) (\d+);$/m.exec(program);
  if (!m) return null;
  return (m[1] === "-" ? -1 : 1) * Number(m[2]);
}

/**
 * Adds a watchdog thread to a compiled vvp program: after `steps` time steps of the global precision it prints
 * TIME_LIMIT_MARKER and calls $finish. vvp delays are already in precision steps, so this does not change the
 * design's timescale or precision (a Verilog watchdog module with its own `timescale could).
 */
export function addWatchdog(program: string, steps: bigint = SIM_LIMITS.maxSimSteps): string {
  const precision = programPrecision(program);
  const anchor = /^# The file index is used to find the file name in the following table\.\n:file_names /m;
  if (precision === null || !anchor.test(program)) throw new Error("Unexpected compiled program layout: can't add the simulation time limit.");
  const lo = steps & 0xffffffffn;
  const hi = steps >> 32n;
  const thread = [
    `S_semitree_limit .scope module, "${WATCHDOG_SCOPE}" "${WATCHDOG_SCOPE}" 0 0;`,
    ` .timescale ${precision} ${precision};`,
    `    .scope S_semitree_limit;`,
    `T_semitree_limit ;`,
    `    %delay ${lo}, ${hi};`,
    `    %vpi_call 0 0 "$display", "${TIME_LIMIT_MARKER}" {0 0 0};`,
    `    %vpi_call 0 0 "$finish" {0 0 0};`,
    `    %end;`,
    `    .thread T_semitree_limit;`,
    "",
  ].join("\n");
  return program.replace(anchor, (m) => thread + m);
}

/**
 * Caps WebAssembly memory growth: wraps Emscripten's heap-resize import so a request beyond `maxBytes` fails (the
 * program then reports out-of-memory and stops). Returns false if the import couldn't be found.
 */
export function capMemory(imports: WebAssembly.Imports, maxBytes: number, onHit: () => void): boolean {
  let wrapped = false;
  for (const ns of Object.values(imports)) {
    for (const [key, fn] of Object.entries(ns as Record<string, unknown>)) {
      if (typeof fn === "function" && fn.name === "_emscripten_resize_heap") {
        const original = fn as (requested: number) => number | boolean;
        (ns as Record<string, unknown>)[key] = (requested: number) => {
          if ((requested >>> 0) > maxBytes) {
            onHit();
            return 0;
          }
          return original(requested);
        };
        wrapped = true;
      }
    }
  }
  return wrapped;
}
