/**
 * Projects in the signed-in account (Supabase). The database decides who may do what; see DesignRepository.ts.
 *
 * Everything that writes to a project goes through the synchronization service that the Mac app uses too (sync/), so both
 * check the revision they started from and both see the same history. While the database doesn't have it yet, or not any
 * more, the older functions are used: they check the project's revision as well, but know nothing of single files. The same
 * goes for a student's working copy for a course or an examination, which the service leaves alone.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { starterFiles } from "@/lib/chip-lab/designs";
import * as designs from "../projects/DesignRepository";
import { purgeProject, trashProject } from "../project-workspace/project-data";
import type { CommitSettings } from "../sync/contract";
import { identify, mergeProjects, type FileState } from "../sync/merge";
import { isFailure, SyncClient, type SaveAnswer } from "../sync/sync-client";
import * as runs from "../workspace/run-history";
import type { Answer, DesignPatch, ProjectStore, TrashRow } from "./project-store";

type SaveResult = designs.SaveResult;
type Client = SupabaseClient<Database>;

/** One for each account and page, so that every part of a page knows of the others' saves. */
const clients = new WeakMap<Client, Map<string, SyncClient>>();
function clientFor(db: Client, userId: string): SyncClient {
  const of = clients.get(db) ?? new Map<string, SyncClient>();
  clients.set(db, of);
  const client = of.get(userId) ?? new SyncClient(db);
  of.set(userId, client);
  return client;
}

/** Names and descriptions aren't code: another change in between doesn't stop them, they are tried on the newest revision. */
const TRIES = 4;

function asSaveResult(a: SaveAnswer): SaveResult {
  if (a.status === "committed") return { status: "saved", revision: a.revision, updated_at: a.updated_at, version_number: a.version_number, version_created: a.version_created };
  if (a.status === "conflict") return { status: "conflict", revision: a.revision, updated_at: a.updated_at, version_number: a.version_number };
  return a.code === "not_found" ? { status: "not_found" } : { status: "error", message: a.message };
}

function settingsOf(patch: DesignPatch): CommitSettings {
  return {
    ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
    ...(patch.description !== undefined ? { description: patch.description } : {}),
    ...(patch.top ? { top_module: patch.top } : {}),
    ...(patch.simulationSummary !== undefined ? { simulation_summary: patch.simulationSummary } : {}),
    ...(patch.label ? { label: patch.label.slice(0, 120) } : {}),
    ...(patch.keepReplaced ? { keep_replaced: true as const } : {}),
  };
}

export function cloudStore(db: Client, userId: string): ProjectStore {
  const sync = clientFor(db, userId);
  /** Whether the service isn't there for this project, found out by the first call that needs it. */
  const missing = (a: { status: string }) => isFailure(a) && (a.code === "unavailable" || a.code === "not_synced");

  /** Commits something that isn't code, whichever revision the project is at. */
  const commitSettings = async (id: string, settings: CommitSettings, check?: (name: string) => string | null): Promise<SaveAnswer> => {
    for (let i = 1; ; i++) {
      const now = await sync.manifest(id);
      if (isFailure(now)) return now;
      const problem = check?.(now.name);
      if (problem) return { status: "error", code: "invalid_change", message: problem };
      const answer = await sync.save(id, now.revision, { settings });
      if (answer.status !== "conflict" || i === TRIES) return answer;
    }
  };

  return {
    listDesigns: async () => (await designs.listDesigns(db)) as Answer<designs.DesignListRow[]>,
    listTrash: async () => (await designs.listTrash(db)) as Answer<TrashRow[]>,
    getDesign: async (id) => designs.getDesign(db, id),
    latestRevision: async (id) => (await db.from("chip_lab_designs").select("revision").eq("id", id).maybeSingle()).data?.revision ?? null,

    async createDesign(d) {
      const starter = d.files ? null : starterFiles(d.name, d.language);
      const made = await sync.create(
        {
          name: d.name.trim(),
          description: (d.description ?? "").slice(0, 2000),
          language: d.language,
          top_module: d.top ?? starter?.top ?? null,
          template_id: d.templateId ?? null,
          simulation_summary: d.simulationSummary ?? null,
        },
        d.files ?? starter!.files,
      );
      if (missing(made)) return designs.createDesign(db, d);
      return isFailure(made) ? { data: null, error: { message: made.message } } : { data: { id: made.project_id }, error: null };
    },

    async saveDesign(id, revision, mode, patch) {
      const settings = settingsOf(patch);
      let answer: SaveAnswer;
      if (mode === "overwrite") {
        // The person chose this copy, and nothing is known about what it was made from (see compare). The other one is kept.
        const now = await sync.manifest(id);
        answer = isFailure(now) ? now : await sync.save(id, now.revision, { files: patch.files, settings: { ...settings, keep_replaced: true } });
      } else answer = await sync.save(id, revision, { files: patch.files, settings: { ...settings, mode } });
      // The revision isn't kept: a draft older than what the clean-up leaves. It can't be compared, so the person decides.
      if (isFailure(answer) && answer.code === "revision_unknown") {
        const now = await sync.manifest(id);
        if (!isFailure(now)) return { status: "conflict", revision: now.revision, updated_at: now.updated_at, version_number: now.version_number };
      }
      return missing(answer) ? designs.saveDesign(db, id, revision, mode, patch) : asSaveResult(answer);
    },

    async renameDesign(id, name, description, seen) {
      const answer = await commitSettings(id, { name: name.trim(), ...(description !== undefined ? { description: description.slice(0, 2000) } : {}) }, (now) =>
        seen !== undefined && now !== seen && now !== name.trim() ? `It was renamed to "${now}" somewhere else. Look at the list again, then rename it.` : null,
      );
      if (missing(answer)) return designs.renameDesign(db, id, name, description);
      if (answer.status === "committed") return { status: "saved", revision: answer.revision, updated_at: answer.updated_at, name: answer.name };
      if (isFailure(answer) && answer.code === "not_found") return { status: "not_found" };
      return { status: "error", message: isFailure(answer) ? answer.message : "The project is being changed somewhere else. Try again." };
    },

    duplicateDesign: async (id) => (await designs.duplicateDesign(db, id)) as Answer<string>,

    async trashDesign(id, trash) {
      const answer = await commitSettings(id, { trashed: trash });
      if (missing(answer)) return trashProject(db, id, trash);
      return answer.status === "committed" ? null : isFailure(answer) ? answer.message : "The project is being changed somewhere else. Try again.";
    },
    purgeDesign: (id, name, keepReports) => purgeProject(db, id, name, keepReports),

    listVersions: async (id) => (await designs.listVersions(db, id)) as Answer<designs.VersionListRow[]>,
    getVersion: async (id) => designs.getVersion(db, id),
    async restoreVersion(versionId, revision) {
      const { data } = await db.from("chip_lab_design_versions").select("design_id").eq("id", versionId).maybeSingle();
      if (!data) return { status: "not_found" };
      const answer = await sync.save(data.design_id, revision, { settings: { restore_version: versionId } });
      return missing(answer) ? designs.restoreVersion(db, versionId, revision) : asSaveResult(answer);
    },

    async compare(id, baseRevision) {
      const { data: latest } = await designs.getDesign(db, id);
      if (!latest) return null;
      const [base, now, since] = await Promise.all([sync.filesAt(id, baseRevision), sync.filesAt(id, latest.revision), sync.changes(id, baseRevision)]);
      if ("status" in base || "status" in now || isFailure(since)) return null;
      return {
        latest,
        merge(files, prefer) {
          const mine = identify(base.files, files, sync.renames(id));
          const { files: merged, conflicts } = mergeProjects(base.files, mine, now.files, prefer);
          const names = new Map(merged.map((f) => [f.id, f.path]));
          if (!conflicts.length || prefer) {
            // The editor goes on from the newest copy: renames are told against its names from now on.
            const there = new Map(now.files.map((f) => [f.id, f.path]));
            sync.setRenames(id, Object.fromEntries(merged.flatMap((f): [string, string][] => (there.has(f.id) && there.get(f.id) !== f.path ? [[f.path, there.get(f.id)!]] : []))));
            const gone = new Map(since.files.filter((f) => f.deleted).map((f) => [f.file_id, f]));
            sync.setRevived(id, Object.fromEntries(merged.flatMap((f) => (gone.has(f.id) ? [[f.path, { file_id: f.id, revision_id: gone.get(f.id)!.revision_id }]] : []))));
          }
          const moved = mine.flatMap((f): [string, string][] => (names.has(f.id) && names.get(f.id) !== f.path ? [[f.path, names.get(f.id)!]] : []));
          return { files: textsOf(merged), conflicts, moved: Object.fromEntries(moved) };
        },
      };
    },
    noteRename: (id, from, to) => sync.noteRename(id, from, to),
    watch: (look) => sync.watch(userId, (n) => look(n && { id: n.project_id, revision: n.revision })),

    async recordRun(designId, run, log, runId, files) {
      const tree = files?.project && typeof run.design_revision === "number" ? await sync.treeOf(designId, run.design_revision, files.project) : null;
      return runs.recordRun(db, userId, designId, run, log, runId, files, tree ? { tree_sha256: tree, device_id: sync.id } : {});
    },
    listRuns: async (id) => (await runs.listRuns(db, id)) as Answer<runs.RunListRow[]>,
    getRun: async (designId, id) => (await db.from("chip_lab_runs").select(runs.RUN_LIST_COLUMNS).eq("id", id).eq("design_id", designId).maybeSingle()) as Answer<runs.RunListRow>,
    latestRunId: async (id) => {
      const { data, error } = await db.from("chip_lab_runs").select("id").eq("design_id", id).order("created_at", { ascending: false }).limit(1).maybeSingle();
      return { data: data?.id ?? null, error };
    },
    listRunAssertions: async (id) => runs.listRunAssertions(db, id),
    listRunCoverage: async (id) => (await runs.listRunCoverage(db, id)) as Answer<runs.RunCoverageRow[]>,
    listDesignCoverage: async (id) => (await runs.listDesignCoverage(db, id)) as Answer<runs.RunCoverageRow[]>,
    readRunLog: (path) => runs.readRunLog(db, path),
    readRunWave: (path) => runs.readRunWave(db, path),
    readRunInputs: (path) => runs.readRunInputs(db, path),
    deleteRun: async (run) => runs.deleteRun(db, run),
  };
}

const textsOf = (files: FileState[]) => Object.fromEntries(files.map((f) => [f.path, f.content]));
