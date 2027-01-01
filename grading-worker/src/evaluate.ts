/**
 * The two steps of an evaluation, each run in a thread of its own (runner.ts) so that it can be stopped:
 *   prepareDesign: preprocess, check and compile the student's design alone. What the compiler says here is only about their own files.
 *   runTest: put it together with one private testbench and simulate.
 */
import { compileWith, ppFlags, type EmscriptenModule } from "../../src/features/chip-lab/compiler/compile-core";
import { COMPILE_LIMITS, COMPILER_VERSION, type CompileRequest, type VerilogGeneration } from "../../src/features/chip-lab/compiler/compiler-types";
import { simulateWith, type SimLimits, type SimToolchain } from "../../src/features/chip-lab/simulation/simulate-core";
import { indexFile } from "../../src/features/chip-lab/workspace/hdl-index";
import { buildProjectRequest, isDeclaredModule } from "../../src/features/chip-lab/workspace/project-build";
import { PROJECT_FILE, isHdl, isHeader, isSystemVerilog, parseConfig, roleOf } from "../../src/features/chip-lab/workspace/project-files";
import { validateRequest } from "../../src/features/chip-lab/compiler/compile-core";
import { Refused, privateNames, scanDesign, silence } from "./scan";

export const COMPILER = `Icarus Verilog ${COMPILER_VERSION}`;

export type Files = Record<string, string>;
export interface TestSpec {
  n: number;
  testbench: string;
  args: string;
  seconds: number;
}
export interface Job {
  top_module: string;
  files: Files;
  testbenches: Files;
  tests: TestSpec[];
}
export interface Design {
  text: string;
  generation: VerilogGeneration;
  reads: string[];
}
export type Prepared = { ok: true; output: string; design: Design } | { ok: false; stage: "rejected" | "compile"; output: string };
export type TestStatus = "ran" | "timeout" | "runtime_error" | "limit" | "link_error";
export interface TestResult {
  n: number;
  status: TestStatus;
  output: string;
  detail: string;
  ms: number;
}

type Tools = SimToolchain & { memoryHit(): boolean };
const TOO_BIG = "Compiling this design needs more memory than graded code may use.";

/** Folder names a student can't know: they end in a random word, and are taken out of everything that is reported. */
const clean = (text: string, ...dirs: string[]) => dirs.reduce((t, d) => t.replaceAll(`${d}/`, ""), text.replaceAll("/work/", "")).replace(/^(?:\.semitree|\/\.semitree)\/preprocessed\.v:/gm, "");

async function preprocess(tools: Tools, req: CompileRequest, dir: string): Promise<{ text: string | null; said: string }> {
  let said = "";
  const keep = (t: string) => {
    if (said.length < COMPILE_LIMITS.maxOutputChars) said += `${t}\n`;
  };
  const pp: EmscriptenModule = await tools.ivlpp({ print: keep, printErr: keep });
  pp.FS.mkdirTree("/.semitree");
  for (const f of [...req.files, ...(req.headers ?? [])]) {
    const path = `/work/${dir}/${f.name}`;
    pp.FS.mkdirTree(path.slice(0, path.lastIndexOf("/")));
    pp.FS.writeFile(path, f.text);
  }
  pp.FS.chdir("/work");
  pp.FS.writeFile("/.semitree/flags", ppFlags({ ...req, includeDirs: ["", ...(req.includeDirs ?? [])].map((d) => (d ? `${dir}/${d}` : dir)) }));
  let code = 0;
  try {
    code = pp.callMain(["-F", "/.semitree/flags", "-L", "-o", "/.semitree/out.v", ...req.files.map((f) => `${dir}/${f.name}`)]) ?? 0;
  } catch (e) {
    const status = (e as { status?: unknown })?.status;
    if (typeof status !== "number") throw e;
    code = status;
  }
  const text = code === 0 && pp.FS.analyzePath("/.semitree/out.v").exists ? new TextDecoder().decode(pp.FS.readFile("/.semitree/out.v")) : null;
  return { text, said };
}

export async function prepareDesign(tools: Tools, job: Job, nonce: string): Promise<Prepared> {
  const dir = `design_${nonce}`;
  const refuse = (output: string): Prepared => ({ ok: false, stage: "rejected", output });
  // Compiled as the editor compiles it: the project's settings, include folders and macros, without the student's own testbenches
  // (unless the module that is asked for is in one of them) and without parameters set from outside.
  const config = { ...parseConfig(job.files[PROJECT_FILE]), top: job.top_module, parameters: {}, testbench: "" };
  const sources = Object.fromEntries(Object.entries(job.files).filter(([p]) => roleOf(p) !== "testbench"));
  const view = { files: sources, config };
  const built = buildProjectRequest(isDeclaredModule(view, job.top_module) ? view : { files: job.files, config }, "compile");
  if (built.problem) return refuse(built.problem);
  const refused = validateRequest(built.request);
  if (refused) return refuse(refused);
  const pp = await preprocess(tools, built.request, dir);
  if (pp.text === null) return tools.memoryHit() ? refuse(TOO_BIG) : { ok: false, stage: "compile", output: clean(pp.said, dir) };
  const generation = built.request.generation;
  let scanned;
  try {
    scanned = scanDesign(pp.text, dir, job.top_module, job.files, privateNames(job.testbenches));
  } catch (e) {
    if (e instanceof Refused) return refuse(e.message);
    throw e;
  }
  // Out of memory, the compiler breaks off in the middle. Any other break-off is the platform's trouble, and is passed on as that.
  const r = await compileWith(tools, { files: [{ name: "design.v", text: scanned.text }], top: job.top_module, generation, warnings: "standard" }).catch((e) => {
    if (!tools.memoryHit()) throw e;
    return null;
  });
  if (!r) return refuse(TOO_BIG);
  const output = clean(`${pp.said}${r.stderr}${r.stdout}`, dir);
  if (tools.memoryHit()) return refuse(TOO_BIG);
  if (r.outcome !== "success") return r.outcome === "rejected" ? refuse(r.message ?? "The design can't be compiled.") : { ok: false, stage: "compile", output: output || r.message || "The design didn't compile." };
  return { ok: true, output, design: { text: scanned.text, generation, reads: scanned.reads } };
}

const nameOf = (n: string) => n.replace(/^\\/, "");

/** The testbench and the private files it uses, and its top module when there is exactly one. */
export function testbenchFiles(files: Files, testbench: string): { files: string[]; top?: string } {
  const ix = new Map(Object.keys(files).filter((p) => isHdl(p) && !isHeader(p)).map((p) => [p, indexFile(`private/${p}`, files[p])] as const));
  const used = new Set([testbench]);
  for (const p of used) {
    const names = new Set(files[p]?.match(/[A-Za-z_][\w$]*/g) ?? []);
    for (const [q, f] of ix) if (!used.has(q) && f.units.some((u) => names.has(nameOf(u.name))) && !f.units.every((u) => ix.get(p)?.units.some((v) => v.name === u.name))) used.add(q);
  }
  const mine = ix.get(testbench)?.units.filter((u) => u.kind === "module" || u.kind === "program") ?? [];
  const inside = new Set([...used].flatMap((p) => ix.get(p)?.units.flatMap((u) => u.instances.map((i) => nameOf(i.of))) ?? []));
  const roots = mine.filter((u) => !inside.has(nameOf(u.name)));
  return { files: [...[...used].filter((p) => p !== testbench).sort(), testbench], top: roots.length === 1 ? nameOf(roots[0].name) : undefined };
}

const OWN_LINES = /^(?:VCD (?:info|warning|error): .*|.*: \$(?:finish|stop)(?:\(\d+\))? called at \d+ \(\d+(?:s|ms|us|ns|ps|fs)\))$/gim;
const LIMIT_WORDS: Record<string, string> = { memory: "It used more memory than a test may.", output: "It printed more than a test may.", events: "It changed signals more often than a test may.", "vcd-size": "It wrote a larger file than a test may." };

export async function runTest(tools: Tools, job: Job, design: Design, test: TestSpec, nonce: string, hooks: { simulating?(): void; limits?: Partial<SimLimits> } = {}): Promise<Omit<TestResult, "ms">> {
  const dir = `design_${nonce}`;
  const priv = `tests_${nonce}`;
  const tb = testbenchFiles(job.testbenches, test.testbench);
  const generation: VerilogGeneration = design.generation === "2012" || tb.files.some(isSystemVerilog) ? "2012" : "2005";
  // A Verilog design stays Verilog next to a SystemVerilog testbench: there "bit" or "do" may be a signal's name.
  const own = generation === design.generation ? design.text : `\`begin_keywords "1364-2005"\n${design.text}\n\`end_keywords\n`;
  // What simulateWith writes for the simulator: the design's own printing and ending is taken out of the program, and the data files are added.
  const wrapped: SimToolchain = {
    ...tools,
    async vvp(opts, adjust) {
      const mod = await tools.vvp(opts, adjust);
      const write = mod.FS.writeFile.bind(mod.FS);
      mod.FS.writeFile = (path, data) => {
        if (typeof data === "string" && path.endsWith("/program.vvp")) {
          for (const p of design.reads) put(`/work/${dir}/${p}`, job.files[p]);
          for (const [p, t] of Object.entries(job.testbenches)) if (!isHdl(p)) put(`/work/${p}`, t);
          return write(path, silence(data, dir));
        }
        return write(path, data);
      };
      const put = (path: string, text: string) => {
        mod.FS.mkdirTree(path.slice(0, path.lastIndexOf("/")));
        write(path, text);
      };
      return mod;
    },
  };
  const simulated = await simulateWith(
    wrapped,
    {
      files: [{ name: "design.v", text: own }, { name: "reset.v", text: "`resetall\n" }, ...tb.files.map((p) => ({ name: `${priv}/${p}`, text: job.testbenches[p] }))],
      headers: Object.entries(job.testbenches).filter(([p]) => isHeader(p)).map(([p, text]) => ({ name: `${priv}/${p}`, text })),
      includeDirs: [priv],
      top: tb.top,
      generation,
      warnings: "minimal",
      plusargs: test.args ? [test.args] : [],
      waveform: false,
    },
    { onProgress: (p) => p === "simulating" && hooks.simulating?.(), limits: hooks.limits },
  ).catch((e) => {
    if (!tools.memoryHit()) throw e;
    return null;
  });
  if (!simulated) return { n: test.n, status: "limit", output: "", detail: LIMIT_WORDS.memory };
  const r = simulated.result;
  // (A NUL can't be stored, and isn't something to compare.)
  const say = (t: string) => clean(t.replaceAll("\u0000", ""), dir, priv);
  // Remarks of the simulator about a line of the student's ("Not enough words in the file") aren't the testbench's output.
  const output = say(r.stdout.replace(new RegExp(`^(?:WARNING|ERROR|INFO|FATAL): ${dir}/.*\\n`, "gm"), "")).replace(OWN_LINES, "\u0000").replace(/\u0000\n?/g, "");
  const done = (status: TestStatus, detail = ""): Omit<TestResult, "ms"> => ({ n: test.n, status, output, detail });
  if (r.outcome === "compile-failed" || r.outcome === "rejected")
    return tools.memoryHit() ? done("limit", LIMIT_WORDS.memory) : { ...done("link_error", say(`${r.compile?.stderr ?? ""}${r.compile?.stdout ?? ""}` || r.message || "")), output: "" };
  if (r.outcome === "crashed") return done("runtime_error", "The simulation broke off.");
  if (r.outcome === "limit") return r.limit === "sim-time" ? done("timeout", "The simulated time ran out before the testbench ended.") : done("limit", LIMIT_WORDS[r.limit ?? ""] ?? "It went over a limit.");
  if (/^.*: Program not runnable/m.test(r.stdout) || (r.exitCode ?? 0) > 1) return done("runtime_error", "The simulator couldn't start the program.");
  if (r.stdoutCut) return done("limit", LIMIT_WORDS.output);
  return done("ran");
}
