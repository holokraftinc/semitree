/**
 * Profile pictures: resized in the browser to a 256 px square WebP (so the
 * upload is small and carries no camera metadata), stored in the public
 * `avatars` bucket at `<user id>/<random>.webp`.
 */
import type { SemitreeSupabase } from "@/lib/supabase/client";

export const AVATAR_BUCKET = "avatars";
export const AVATAR_MAX_INPUT = 10 * 1024 * 1024;
const SIZE = 256;

export function avatarInputError(file: File): string | null {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) return "Choose a PNG, JPEG, WebP or GIF image.";
  if (file.size > AVATAR_MAX_INPUT) return "Choose an image under 10 MB.";
  return null;
}

/** Centre-cropped square, re-encoded as WebP (JPEG if the browser can't make WebP). */
export async function squareImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  bitmap.close?.();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/webp", 0.85));
  if (blob && blob.type === "image/webp") return blob;
  const jpeg = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  if (!jpeg) throw new Error("encode failed");
  return jpeg;
}

/** The storage path of an avatar URL in our bucket, or null for any other URL (e.g. a Google picture). */
export function ownAvatarPath(url: string | null | undefined, userId: string): string | null {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${AVATAR_BUCKET}/`;
  const i = url.indexOf(marker);
  if (i < 0) return null;
  const path = decodeURIComponent(url.slice(i + marker.length).split("?")[0]);
  return path.startsWith(`${userId}/`) && !path.includes("..") ? path : null;
}

/** Uploads a new avatar and returns its public URL. The old file is removed only after the profile is saved. */
export async function uploadAvatar(db: SemitreeSupabase, userId: string, file: File): Promise<{ url: string | null; error: string | null }> {
  const bad = avatarInputError(file);
  if (bad) return { url: null, error: bad };
  let blob: Blob;
  try {
    blob = await squareImage(file);
  } catch {
    return { url: null, error: "That image couldn't be read. Try another one." };
  }
  const ext = blob.type === "image/webp" ? "webp" : "jpg";
  const path = `${userId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from(AVATAR_BUCKET).upload(path, blob, { contentType: blob.type, upsert: false, cacheControl: "31536000" });
  if (error) return { url: null, error: "The picture couldn't be uploaded. Please try again." };
  return { url: db.storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl, error: null };
}

/** Removes the avatar file if it is in our bucket (the profile field is cleared by the caller). */
export async function removeAvatar(db: SemitreeSupabase, userId: string, url: string | null | undefined): Promise<void> {
  const path = ownAvatarPath(url, userId);
  if (path) await db.storage.from(AVATAR_BUCKET).remove([path]);
}

/**
 * Every file the user owns in storage, for account deletion.
 * Kept for existing callers; it now uses src/lib/privacy/account-deletion.ts, which also covers the
 * project-attachments and student-submissions buckets and sub-folders (the old list missed them).
 */
export async function removeAllUserFiles(db: SemitreeSupabase, userId: string): Promise<void> {
  const { removeAllUserFiles: removeAll } = await import("@/lib/privacy/account-deletion");
  await removeAll(db, userId);
}
/* Previous version, switched off 2026-12-13:
export async function removeAllUserFiles(db: SemitreeSupabase, userId: string): Promise<void> {
  for (const bucket of [AVATAR_BUCKET, "exploration-thumbnails", "user-attachments"]) {
    const { data } = await db.storage.from(bucket).list(userId, { limit: 1000 });
    const paths = (data ?? []).filter((f) => f.name && f.id).map((f) => `${userId}/${f.name}`);
    if (paths.length) await db.storage.from(bucket).remove(paths);
  }
}
*/
