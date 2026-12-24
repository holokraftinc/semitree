/** Projects in the signed-in account (Supabase). The database decides who may do what; see DesignRepository.ts. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import * as designs from "../projects/DesignRepository";
import { purgeProject, trashProject } from "../project-workspace/project-data";
import * as runs from "../workspace/run-history";
import type { Answer, ProjectStore, TrashRow } from "./project-store";

export function cloudStore(db: SupabaseClient<Database>, userId: string): ProjectStore {
  return {
    listDesigns: async () => (await designs.listDesigns(db)) as Answer<designs.DesignListRow[]>,
    listTrash: async () => (await designs.listTrash(db)) as Answer<TrashRow[]>,
    getDesign: async (id) => designs.getDesign(db, id),
    latestRevision: async (id) => (await db.from("chip_lab_designs").select("revision").eq("id", id).maybeSingle()).data?.revision ?? null,
    createDesign: async (d) => designs.createDesign(db, d),
    saveDesign: (id, revision, mode, patch) => designs.saveDesign(db, id, revision, mode, patch),
    renameDesign: (id, name, description) => designs.renameDesign(db, id, name, description),
    duplicateDesign: async (id) => (await designs.duplicateDesign(db, id)) as Answer<string>,
    trashDesign: (id, trash) => trashProject(db, id, trash),
    purgeDesign: (id, name, keepReports) => purgeProject(db, id, name, keepReports),
    listVersions: async (id) => (await designs.listVersions(db, id)) as Answer<designs.VersionListRow[]>,
    getVersion: async (id) => designs.getVersion(db, id),
    restoreVersion: (id, revision) => designs.restoreVersion(db, id, revision),
    recordRun: (designId, run, log, runId, files) => runs.recordRun(db, userId, designId, run, log, runId, files),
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
