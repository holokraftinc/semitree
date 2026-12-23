/**
 * How a simulation ended, from what the engine measured: the stage results, the job's state, and, separately, what the
 * testbench's checks said.
 *
 * The state comes from the engine's outcome, its exit status and how the run ended. The functional status comes only
 * from checks: the reporting convention (a printed line that starts with PASS or FAIL), $error, $fatal and failed
 * assertions as the simulator prints them, assertion counters, and @expect comments measured on the waveform. No other
 * text in the output is ever read as a result, and a run without checks is never a pass.
 */
import { stageStatuses } from "../engine/compile-project";
import { SIM_LIMITS } from "../simulation/simulation-limits";
import type { SimulationResult } from "../simulation/simulation-types";
import { classifyCompile } from "../workspace/project-build";
import { NO_CHECKS_TEXT, SIM_STATE_LABEL, type FunctionalStatus, type SimPhase, type SimStages, type SimState } from "./sim-types";

const ORDER: SimPhase[] = ["preparing", "loading", "compiling", "elaborating", "executing", "collecting", "saving"];

const NOTHING: SimStages = { preparation: "failed", compilation: "not-run", elaboration: "not-run", execution: "not-run" };

/** The stages of a run that was ended from outside: each stage the engine had left behind had succeeded. */
function stoppedAt(reached: SimPhase): SimStages {
  const at = ORDER.indexOf(reached);
  const of = (phase: SimPhase) => (at > ORDER.indexOf(phase) ? ("succeeded" as const) : at === ORDER.indexOf(phase) ? ("stopped" as const) : ("not-run" as const));
  return { preparation: at >= ORDER.indexOf("compiling") ? "succeeded" : "stopped", compilation: of("compiling"), elaboration: of("elaborating"), execution: of("executing") };
}

const LIMIT_TEXT: Record<string, string> = {
  events: `the waveform reached ${SIM_LIMITS.maxValueChanges.toLocaleString("en")} value changes`,
  "vcd-size": `the files it wrote reached ${SIM_LIMITS.maxVcdBytes / 1024 / 1024} MB`,
  output: `it printed more than ${SIM_LIMITS.maxStdoutChars.toLocaleString("en")} characters`,
  memory: `it needed more than ${SIM_LIMITS.maxMemoryBytes / 1024 / 1024} MB of memory`,
};

export interface Outcome {
  stages: SimStages;
  state: SimState;
  stateReason: string;
}

/** `reached` is the last phase the engine announced. */
export function jobOutcome(r: SimulationResult, reached: SimPhase): Outcome {
  const done = (stages: SimStages, state: SimState, stateReason: string): Outcome => ({ stages, state, stateReason });
  const ran: SimStages = { preparation: "succeeded", compilation: "succeeded", elaboration: "succeeded", execution: "stopped" };
  switch (r.outcome) {
    case "rejected":
      return done(NOTHING, "preparation-failed", r.message ?? "The simulation was refused before it started.");
    case "cancelled":
      return done(stoppedAt(reached), "cancelled", "You stopped it before it finished.");
    case "timeout":
      // Without a limit, it was the download of the simulator that took too long: nothing was run.
      if (!r.limit) return done(NOTHING, "preparation-failed", r.message ?? "The simulator couldn't be loaded.");
      return done(stoppedAt(reached), "timed-out", `${r.message ?? "Stopped at the time limit."} Look for a loop without a delay, or raise the time limit.`);
    case "compile-failed": {
      const cls = r.compile ? classifyCompile(r.compile) : "failed";
      const s = r.compile ? stageStatuses(r.compile, cls) : { compilation: "failed" as const, elaboration: "not-run" as const };
      const stages: SimStages = { preparation: "succeeded", ...s, execution: "not-run" };
      return s.compilation === "succeeded"
        ? done(stages, "elaboration-failed", "The files compiled, but the testbench and design couldn't be put together. Nothing was simulated.")
        : done(stages, "compile-failed", "The code didn't compile for simulation. Nothing was simulated.");
    }
    case "crashed": {
      if (reached === "preparing" || reached === "loading") return done(NOTHING, "preparation-failed", r.message ?? "The simulator couldn't be started.");
      if (reached === "compiling") return done(stoppedAt(reached), "compile-failed", r.message ?? "The compiler stopped unexpectedly.");
      if (reached === "elaborating") return done(stoppedAt(reached), "elaboration-failed", r.message ?? "The compiler stopped unexpectedly.");
      return done({ ...ran, execution: "failed" }, "simulation-failed", r.message ?? "The simulator stopped unexpectedly.");
    }
    case "limit":
      if (r.limit === "sim-time") return done(ran, "timed-out", "It reached the simulated-time limit and was still running. A testbench ends itself with $finish.");
      return done(ran, "simulation-failed", `It was stopped because ${LIMIT_TEXT[r.limit ?? ""] ?? "it reached a limit"}.`);
    case "completed":
      if (r.endReason === "fatal") return done({ ...ran, execution: "failed" }, "simulation-failed", "The testbench stopped it with $fatal.");
      if (r.exitCode !== 0) return done({ ...ran, execution: "failed" }, "simulation-failed", `The simulator ended with exit status ${r.exitCode ?? "unknown"}.`);
      return done(
        { ...ran, execution: "succeeded" },
        "completed",
        r.endReason === "stop" ? "It ended at $stop. There is no interactive debugger here, so $stop ends the run." : r.endReason === "no-more-events" ? "It ended by itself, with nothing left to simulate ($finish was never called)." : "It ran to $finish.",
      );
  }
}

const n = (count: number) => `${count} check${count === 1 ? "" : "s"}`;

export function functionalOutcome(r: SimulationResult, o: Outcome): { functional: FunctionalStatus; functionalReason: string; checks: { passed: number; failed: number; notEvaluated: number } } {
  const { passed, failed } = r.verdict;
  const notEvaluated = r.verdict.checks.length - passed - failed;
  const checks = { passed, failed, notEvaluated };
  const give = (functional: FunctionalStatus, functionalReason: string) => ({ functional, functionalReason, checks });
  if (o.stages.execution === "not-run") return give("not-run", "Nothing was simulated, so nothing was checked.");
  if (failed) return give("failed", `${failed} of ${n(r.verdict.checks.length)} failed.`);
  if (o.state !== "completed") return give("inconclusive", `The run didn't finish normally${passed ? `. ${n(passed)} had passed before that` : ""}, so nothing is decided.`);
  if (!r.verdict.checks.length) return give("no-checks", NO_CHECKS_TEXT);
  if (r.verdict.verdict !== "PASS" || !passed) return give("inconclusive", `${n(notEvaluated)} couldn't be evaluated${passed ? `. The other ${passed} passed` : ""}.`);
  return give("passed", `${n(passed)} ran and passed. They show only what the testbench checked.`);
}

/** The one line shown for a finished run. Never says more than is known. */
export function headline(state: SimState, functional: FunctionalStatus): string {
  if (state !== "completed") return `${SIM_STATE_LABEL[state]}${functional === "failed" ? " · checks failed" : ""}`;
  if (functional === "no-checks") return NO_CHECKS_TEXT;
  return `${SIM_STATE_LABEL.completed} · ${functional === "passed" ? "checks passed" : functional === "failed" ? "checks failed" : "checks not conclusive"}`;
}

export const outcomeTone = (state: SimState, functional: FunctionalStatus): "ok" | "bad" | "warn" | "info" =>
  state === "cancelled" ? "info" : state !== "completed" || functional === "failed" ? "bad" : functional === "passed" ? "ok" : "warn";
