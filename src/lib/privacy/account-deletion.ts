/**
 * Deleting an account: the user's files in every bucket, then the auth user through delete_my_account(), which
 * takes every database row with it (on delete cascade), including Chip Lab designs, jobs and the import log.
 * Runs only for the signed-in user; the database refuses it for anyone else.
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { clearPending } from "@/lib/auth/pending";
import { forgetKeptChoices } from "@/lib/auth/import-anonymous-work";
import { listUserFiles, USER_BUCKETS } from "./data-export";

/** Removes every file the user owns in storage, sub-folders included. Returns how many could not be removed. */
export async function removeAllUserFiles(db: SemitreeSupabase, userId: string): Promise<number> {
  let failed = 0;
  for (const bucket of USER_BUCKETS) {
    const files = await listUserFiles(db, bucket, userId);
    for (let i = 0; i < files.length; i += 100) {
      const { error } = await db.storage.from(bucket).remove(files.slice(i, i + 100).map((f) => f.path));
      if (error) failed += Math.min(100, files.length - i);
    }
  }
  return failed;
}

/** Deletes the signed-in user's account. Returns an error message, or null when it is gone. */
export async function deleteMyAccount(db: SemitreeSupabase, userId: string): Promise<string | null> {
  await removeAllUserFiles(db, userId);
  const { error } = await db.rpc("delete_my_account");
  if (error) return "Your account couldn't be deleted. Please try again, or contact us.";
  clearPending();
  if (typeof window !== "undefined") forgetKeptChoices(window.localStorage, userId);
  return null;
}
