/**
 * "Download my data": everything Semitree's database and storage hold about the signed-in user, as one JSON file.
 *
 * The database part comes from export_my_data() (migration 14) and, where colleges are switched on, academic_export_my_data()
 * (migration 28): both run with the user's own rights, so Row Level Security limits them to their rows. Files are listed (not downloaded) from each storage bucket, from the
 * user's own folder only. Nothing here uses a service key: a signed-out visitor, or another user, gets nothing.
 */
import type { User } from "@supabase/supabase-js";
import { ACADEMIC_ENABLED } from "@/lib/features";
import type { SemitreeSupabase } from "@/lib/supabase/client";

/** Every bucket a user can have files in. Keep in step with the storage migrations. */
export const USER_BUCKETS = ["avatars", "exploration-thumbnails", "user-attachments", "project-attachments", "student-submissions"] as const;

export interface StoredFile {
  bucket: string;
  path: string;
  size: number | null;
  updated_at: string | null;
}

/** Lists the files under `<userId>/` in a bucket, going into sub-folders (up to `depth` levels). */
export async function listUserFiles(db: SemitreeSupabase, bucket: string, userId: string, depth = 3): Promise<StoredFile[]> {
  const out: StoredFile[] = [];
  const walk = async (prefix: string, level: number) => {
    const { data, error } = await db.storage.from(bucket).list(prefix, { limit: 1000 });
    if (error || !data) return;
    for (const f of data) {
      if (!f.name) continue;
      const path = `${prefix}/${f.name}`;
      // Folders come back without an id.
      if (!f.id) {
        if (level < depth) await walk(path, level + 1);
        continue;
      }
      const meta = (f.metadata ?? {}) as { size?: number };
      out.push({ bucket, path, size: typeof meta.size === "number" ? meta.size : null, updated_at: f.updated_at ?? null });
    }
  };
  await walk(userId, 1);
  return out;
}

export interface AccountExport {
  format: "semitree.account-export";
  version: 1;
  identity: { id: string; email: string | null; phone: string | null; providers: string[]; created_at: string | null; last_sign_in_at: string | null };
  database: Record<string, unknown>;
  /** What colleges keep about this person's own courses, work and released marks. Only where colleges are switched on. */
  college?: Record<string, unknown>;
  files: StoredFile[];
  notes: string[];
}

export async function buildAccountExport(db: SemitreeSupabase, user: User, academic = ACADEMIC_ENABLED): Promise<{ data: AccountExport | null; error: string | null }> {
  const { data, error } = await db.rpc("export_my_data");
  if (error || !data) return { data: null, error: "Your data couldn't be gathered. Please try again." };
  const college = academic ? await db.rpc("academic_export_my_data") : null;
  if (college && (college.error || !college.data)) return { data: null, error: "Your college records couldn't be gathered. Please try again." };
  const files: StoredFile[] = [];
  for (const b of USER_BUCKETS) files.push(...(await listUserFiles(db, b, user.id)));
  const providers = (user.app_metadata?.providers as string[] | undefined) ?? (user.app_metadata?.provider ? [String(user.app_metadata.provider)] : []);
  return {
    data: {
      format: "semitree.account-export",
      version: 1,
      identity: { id: user.id, email: user.email ?? null, phone: user.phone || null, providers, created_at: user.created_at ?? null, last_sign_in_at: user.last_sign_in_at ?? null },
      database: data as Record<string, unknown>,
      ...(college ? { college: college.data as Record<string, unknown> } : {}),
      files,
      notes: [
        "Files are listed by name; open them from your account pages to download them.",
        "Work kept only in this browser (not imported into your account) is not part of this export.",
      ],
    },
    error: null,
  };
}

export function exportFileName(now = new Date()): string {
  return `semitree-account-${now.toISOString().slice(0, 10)}.json`;
}

/** Saves the export as a file in the browser. */
export function downloadJson(name: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
