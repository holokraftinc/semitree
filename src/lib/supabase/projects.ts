/**
 * Project copies → the project_progress table (owner-only by RLS).
 *
 * The Projects section was removed on 2026-12-15; the table and its rows are
 * kept. This row mapping is still used to import project work saved in a
 * browser before sign-in (src/lib/auth/import-anonymous-work.ts). The database
 * ignores a write older than what is stored.
 */
import type { ProjectCopy } from "@/lib/projects/progress";
import type { Json, TablesInsert } from "./database.types";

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
