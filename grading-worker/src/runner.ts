/**
 * Runs inside the sandbox, once per job: reads the job from standard input, writes one line of JSON to standard output and ends.
 * It has no network, no files but its own read-only ones, no secrets and no say in the marks: it reports what was printed.
 *
 * Each step runs in a thread of its own, because a simulation can't be interrupted from inside: the thread is ended when its time is up.
 */
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { COMPILER, prepareDesign, runTest, type Design, type Job, type Prepared, type TestResult } from "./evaluate";
import { loadTools } from "./tools";

const COMPILE_MS = 20_000;
const OUTPUT_CHARS = 200_000;
/** All tests together, so that one answer stays small enough to send. */
const ALL_OUTPUT_CHARS = 1_500_000;
const ENGINE = process.env.ENGINE_DIR ?? join(dirname(fileURLToPath(import.meta.url)), "engine");

type Step = { kind: "design"; job: Job; nonce: string } | { kind: "test"; job: Job; nonce: string; design: Design; index: number };
type Message = { simulating: true } | { result: unknown };
type Outcome<T> = { result: T } | { stopped: "compiling" | "simulating" } | { broke: string };

function inThread<T>(step: Step, simulateMs: number): Promise<Outcome<T>> {
  return new Promise((done) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: step, resourceLimits: { maxOldGenerationSizeMb: 256, stackSizeMb: 8 }, stdout: true, stderr: true });
    let phase: "compiling" | "simulating" = "compiling";
    let over = false;
    const end = (o: Outcome<T>) => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      void w.terminate().then(() => done(o));
    };
    const stop = () => end({ stopped: phase });
    let timer = setTimeout(stop, COMPILE_MS);
    w.on("message", (m: Message) => {
      if ("result" in m) end({ result: m.result as T });
      else {
        phase = "simulating";
        clearTimeout(timer);
        timer = setTimeout(stop, simulateMs);
      }
    });
    w.on("error", (e) => end({ broke: String(e) }));
    w.on("exit", () => end({ broke: "The step ended without an answer." }));
  });
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const job = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Job;
  const nonce = randomBytes(12).toString("hex");
  const started = Date.now();
  const answer = (compile: object, tests: TestResult[] = []) =>
    new Promise<void>((ok) => process.stdout.write(`${JSON.stringify({ compiler: COMPILER, compile, tests, ms: Date.now() - started })}\n`, () => ok()));

  const first = await inThread<Prepared>({ kind: "design", job, nonce }, 0);
  // A step that broke is ours to explain, not the student's: no answer, so the job is tried again.
  if ("broke" in first) throw new Error(first.broke);
  if ("stopped" in first) return answer({ ok: false, stage: "rejected", output: `Compiling took longer than ${COMPILE_MS / 1000} seconds.` });
  const p = first.result;
  if (!p.ok) return answer({ ok: false, stage: p.stage, output: p.output });

  const tests: TestResult[] = [];
  let room = ALL_OUTPUT_CHARS;
  for (const [index, t] of job.tests.entries()) {
    const from = Date.now();
    const o = await inThread<Omit<TestResult, "ms">>({ kind: "test", job, nonce, design: p.design, index }, t.seconds * 1000);
    if ("broke" in o) throw new Error(o.broke);
    const r = "result" in o ? o.result : { n: t.n, status: "timeout" as const, output: "", detail: o.stopped === "simulating" ? `It was still running after ${t.seconds} seconds.` : "Putting the design and the testbench together took too long." };
    if (r.output.length > Math.min(OUTPUT_CHARS, room)) Object.assign(r, { status: "limit", output: r.output.slice(0, Math.min(OUTPUT_CHARS, room)).toWellFormed(), detail: "The tests printed more than they may." });
    room -= r.output.length;
    tests.push({ ...r, ms: Date.now() - from });
  }
  if (tests.length && tests.every((t) => t.status === "link_error")) return answer({ ok: false, stage: "link", output: tests[0].detail });
  return answer({ ok: true, output: p.output, student_output: p.output }, tests);
}

if (isMainThread) {
  main().then(
    () => process.exit(0),
    (e: unknown) => {
      process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
      process.exit(70);
    },
  );
} else {
  const step = workerData as Step;
  const tools = loadTools(ENGINE);
  const send = (m: Message) => parentPort!.postMessage(m);
  const result = step.kind === "design" ? prepareDesign(tools, step.job, step.nonce) : runTest(tools, step.job, step.design, step.job.tests[step.index], step.nonce, { simulating: () => send({ simulating: true }) });
  void result.then((r) => send({ result: r }));
}
