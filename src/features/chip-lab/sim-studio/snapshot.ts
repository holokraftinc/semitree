/**
 * The exact inputs of one run: every file the simulator was given and the complete configuration, as one gzipped JSON
 * file. The run's row holds the hashes; reading a snapshot back checks its files against them, so an old result can't
 * be repeated on, or shown as belonging to, any other code.
 */
import { isSafePath } from "../compiler/compile-core";
import type { SourceFile, WarningLevel } from "../compiler/compiler-types";
import { DEFAULT_CONFIG } from "../workspace/project-files";
import { filesSha256, type ProjectView } from "../workspace/project-build";
import type { SimulationJob } from "./build-simulation";
import { parseSimConfig, type SimConfig } from "./sim-config";

export const SNAPSHOT_FORMAT = "semitree.simulation-inputs";
/** Same as the bucket's size limit. A project's text is at most 1 MB before compression. */
export const MAX_SNAPSHOT_BYTES = 1024 * 1024;
const MAX_UNPACKED = 8 * 1024 * 1024;

export interface SimulationSnapshot {
  format: typeof SNAPSHOT_FORMAT;
  version: 1;
  runId: string;
  projectId: string;
  config: SimConfig;
  warnings: WarningLevel;
  design: SourceFile[];
  testbench: SourceFile[];
}

export const snapshotOf = (runId: string, projectId: string, b: SimulationJob): SimulationSnapshot => ({
  format: SNAPSHOT_FORMAT,
  version: 1,
  runId,
  projectId,
  config: b.resolved,
  warnings: b.request.warnings ?? "standard",
  design: b.designFiles,
  testbench: b.testbenchFiles,
});

const through = async (bytes: Uint8Array, t: CompressionStream | DecompressionStream, max = Infinity): Promise<Uint8Array> => {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(t as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new Error("too large");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export const packSnapshot = (s: SimulationSnapshot): Promise<Uint8Array> => through(new TextEncoder().encode(JSON.stringify(s)), new CompressionStream("gzip"));

const sourceList = (v: unknown): SourceFile[] | null =>
  Array.isArray(v) && v.every((f) => f && typeof f.name === "string" && typeof f.text === "string" && isSafePath(f.name)) ? v.map((f) => ({ name: f.name, text: f.text })) : null;

/** Reads a snapshot and checks it is this run's. Throws, in words for the student, if it isn't. */
export async function unpackSnapshot(gz: Uint8Array, expected: { runId: string; designSha256?: string | null; testbenchSha256?: string | null }): Promise<SimulationSnapshot> {
  let v: Record<string, unknown>;
  try {
    v = JSON.parse(new TextDecoder().decode(await through(gz, new DecompressionStream("gzip"), MAX_UNPACKED)));
  } catch {
    throw new Error("The stored files of that run can't be read.");
  }
  const config = parseSimConfig(v?.config);
  const design = sourceList(v?.design);
  const testbench = sourceList(v?.testbench);
  if (v?.format !== SNAPSHOT_FORMAT || v.version !== 1 || !config || !design || !testbench) throw new Error("The stored files of that run can't be read.");
  const same = async (files: SourceFile[], sha?: string | null) => !sha || (await filesSha256(files)) === sha;
  if (v.runId !== expected.runId || !(await same(design, expected.designSha256)) || !(await same(testbench, expected.testbenchSha256)))
    throw new Error("The stored files don't match that run's fingerprint, so they weren't used.");
  return { format: SNAPSHOT_FORMAT, version: 1, runId: expected.runId, projectId: String(v.projectId ?? ""), config, warnings: v.warnings === "minimal" || v.warnings === "detailed" ? v.warnings : "standard", design, testbench };
}

/** The project as it was for that run, ready for buildSimulation() with snapshot.config. */
export const snapshotView = (s: SimulationSnapshot): ProjectView => ({
  files: Object.fromEntries([...s.design, ...s.testbench].map((f) => [f.name, f.text])),
  config: { ...DEFAULT_CONFIG, warnings: s.warnings },
});
