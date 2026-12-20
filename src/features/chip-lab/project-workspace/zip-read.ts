/**
 * A small, defensive ZIP reader, used only to take the text out of uploaded DOCX files.
 *
 * It reads the central directory, refuses encrypted, ZIP64 and oddly sized archives, and inflates one entry at a time
 * with the browser's own DecompressionStream, stopping as soon as an entry grows past its limit (so a "zip bomb" can't
 * fill memory). Nothing in the archive is ever run.
 */

export interface ZipDirEntry {
  name: string;
  method: number;
  flags: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

export class ZipError extends Error {}

const MAX_ENTRIES = 2000;

function findEnd(view: DataView): number {
  const min = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= min; i--) if (view.getUint32(i, true) === 0x06054b50) return i;
  throw new ZipError("This isn't a valid ZIP-based file.");
}

/** Lists the archive's entries. */
export function zipEntries(bytes: Uint8Array): ZipDirEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 22) throw new ZipError("This isn't a valid ZIP-based file.");
  const end = findEnd(view);
  const count = view.getUint16(end + 10, true);
  const dirSize = view.getUint32(end + 12, true);
  const dirOffset = view.getUint32(end + 16, true);
  if (count === 0xffff || dirOffset === 0xffffffff) throw new ZipError("Large (ZIP64) archives aren't supported.");
  if (count > MAX_ENTRIES) throw new ZipError("This file has too many parts to read safely.");
  if (dirOffset + dirSize > end) throw new ZipError("This file looks damaged.");
  const dec = new TextDecoder();
  const out: ZipDirEntry[] = [];
  let p = dirOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || view.getUint32(p, true) !== 0x02014b50) throw new ZipError("This file looks damaged.");
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    if (p + 46 + nameLen > end) throw new ZipError("This file looks damaged.");
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    out.push({ name, method, flags, compressedSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function inflateRaw(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new ZipError("This browser can't unpack the file. Try a recent Chrome, Edge, Firefox or Safari.");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ZipError("A part of this file unpacks to more than the allowed size.");
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const part of parts) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

/** The bytes of one entry, at most maxBytes once unpacked. */
export async function readZipEntry(bytes: Uint8Array, entry: ZipDirEntry, maxBytes: number): Promise<Uint8Array> {
  if (entry.flags & 1) throw new ZipError("Password-protected files can't be read.");
  if (entry.size > maxBytes) throw new ZipError("A part of this file unpacks to more than the allowed size.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const p = entry.localOffset;
  if (p + 30 > bytes.length || view.getUint32(p, true) !== 0x04034b50) throw new ZipError("This file looks damaged.");
  const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) throw new ZipError("This file looks damaged.");
  if (entry.method === 0) return data.slice();
  if (entry.method === 8) return inflateRaw(data, maxBytes);
  throw new ZipError("This file uses a compression method that isn't supported.");
}
