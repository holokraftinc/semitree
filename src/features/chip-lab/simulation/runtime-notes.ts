/**
 * Plain-language notes about a simulation run, for beginners.
 *
 * Each note is Semitree's explanation and is shown next to the simulator's own line (`raw`), which is never changed.
 * Notes cover the simulator's runtime messages and the things a first testbench usually gets wrong (no waveform,
 * no $finish, no checks), plus every limit.
 */
import { SIM_LIMITS, type LimitKind } from "./simulation-limits";
import type { EndReason, RuntimeNote } from "./simulation-types";

const LOC = /^(?:ERROR|FATAL|WARNING|INFO): ([^:\s]+):(\d+):/;

function located(raw: string): { file?: string; line?: number } {
  const m = LOC.exec(raw);
  return m ? { file: m[1], line: Number(m[2]) } : {};
}

export function limitNote(limit: LimitKind, timeoutMs: number = SIM_LIMITS.runTimeoutMs): RuntimeNote {
  switch (limit) {
    case "sim-time":
      return {
        level: "warning",
        title: "Stopped at the simulated-time limit",
        text: `The simulation reached its simulated-time limit (${SIM_LIMITS.maxSimSteps.toLocaleString("en")} time steps${SIM_LIMITS.maxChosenSimSteps > SIM_LIMITS.maxSimSteps ? " unless the simulation's settings say otherwise" : " at most"}) without finishing. A free-running clock (always #5 clk = ~clk) keeps a simulation going forever.`,
        raw: undefined,
      };
    case "events":
      return {
        level: "warning",
        title: "Stopped: too many signal changes",
        text: `The waveform reached ${SIM_LIMITS.maxValueChanges.toLocaleString("en")} value changes. Simulate fewer cycles, or dump fewer signals with $dumpvars(1, dut).`,
      };
    case "vcd-size":
      return {
        level: "warning",
        title: "Stopped: waveform too large",
        text: `The waveform file reached ${(SIM_LIMITS.maxVcdBytes / 1024 / 1024).toFixed(0)} MB. Simulate fewer cycles, or dump fewer signals.`,
      };
    case "output":
      return {
        level: "warning",
        title: "Stopped: too much printed output",
        text: `The simulation printed more than ${SIM_LIMITS.maxStdoutChars.toLocaleString("en")} characters. A $display inside an always block, or $monitor on a fast clock, prints on every change.`,
      };
    case "memory":
      return {
        level: "error",
        title: "Stopped: out of memory",
        text: `The simulation needed more than ${SIM_LIMITS.maxMemoryBytes / 1024 / 1024} MB. Very large memories (reg [7:0] mem [0:100000000]) or runaway recursion can do this.`,
      };
    case "wall-clock":
      return {
        level: "error",
        title: "Stopped: took too long",
        text: `The simulation ran for ${Math.round(timeoutMs / 1000)} seconds without finishing. If simulated time wasn't moving, look for a loop with no delay: an always block with no #delay or @(...) (always y = ~y;), or a while/forever loop without a delay inside.${timeoutMs < SIM_LIMITS.maxRunTimeoutMs ? " If it only needs longer, choose a longer real-time limit in the simulation's settings." : ""}`,
      };
  }
}

export interface NotesInput {
  stdout: string;
  endReason: EndReason | null;
  hadVcd: boolean;
  hadChecks: boolean;
  limit: LimitKind | null;
}

/** Notes for the printed output and how the run ended. */
export function runtimeNotes({ stdout, endReason, hadVcd, hadChecks, limit }: NotesInput): RuntimeNote[] {
  const notes: RuntimeNote[] = [];
  const seen = new Set<string>();
  const add = (key: string, note: RuntimeNote) => {
    if (seen.has(key)) return;
    seen.add(key);
    notes.push(note);
  };
  for (const raw of stdout.split("\n")) {
    if (raw.startsWith("FATAL:")) {
      add("fatal", { level: "error", title: "$fatal stopped the simulation", text: "The testbench called $fatal, which ends the simulation at once and counts as a failed check.", raw, ...located(raw) });
    } else if (raw.startsWith("ERROR:")) {
      if (/assert/i.test(raw) || /^ERROR: [^:]+:\d+: ?$/.test(raw)) {
        add(`err:${raw}`, { level: "error", title: "An assertion failed", text: "An assert statement's condition was false (or 0, x or z) when it was checked. That counts as a failed check.", raw, ...located(raw) });
      } else if (/\$readmem/i.test(raw)) {
        add("readmem", { level: "error", title: "Memory file not found", text: "$readmemh/$readmemb can only read files that are part of the design. Upload support for data files isn't available yet; initialise the memory in an initial block instead.", raw, ...located(raw) });
      } else {
        add(`err:${raw}`, { level: "error", title: "$error reported a problem", text: "The testbench called $error. That counts as a failed check; the simulation carries on.", raw, ...located(raw) });
      }
    } else if (/^VCD warning:/.test(raw)) {
      add(`vcd:${raw}`, { level: "warning", title: "Waveform warning", text: "The waveform writer couldn't do everything $dumpfile/$dumpvars asked. Call $dumpfile once, before $dumpvars, at time 0.", raw });
    } else if (/^Warning: /.test(raw) || /^WARNING: /.test(raw)) {
      add(`warn:${raw}`, { level: "warning", title: "Simulator warning", text: "The simulator reported a warning. Read its message; the simulation carried on.", raw, ...located(raw) });
    } else if (/Unable to open .* for output/i.test(raw)) {
      add("dumpfile", { level: "error", title: "Couldn't create the waveform file", text: "Use a plain file name in $dumpfile, such as $dumpfile(\"wave.vcd\").", raw });
    }
  }
  if (limit) notes.push(limitNote(limit));
  if (!limit && endReason === "no-more-events") {
    notes.push({ level: "info", title: "Ended without $finish", text: "The simulation ran out of things to do, so it ended by itself. Add $finish; at the end of your initial block to end it on purpose." });
  }
  if (endReason === "stop") {
    notes.push({ level: "info", title: "$stop ended the run", text: "$stop pauses an interactive simulator; here it ends the run. Use $finish to end a testbench." });
  }
  if (!hadVcd && (endReason !== null || limit)) {
    notes.push({ level: "info", title: "No waveform", text: "Add $dumpfile(\"wave.vcd\"); and $dumpvars(0, your_tb); at the start of an initial block to see waveforms." });
  }
  if (!hadChecks && (endReason !== null || limit)) {
    notes.push({
      level: "info",
      title: "No checks",
      text: "To get PASS or FAIL, check outputs in the testbench: print a line starting with PASS or FAIL (if (y !== 1) $display(\"FAIL: y=%b\", y); else $display(\"PASS\");), use $error, or add a comment like // @expect 15ns y == 1.",
    });
  }
  return notes;
}
