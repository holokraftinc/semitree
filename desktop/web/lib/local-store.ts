/** Projects on this Mac, for the shared workspace. The rules (revisions, versions, limits) are in src-tauri/src/store.rs. */
import type { Answer, ProjectStore, StoredRunAssertion, TrashRow } from "@/features/chip-lab/platform/project-store";
import type { DesignListRow, DesignRow, SaveResult, VersionListRow, VersionRow } from "@/features/chip-lab/projects/DesignRepository";
import { sha256Hex } from "@/features/chip-lab/project-workspace/file-types";
import { identify, mergeProjects } from "@/features/chip-lab/sync/merge";
import { treeHash } from "@/features/chip-lab/sync/sync-client";
import { cutLog, MAX_INPUTS_BYTES, MAX_WAVE_GZ_BYTES, type RunCoverageRow, type RunListRow } from "@/features/chip-lab/workspace/run-history";
import { forgetOpenTabs, loadOpenTabs, saveOpenTabs } from "@/features/chip-lab/workspace/studio-preferences";
import { starterFiles } from "@/lib/chip-lab/designs";
import { call, messageOf } from "./bridge";
import { takeReport } from "./native-engine";

/** Rows on this Mac say more than the account's: when a project was last opened, and the folder it lives in. */
export type LocalRow = DesignListRow & { opened_at: string | null; folder: string | null; single_files: boolean; file_count: number; pinned_at: string | null; archived_at: string | null };
/** The most src-tauri/src/store.rs takes. */
const MAX_NETLIST_GZ_BYTES = 16 * 1024 * 1024;
type Tabs = { open: string[]; active: string | null };

// WebKit writes a page's storage to the disk some time later, so after quitting it can be older than the records. A new
// window starts from the records; from then on its own storage is the newest.
if (typeof window !== "undefined" && !sessionStorage.getItem("semitree.chip-lab.window")) {
  sessionStorage.setItem("semitree.chip-lab.window", "open");
  forgetOpenTabs();
}

async function answer<T>(p: Promise<T>): Promise<Answer<T>> {
  try {
    return { data: await p, error: null };
  } catch (e) {
    return { data: null, error: { message: messageOf(e) } };
  }
}
const saving = (p: Promise<SaveResult>): Promise<SaveResult> => p.catch((e) => ({ status: "error", message: messageOf(e) }));
/** A run's stored files are named "<project>/<run>". */
const runOf = (path: string) => path.split("/").pop() ?? "";

async function readRunFile(path: string, kind: "log" | "wave" | "inputs" | "netlist"): Promise<Uint8Array | null> {
  const bytes = await call<ArrayBuffer>("read_run_file", { id: runOf(path), kind }).catch(() => null);
  return bytes?.byteLength ? new Uint8Array(bytes) : null;
}

/** { new name: old name } of files renamed in the editor since the last save, per project. */
const renamed = new Map<string, Record<string, string>>();
const treeOf = async (files: Record<string, string>) => treeHash(await Promise.all(Object.entries(files).map(async ([path, text]) => ({ path, sha256: await sha256Hex(text) }))));

export const localStore: Omit<ProjectStore, "listDesigns"> & { listDesigns(): Promise<Answer<LocalRow[]>> } = {
  listDesigns: () => answer(call<LocalRow[]>("list_projects", { trash: false })),
  listTrash: () => answer(call<TrashRow[]>("list_projects", { trash: true })),
  getDesign: async (id) => {
    const got = await answer(call<DesignRow & { tabs?: Tabs | null }>("get_project", { id }));
    // The records say which files were open. The workspace asks this page's own storage, so it is told first.
    if (got.data?.tabs && loadOpenTabs(id) === null) saveOpenTabs({ id, ...got.data.tabs });
    return got;
  },
  latestRevision: (id) => call<number | null>("project_revision", { id }).catch(() => null),
  createDesign: async (d) => {
    const starter = d.files ? null : starterFiles(d.name, d.language);
    const project = {
      name: d.name,
      language: d.language,
      description: d.description ?? "",
      files: d.files ?? starter!.files,
      top: d.top ?? starter?.top ?? null,
      templateId: d.templateId ?? null,
      simulationSummary: d.simulationSummary ?? null,
    };
    return answer(call<string>("create_project", { project }).then((id) => ({ id })));
  },
  saveDesign: async (id, expected, mode, { simulationSummary, ...patch }) => {
    const notes = patch.files ? renamed.get(id) : undefined;
    if (notes) renamed.delete(id);
    const out = await saving(call("save_project", { id, expected, mode, patch: { ...patch, ...(notes ? { renamed: notes } : {}), ...(simulationSummary ? { simulationSummary } : {}), clearSimulation: simulationSummary === null } }));
    // Those made while it was being saved come on top.
    if (notes && out.status !== "saved") {
      const later = renamed.get(id) ?? {};
      renamed.set(id, notes);
      for (const [to, from] of Object.entries(later)) localStore.noteRename!(id, from, to);
    }
    return out;
  },
  noteRename: (id, from, to) => {
    const notes = { ...renamed.get(id) };
    const first = notes[from] ?? from;
    delete notes[from];
    if (first !== to) notes[to] = first;
    renamed.set(id, notes);
  },
  /** The project changed under an open editor: by another app, by Git, or by what came from the account. */
  compare: async (id, baseRevision) => {
    const [{ data: latest }, before] = await Promise.all([localStore.getDesign(id), call<Record<string, string> | null>("project_files_at", { id, revision: baseRevision }).catch(() => null)]);
    if (!latest || !before) return null;
    const base = Object.entries(before).map(([path, content]) => ({ id: path, path, content }));
    const theirs = identify(base, latest.files as Record<string, string>);
    return {
      latest,
      merge(files, prefer) {
        const mine = identify(base, files, renamed.get(id));
        const { files: merged, conflicts } = mergeProjects(base, mine, theirs, prefer);
        const names = new Map(merged.map((f) => [f.id, f.path]));
        if (!conflicts.length || prefer) {
          // The editor goes on from the newest copy: renames are told against its names from now on.
          const there = new Map(theirs.map((f) => [f.id, f.path]));
          renamed.set(id, Object.fromEntries(merged.flatMap((f): [string, string][] => (there.has(f.id) && there.get(f.id) !== f.path ? [[f.path, there.get(f.id)!]] : []))));
        }
        const moved = mine.flatMap((f): [string, string][] => (names.has(f.id) && names.get(f.id) !== f.path ? [[f.path, names.get(f.id)!]] : []));
        return { files: Object.fromEntries(merged.map((f) => [f.path, f.content])), conflicts, moved: Object.fromEntries(moved) };
      },
    };
  },
  renameDesign: (id, name, description) =>
    call<Awaited<ReturnType<ProjectStore["renameDesign"]>>>("rename_project", { id, name, description: description ?? null }).catch((e) => ({ status: "error", message: messageOf(e) })),
  duplicateDesign: (id) => answer(call<string>("duplicate_project", { id })),
  trashDesign: async (id, trash) => (await answer(call("trash_project", { id, trash }))).error?.message ?? null,
  purgeDesign: async (id, confirm) => {
    const { error } = await answer(call("purge_project", { id, confirm }));
    return error ? { error: error.message } : { reportsKept: 0 };
  },

  listVersions: (id) => answer(call<VersionListRow[]>("list_versions", { id })),
  getVersion: (id) => answer(call<VersionRow>("get_version", { id })),
  restoreVersion: (id, expected) => saving(call("restore_version", { id, expected })),

  async recordRun(designId, run, log, runId, files = {}) {
    const id = runId ?? crypto.randomUUID();
    const put = async (kind: string, bytes: Uint8Array | null | undefined, max: number) =>
      !!bytes && bytes.length <= max && !(await answer(call("put_run_file", bytes, { headers: { project: designId, run: id, kind } }))).error;
    const text = new TextEncoder().encode(cutLog(log));
    const [execution, logSaved, waveSaved, inputsSaved, netlistSaved] = await Promise.all([
      takeReport(({ compile: "compiler", simulate: "simulator", synthesize: "synthesis" } as const)[run.kind]),
      put("log", text, Infinity),
      put("wave", files.wave, MAX_WAVE_GZ_BYTES),
      put("inputs", files.inputs, MAX_INPUTS_BYTES),
      put("netlist", files.netlist, MAX_NETLIST_GZ_BYTES),
    ]);
    if (files.netlist && !netlistSaved) return { ok: false, message: "its netlist is too big to keep, or the disk is full" };
    const { columns, ...row } = run;
    const coverage = (run.coverage ?? []).map((c) => ({ category: c.category, metric: c.metric, covered: c.covered, total: c.total, source: c.source, items: c.items }));
    const record = { ...columns, ...row, execution, coverage, tree_sha256: files.project ? await treeOf(files.project) : null, log_bytes: logSaved ? text.length : null, inputs_bytes: inputsSaved ? files.inputs!.length : null };
    const { error } = await answer(call("record_run", { project: designId, run: id, record }));
    if (error) return { ok: false, message: error.message };
    return { ok: true, id, logSaved, waveSaved: files.wave ? waveSaved : null, inputsSaved: files.inputs ? inputsSaved : null, storageFull: false };
  },
  listRuns: (project) => answer(call<RunListRow[]>("list_runs", { project, limit: 50 })),
  getRun: (_project, id) => answer(call<RunListRow>("get_run", { id })),
  latestRunId: (project) => answer(call<RunListRow[]>("list_runs", { project, limit: 1 }).then((r) => r[0]?.id ?? (null as unknown as string))),
  listRunAssertions: (id) => answer(call<StoredRunAssertion[]>("run_assertions", { id })),
  listRunCoverage: (run) => answer(call<RunCoverageRow[]>("run_coverage", { run })),
  listDesignCoverage: (project) => answer(call<RunCoverageRow[]>("run_coverage", { project })),
  readRunLog: async (path) => {
    const bytes = await readRunFile(path, "log");
    return bytes && new TextDecoder().decode(bytes);
  },
  readRunWave: (path) => readRunFile(path, "wave"),
  readRunInputs: (path) => readRunFile(path, "inputs"),
  synthesis: {
    list: (project) => answer(call<RunListRow[]>("list_runs", { project, limit: 50, kind: "synthesize" })),
    readNetlist: (id) => readRunFile(id, "netlist"),
  },
  deleteRun: async (run) => ({ error: (await answer(call("delete_run", { id: run.id }))).error }),
};
