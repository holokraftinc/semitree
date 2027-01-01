/**
 * One job, one container: started for it, given the job through standard input, read through standard output, and removed.
 * Nothing of the host is mounted, no variable or secret is passed, there is no network, and nothing can be written to disk.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { Job } from "./evaluate";

export interface SandboxOptions {
  docker: string;
  image: string;
  /** "runsc" for gVisor, when it is installed. Empty: Docker's own (runc). */
  runtime: string;
  /** Label on this supervisor's containers, to find leftovers. */
  owner: string;
}

export const LIMITS = { memory: "1g", cpus: "1", pids: 64, cpuSeconds: 1500, answerBytes: 24 * 1024 * 1024 };
export const LABEL = "semitree-grading";

export function dockerArgs(o: SandboxOptions, name: string): string[] {
  return [
    "run", "--rm", "--interactive", "--name", name, "--label", `${LABEL}=${o.owner}`, "--pull", "never",
    ...(o.runtime ? ["--runtime", o.runtime] : []),
    "--network", "none",
    "--read-only",
    "--user", "65532:65532", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
    "--memory", LIMITS.memory, "--memory-swap", LIMITS.memory, "--cpus", LIMITS.cpus,
    "--pids-limit", String(LIMITS.pids), "--ulimit", "nofile=256:256", "--ulimit", "core=0:0", "--ulimit", `cpu=${LIMITS.cpuSeconds}:${LIMITS.cpuSeconds}`, "--ulimit", "fsize=0:0",
    "--ipc", "none", "--log-driver", "none", "--init=false",
    o.image,
  ];
}

/** Time for everything in a job, if each step uses all of its own. After that the container is killed from outside. */
export const deadlineMs = (job: Job) => 45_000 + job.tests.reduce((s, t) => s + (t.seconds + 22) * 1000, 0);

export class SandboxFailure extends Error {}

/** Runs one job. Resolves with what the runner answered; rejects with SandboxFailure when there is no proper answer. */
export function runInSandbox(o: SandboxOptions, job: Job, stop?: AbortSignal, deadline = deadlineMs(job)): Promise<Record<string, unknown>> {
  const name = `grading-${randomUUID()}`;
  return new Promise((done, failed) => {
    const p = spawn(o.docker, dockerArgs(o, name), { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let size = 0;
    let err = "";
    let why = "";
    const kill = (reason: string) => {
      if (why) return;
      why = reason;
      // Killing the client alone would leave the container running.
      spawn(o.docker, ["kill", name], { stdio: "ignore" }).on("close", () => p.kill("SIGKILL"));
    };
    const timer = setTimeout(() => kill("The sandbox didn't finish in time."), deadline);
    const onStop = () => kill("The worker is being stopped.");
    stop?.addEventListener("abort", onStop);
    p.stdout.on("data", (d: Buffer) => {
      size += d.length;
      if (size > LIMITS.answerBytes) kill("The sandbox's answer was too long.");
      else out.push(d);
    });
    p.stderr.on("data", (d: Buffer) => (err = (err + d.toString("utf8")).slice(-2000)));
    // The container can be gone before it has read everything.
    p.stdin.on("error", () => {});
    const end = (e?: string, value?: Record<string, unknown>) => {
      clearTimeout(timer);
      stop?.removeEventListener("abort", onStop);
      if (value) done(value);
      else failed(new SandboxFailure(e));
    };
    p.on("error", (e) => end(`Docker couldn't be started: ${e.message}`));
    p.on("close", (code) => {
      if (why) return end(why);
      if (code !== 0) return end(code === 137 ? "The sandbox was ended by the system, most likely for using too much memory." : `The sandbox ended with code ${code}. ${err.trim()}`);
      try {
        end(undefined, JSON.parse(Buffer.concat(out).toString("utf8")) as Record<string, unknown>);
      } catch {
        end("The sandbox's answer couldn't be read.");
      }
    });
    p.stdin.end(JSON.stringify(job));
  });
}

/** Containers left behind when the supervisor itself was killed. */
export async function removeLeftovers(o: SandboxOptions): Promise<number> {
  const run = (args: string[]) =>
    new Promise<string>((ok, no) => {
      const p = spawn(o.docker, args, { stdio: ["ignore", "pipe", "ignore"] });
      let s = "";
      p.stdout.on("data", (d: Buffer) => (s += d.toString()));
      p.on("error", no);
      p.on("close", (c) => (c === 0 ? ok(s) : no(new Error(`docker ${args[0]} ended with code ${c}`))));
    });
  const ids = (await run(["ps", "-aq", "--filter", `label=${LABEL}=${o.owner}`])).split("\n").filter(Boolean);
  if (ids.length) await run(["rm", "-f", ...ids]);
  return ids.length;
}

/** A small job with a known answer: right output from a right design, and a program that never ends is stopped. */
export async function selfTest(o: SandboxOptions): Promise<void> {
  const r = await runInSandbox(o, {
    top_module: "inv",
    files: { "inv.v": "module inv(input a, output y); assign y = ~a; endmodule\n" },
    testbenches: { "t.v": 'module t; reg a = 0; wire y; inv u(a, y); initial begin #1 $display("y=%b", y); if ($test$plusargs("LOOP")) forever #0 a = a; $finish; end endmodule\n' },
    tests: [{ n: 1, testbench: "t.v", args: "", seconds: 10 }, { n: 2, testbench: "t.v", args: "+LOOP", seconds: 1 }],
  });
  const t = r.tests as { status?: string; output?: string }[] | undefined;
  if (t?.[0]?.status !== "ran" || t[0].output !== "y=1\n" || t[1]?.status !== "timeout") throw new SandboxFailure(`The sandbox gave a wrong answer to the test job: ${JSON.stringify(r).slice(0, 500)}`);
}
