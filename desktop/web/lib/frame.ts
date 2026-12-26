/**
 * Messages between a page and an engine in another process, as bytes: a length, that much JSON, and then the contents of
 * the typed arrays the JSON points to. The Mac side reads only the JSON's `type`, `id` and progress (src-tauri/src/engine.rs).
 */
const ARRAYS = { Uint8Array, Float64Array } as const;
type ArrayName = keyof typeof ARRAYS;
const KEY = "$bytes";

export function encodeFrame(message: unknown): Uint8Array {
  const blobs: Uint8Array[] = [];
  let at = 0;
  // An array would first be turned into an object by JSON itself, so it is taken out before that.
  const pack = (v: unknown): unknown => {
    if (ArrayBuffer.isView(v)) {
      const name = v.constructor.name as ArrayName;
      if (!(name in ARRAYS)) throw new Error(`An engine can't be sent a ${name}.`);
      blobs.push(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
      at += v.byteLength;
      return { [KEY]: [name, at - v.byteLength, v.byteLength] };
    }
    if (Array.isArray(v)) return v.map(pack);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pack(x)]));
    return v;
  };
  const head = new TextEncoder().encode(JSON.stringify(pack(message)));
  const out = new Uint8Array(4 + head.length + at);
  new DataView(out.buffer).setUint32(0, head.length, true);
  out.set(head, 4);
  let to = 4 + head.length;
  for (const b of blobs) {
    out.set(b, to);
    to += b.length;
  }
  return out;
}

export function decodeFrame(frame: ArrayBuffer): unknown {
  const size = new DataView(frame).getUint32(0, true);
  const start = 4 + size;
  return JSON.parse(new TextDecoder().decode(new Uint8Array(frame, 4, size)), (_k, v: unknown) => {
    const ref = v && typeof v === "object" ? (v as Record<string, unknown>)[KEY] : undefined;
    if (!Array.isArray(ref)) return v;
    const [name, at, length] = ref as [ArrayName, number, number];
    if (!(name in ARRAYS) || at < 0 || length < 0 || start + at + length > frame.byteLength) throw new Error("An engine's message can't be read.");
    // A copy: a number's bytes have to begin at a multiple of its size.
    return new ARRAYS[name](frame.slice(start + at, start + at + length));
  });
}
