/**
 * The simulator adapter for the engine that runs in the browser (Icarus Verilog as WebAssembly, in a Web Worker).
 *
 * This is the only file of Simulation Studio that knows which program does the work. One worker job compiles,
 * elaborates and executes; the engine announces each stage as it starts. Its files live in memory, made for that job
 * alone, and are gone with it.
 */
import { place } from "@/features/chip-lab/platform/words";
import { PRODUCT } from "../branding";
import { COMPILE_LIMITS, COMPILER_VERSION } from "../compiler/compiler-types";
import { validateSimRequest } from "../simulation/simulate-core";
import { SIM_LIMITS } from "../simulation/simulation-limits";
import { emptyResult, type SimulationService } from "../simulation/simulation-service";
import { DEFAULT_ENGINE } from "./sim-config";
import type { SimPhase, SimulatorAdapter } from "./sim-types";

const PHASES: Record<string, SimPhase> = { loading: "loading", preprocessing: "compiling", compiling: "compiling", elaborating: "elaborating", simulating: "executing", parsing: "collecting" };

/** "Chrome 143" from a user-agent string. Only the browser's name and main version: enough to explain a difference. */
export function browserName(ua: string): string {
  const m = /(Edg|OPR|Firefox|FxiOS|CriOS|Chrome)\/(\d+)/.exec(ua.includes("Edg/") ? ua.slice(ua.indexOf("Edg/")) : ua.includes("OPR/") ? ua.slice(ua.indexOf("OPR/")) : ua);
  if (m) return `${{ Edg: "Edge", OPR: "Opera", FxiOS: "Firefox", CriOS: "Chrome" }[m[1]] ?? m[1]} ${m[2]}`;
  const safari = /Version\/(\d+)[^ ]* .*Safari/.exec(ua);
  return safari ? `Safari ${safari[1]}` : "unknown browser";
}

/** `service` is given lazily, so the simulator isn't downloaded until the first run. */
export function browserSimulator(service: () => Promise<Pick<SimulationService, "run" | "cancel" | "downloadVcd">>): SimulatorAdapter {
  /** Cancel was pressed before the simulator itself was there to be stopped. */
  let stopped = false;
  let running = false;
  return {
    id: DEFAULT_ENGINE,
    label: PRODUCT.simulator,
    version: COMPILER_VERSION,
    languages: ["2005", "2012"],
    capabilities: { cancel: true, parameterOverrides: true, seed: "plusarg", waveform: true },
    limits: {
      maxFiles: COMPILE_LIMITS.maxFiles,
      maxTotalChars: COMPILE_LIMITS.maxTotalChars,
      maxRunSeconds: SIM_LIMITS.maxRunTimeoutMs / 1000,
      maxTimeSteps: Number(SIM_LIMITS.maxSimSteps),
      maxOutputChars: SIM_LIMITS.maxStdoutChars,
      maxMemoryBytes: SIM_LIMITS.maxMemoryBytes,
      maxWaveformBytes: SIM_LIMITS.maxVcdBytes,
    },
    environment: () => (place.offline ? "the Mac app" : `browser: ${typeof navigator === "undefined" ? "none" : browserName(navigator.userAgent)}`),
    validate: validateSimRequest,
    async run(job, { runTimeoutMs, onPhase, onOutput }) {
      if (running) return emptyResult("rejected", "A simulation is already running.", 0);
      running = true;
      stopped = false;
      onPhase?.("loading");
      try {
        const svc = await service();
        if (stopped) return emptyResult("cancelled", "Simulation stopped before it started.", 0);
        return (await svc.run({ ...job, waveToPage: false }, (p) => p in PHASES && onPhase?.(PHASES[p]), { runTimeoutMs, onOutput })).result;
      } catch {
        return emptyResult("crashed", `The simulator couldn't be loaded. ${place.check}`, 0);
      } finally {
        running = false;
      }
    },
    cancel() {
      if (!running) return;
      stopped = true;
      void service().then((s) => s.cancel(), () => {});
    },
    waveform: async () => (await service()).downloadVcd(),
  };
}
