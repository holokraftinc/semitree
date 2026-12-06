/**
 * Project copies ↔ the project_progress table (owner-only by RLS).
 * Pure row mapping plus two small calls; merging and conflict rules are in
 * src/lib/projects/progress.ts and the database ignores stale writes.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProjectCopy } from "@/lib/projects/progress";
import type { Response } from "@/lib/learn/quiz";
import type { Database, Json, Tables, TablesInsert } from "./database.types";

type Client = SupabaseClient<Database>;
export type ProjectRow = Tables<"project_progress">;

export function copyToRow(c: ProjectCopy): Omit<TablesInsert<"project_progress">, "user_id"> {
  return {
    copy_id: c.copyId,
    project_id: c.projectId,
    name: c.name,
    status: c.status,
    steps_done: c.steps,
    notes: c.notes,
    answers: JSON.parse(JSON.stringify(c.answers)) as Json,
    thumbnail: c.thumbnail ?? null,
    client_updated_at: c.updatedAt,
    submitted_at: c.submittedAt ?? null,
  };
}

export function rowToCopy(r: ProjectRow): ProjectCopy {
  const copy: ProjectCopy = {
    copyId: r.copy_id,
    projectId: r.project_id,
    name: r.name,
    status: r.status === "completed" ? "completed" : "in_progress",
    steps: r.steps_done ?? [],
    notes: r.notes,
    answers: (r.answers && typeof r.answers === "object" && !Array.isArray(r.answers) ? r.answers : {}) as unknown as Record<string, { response: Response; correct: boolean }>,
    startedAt: r.created_at,
    updatedAt: r.client_updated_at,
  };
  if (r.thumbnail) copy.thumbnail = r.thumbnail;
  if (r.submitted_at) copy.submittedAt = r.submitted_at;
  return copy;
}

export async function pullProjects(db: Client): Promise<{ copies: ProjectCopy[]; error: boolean }> {
  const { data, error } = await db.from("project_progress").select("*").order("updated_at", { ascending: false }).limit(100);
  return { copies: (data ?? []).map(rowToCopy), error: !!error };
}

/** Save one copy (insert, or update the same copy_id). The database ignores it if it is older than what is stored. */
export async function pushProject(db: Client, c: ProjectCopy): Promise<boolean> {
  const { error } = await db.from("project_progress").upsert(copyToRow(c), { onConflict: "user_id,copy_id" });
  return !error;
}

export async function removeProject(db: Client, copyId: string): Promise<boolean> {
  const { error } = await db.from("project_progress").delete().eq("copy_id", copyId);
  return !error;
}
