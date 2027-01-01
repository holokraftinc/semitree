/** College logos: redrawn in the browser at no more than 512 px (small, no metadata), in the private bucket institution-logos. */
import { maybeSaved, saveInstitution, type Db } from "./api";

export const LOGO_BUCKET = "institution-logos";
const SIDE = 512;

export function logoInputError(file: { type: string; size: number }): string | null {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return "Choose a PNG, JPEG or WebP image.";
  if (file.size > 10 * 1024 * 1024) return "Choose an image under 10 MB.";
  return null;
}

export async function redraw(file: File, side = SIDE): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * k));
  canvas.height = Math.max(1, Math.round(bitmap.height * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  for (const type of ["image/webp", "image/png"]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.9));
    if (blob && blob.type === type) return blob;
  }
  throw new Error("encode failed");
}

/** Uploads a logo and shows it on the college. The old file goes only after the new one is saved. */
export async function uploadLogo(db: Db, institution: string, file: File, old: string | null): Promise<{ path: string | null; error: string | null }> {
  const bad = logoInputError(file);
  if (bad) return { path: null, error: bad };
  let blob: Blob;
  try {
    blob = await redraw(file);
  } catch {
    return { path: null, error: "That image couldn't be read. Try another one." };
  }
  const path = `${institution}/${crypto.randomUUID()}.${blob.type === "image/webp" ? "webp" : "png"}`;
  const bucket = db.storage.from(LOGO_BUCKET);
  const { error } = await bucket.upload(path, blob, { contentType: blob.type, upsert: false });
  if (error) return { path: null, error: "The logo couldn't be uploaded. Please try again." };
  const saved = await saveInstitution(db, institution, { logo_path: path });
  if (saved.error !== null) {
    if (!maybeSaved(saved.error)) await bucket.remove([path]);
    return { path: null, error: saved.error };
  }
  if (old) await bucket.remove([old]);
  return { path, error: null };
}

export async function removeLogo(db: Db, institution: string, path: string): Promise<string | null> {
  const saved = await saveInstitution(db, institution, { logo_path: null });
  if (saved.error !== null) return saved.error;
  await db.storage.from(LOGO_BUCKET).remove([path]);
  return null;
}

export async function logoUrls(db: Db, paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {};
  const { data } = await db.storage.from(LOGO_BUCKET).createSignedUrls(paths, 3600);
  return Object.fromEntries((data ?? []).flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : [])));
}
