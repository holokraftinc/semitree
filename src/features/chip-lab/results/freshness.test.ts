import { beforeAll, describe, expect, it } from "vitest";
import type { CompileRequest } from "../compiler/compiler-types";
import { compileSettings } from "../engine/run-record";
import { buildSimulation } from "../sim-studio/build-simulation";
import { nodeSimulator } from "../sim-studio/fixtures/node-engine";
import { COUNTER, COUNTER_TB } from "../sim-studio/fixtures/projects";
import { runSimulation } from "../sim-studio/run-simulation";
import { addSimulation, defaultSimulation, withSimulation, type SimConfig } from "../sim-studio/sim-config";
import { configForRow, recordForRow } from "../sim-studio/sim-record";
import { buildProjectRequest, filesSha256, hdlFiles, sourceFiles, type ProjectView } from "../workspace/project-build";
import { DEFAULT_CONFIG, type ProjectConfig } from "../workspace/project-files";
import type { RunListRow } from "../workspace/run-history";
import { compareRequests, compareRuns, shortFreshness, type Freshness } from "./freshness";

const engine = nodeSimulator();
const FILES = { "rtl/counter.v": COUNTER, "rtl/defs.vh": "`define STEP 1\n", "tb/counter_tb.v": COUNTER_TB };
const view = (files: Record<string, string> = FILES, config: Partial<ProjectConfig> = {}): ProjectView => ({ files, config: { ...DEFAULT_CONFIG, includeDirs: ["rtl"], ...config } });
const at = (project: ProjectView, revision = 3) => ({ project, revision, engine });

// Rows as HdlWorkspace records them, after a trip through the database (which reorders keys).
const jsonb = <T,>(v: T): T => JSON.parse(JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).reverse()) : x)));
const base = { design_revision: 3, created_at: "2026-12-23T00:00:00Z", exit_code: 0 };
async function compileRow(p: ProjectView, over: Partial<RunListRow> = {}): Promise<RunListRow> {
  const r = buildProjectRequest(p, "compile").request as CompileRequest;
  return jsonb({
    ...base,
    id: "c1",
    kind: "compile",
    status: "success",
    top_module: r.top ?? null,
    files_sha256: await filesSha256([...r.files, ...(r.headers ?? [])]),
    summary: { language: r.generation },
    config: { includeDirs: r.includeDirs ?? [], defines: r.defines ?? {}, parameters: r.parameters ?? {}, ...compileSettings(r, p.config.exclude) },
    ...over,
  }) as unknown as RunListRow;
}
async function simRow(p: ProjectView, sim: SimConfig = defaultSimulation(p.config), over: Partial<RunListRow> = {}): Promise<RunListRow> {
  const build = buildSimulation(p, sim, engine);
  const { record } = await runSimulation(engine, { runId: "s1", projectId: "p", projectName: "P", userId: "u", revision: 3, build });
  return jsonb({ ...base, id: "s1", kind: "simulate", status: "completed", summary: { simulation: recordForRow(record) }, config: { simulation: configForRow(build.resolved) }, ...over }) as unknown as RunListRow;
}
const check = async (run: RunListRow, p: ProjectView, revision?: number): Promise<Freshness> => (await compareRuns([run], at(p, revision))).get(run.id)!;
const texts = (f: Freshness) => f.changes.map((c) => c.text);

describe("a stored compilation", () => {
  let run: RunListRow;
  beforeAll(async () => void (run = await compileRow(view())));

  it("is current for the same files and settings", async () => {
    expect(await check(run, view())).toEqual({ state: "current", changes: [] });
  });
  it("stays current when only the revision number or a file that isn't compiled changed", async () => {
    expect((await check(run, view({ ...FILES, "README.md": "notes" }), 9)).state).toBe("current");
  });
  it("names another testbench as a setting: the chosen one is compiled with the design", async () => {
    const files = { ...FILES, "tb/two_tb.v": "module two_tb; endmodule" };
    const r = await compileRow(view(files, { testbench: "tb/counter_tb.v" }), { config: { includeDirs: ["rtl"], defines: {}, parameters: {}, warnings: "standard", exclude: [], testbench: "tb/counter_tb.v" } });
    expect(texts(await check(r, view(files, { testbench: "tb/two_tb.v" })))).toEqual(["Configuration changed since last run: testbench compiled with the design."]);
  });
  it("names an edited source, and an older revision", async () => {
    const edited = view({ ...FILES, "rtl/counter.v": `${COUNTER}\n// edit` });
    expect(texts(await check(run, edited))).toEqual(["Source changed since last compilation."]);
    expect(texts(await check(run, edited, 5))).toEqual(["Source changed since last compilation.", "Previous result belongs to an older revision (3; the project is at 5)."]);
  });
  it("names an edited include file and an added file as source changes", async () => {
    expect(texts(await check(run, view({ ...FILES, "rtl/defs.vh": "`define STEP 2\n" })))).toEqual(["Source changed since last compilation."]);
    expect(texts(await check(run, view({ ...FILES, "rtl/more.v": "module more; endmodule" })))).toEqual(["Source changed since last compilation."]);
  });
  it.each([
    ["top module", { top: "other" }],
    ["include directories", { includeDirs: [] }],
    ["defines", { defines: { FAST: "" } }],
    ["parameters", { parameters: { WIDTH: "8" } }],
    ["language", { generation: "2012" }],
    ["compiler profile", { warnings: "detailed" }],
  ] as [string, Partial<ProjectConfig>][])("names a changed setting: %s", async (name, config) => {
    const files = { ...FILES, "rtl/other.v": "module other; endmodule" };
    const r = await compileRow(view(files, { top: "counter" }));
    expect(texts(await check(r, view(files, { top: "counter", ...config })))).toEqual([`Configuration changed since last run: ${name}.`]);
  });
  it("calls a file left out of the project a setting, not an edit", async () => {
    const files = { ...FILES, "rtl/other.v": "module other; endmodule" };
    const r = await compileRow(view(files, { top: "counter" }));
    expect(texts(await check(r, view(files, { top: "counter", exclude: ["rtl/other.v"] })))).toEqual(["Configuration changed since last run: source files used."]);
  });
  it("is current again once the edit is undone", async () => {
    expect((await check(run, view({ ...FILES }), 12)).state).toBe("current");
  });
  it("is never called current without a fingerprint", async () => {
    expect((await check({ ...run, files_sha256: null } as RunListRow, view())).state).toBe("unknown");
  });
  it("says so when it is newer than the copy that is open", async () => {
    const f = await check(run, view({ ...FILES, "rtl/counter.v": "module counter; endmodule" }), 2);
    expect(texts(f)[1]).toMatch(/newer revision \(3\) than the copy open here \(2\)/);
  });
});

describe("a stored simulation", () => {
  let run: RunListRow;
  beforeAll(async () => void (run = await simRow(view())));

  it("is current for the same files and settings", async () => {
    expect(await check(run, view())).toEqual({ state: "current", changes: [] });
  });
  it("tells the design from the testbench", async () => {
    expect(texts(await check(run, view({ ...FILES, "tb/counter_tb.v": `${COUNTER_TB}\n// edit` })))).toEqual(["Testbench changed since last simulation."]);
    expect(texts(await check(run, view({ ...FILES, "rtl/counter.v": `${COUNTER}\n// edit` })))).toEqual(["Source changed since last simulation."]);
  });
  it("names changed settings", async () => {
    const p = view();
    const next = withSimulation(p.config, { ...defaultSimulation(p.config), seed: 7, plusargs: ["LONG"], runTimeoutSec: 30 }, sourceFiles(p));
    expect(texts(await check(run, view(FILES, next)))[0]).toMatch(/^Configuration changed since last run: .*run-time arguments.*seed.*runtime limit\.$/);
  });
  it("is compared with its own configuration, whichever is selected, and says when that is gone", async () => {
    const p = view();
    const config = addSimulation(p.config, { ...defaultSimulation(p.config), seed: 5 }, "Long run", "00000000-0000-4000-8000-000000000001");
    const own = config.simulations.find((s) => s.name === "Long run")!;
    const r = await simRow({ ...p, config }, own);
    expect((await check(r, { ...p, config: { ...config, simulation: "default" } })).state).toBe("current");
    expect(texts(await check(r, p))).toEqual([`Configuration changed since last run: "Long run" is no longer in the project.`]);
  });
  it("from before Simulation Studio: older when the files differ, unknown when they don't, never current", async () => {
    const p = view();
    const projectSha = await filesSha256(hdlFiles(p.files).map((name) => ({ name, text: p.files[name] })));
    const old = { ...run, summary: { projectSha }, config: {} } as unknown as RunListRow;
    expect((await check(old, p)).state).toBe("unknown");
    expect(texts(await check(old, view({ ...FILES, "tb/counter_tb.v": "module x; endmodule" })))).toEqual(["Source or testbench changed since last simulation."]);
    expect((await check({ ...old, summary: {} } as RunListRow, p)).state).toBe("unknown");
  });
  it("isn't called current when its settings were too long to keep", async () => {
    const cut = { ...run, config: { simulation: { ...(run.config as { simulation: object }).simulation, sources: null, listsCut: true } } } as unknown as RunListRow;
    expect((await check(cut, view())).state).toBe("unknown");
  });
});

describe("a result on the page", () => {
  const request = (p: ProjectView, kind: "compile" | "simulate" = "compile") => (kind === "compile" ? buildProjectRequest(p, kind).request : buildSimulation(p, defaultSimulation(p.config), engine).request) as CompileRequest;
  it("is compared job by job", () => {
    expect(compareRequests("compile", request(view()), request(view())).state).toBe("current");
    expect(texts(compareRequests("compile", request(view()), request(view({ ...FILES, "rtl/counter.v": "module counter; endmodule" }))))).toEqual(["Source changed since last compilation."]);
    expect(texts(compareRequests("compile", request(view()), request(view(FILES, { defines: { A: "1" } }))))).toEqual(["Configuration changed since last run: defines."]);
    expect(texts(compareRequests("simulate", request(view(), "simulate"), request(view({ ...FILES, "tb/counter_tb.v": `${COUNTER_TB}\n//` }), "simulate")))).toEqual(["Testbench changed since last simulation."]);
  });
});

it("has a short form for lists", async () => {
  const run = await compileRow(view());
  expect(shortFreshness(await check(run, view()))).toBeNull();
  expect(shortFreshness(await check(run, view({ ...FILES, "rtl/counter.v": "module counter; endmodule" }, { defines: { A: "" } }), 8))).toBe("not current: source changed, settings changed");
});
