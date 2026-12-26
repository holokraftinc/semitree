/**
 * Loads the pinned Yosys files with integrity checks, and keeps them in the browser's Cache Storage so a second
 * Synthesize (even after a reload) doesn't download ~16 MB again.
 *
 * - URLs are versioned (/chip-lab/yosys/<version>/…), and the cache is named after the version. Caches for other
 *   versions are deleted, so an upgrade never mixes files.
 * - Every file, from the network or from the cache, is checked against the SHA-256 pinned in yosys-assets.json
 *   before it is used. A cached file that doesn't match is deleted and downloaded again; a downloaded file that
 *   doesn't match is refused (IntegrityError) and never cached.
 * - Used only inside the synthesis worker. Without Cache Storage (an insecure origin, or a browser setting) files
 *   are still verified; they just come from the HTTP cache or the network each time.
 */
import { place } from "@/features/chip-lab/platform/words";
import { YOSYS_ASSETS, YOSYS_VERSION, type LoadProgress } from "./synthesis-types";

export const CACHE_PREFIX = "semitree-yosys-";
export const CACHE_NAME = `${CACHE_PREFIX}${YOSYS_VERSION}`;

export class IntegrityError extends Error {
  constructor(name: string) {
    super(`${name} didn't match its pinned SHA-256 checksum, so it was not used.`);
    this.name = "IntegrityError";
  }
}

export type AssetSource = "network" | "cache";

const CONTENT_TYPE = (name: string) => (name.endsWith(".wasm") ? "application/wasm" : name.endsWith(".js") ? "text/javascript" : "application/octet-stream");

export async function sha256Base64(data: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  let s = "";
  for (let i = 0; i < digest.length; i++) s += String.fromCharCode(digest[i]);
  return btoa(s);
}

export async function verify(name: string, data: ArrayBuffer): Promise<boolean> {
  const want = YOSYS_ASSETS[name];
  return !!want && data.byteLength === want.bytes && (await sha256Base64(data)) === want.sha256;
}

export const totalAssetBytes = () => Object.values(YOSYS_ASSETS).reduce((s, f) => s + f.bytes, 0);

export interface VerifiedLoaderOptions {
  baseUrl: string;
  onProgress?(p: LoadProgress): void;
  /** For tests. */
  fetchImpl?: typeof fetch;
  cacheStorage?: CacheStorage | null;
}

/**
 * A loader for the pinned files. `get(name)` returns verified bytes; `sources` says where each came from.
 */
export function createVerifiedLoader(opts: VerifiedLoaderOptions) {
  const doFetch = opts.fetchImpl ?? fetch.bind(globalThis);
  const storage = opts.cacheStorage !== undefined ? opts.cacheStorage : typeof caches !== "undefined" ? caches : null;
  const total = totalAssetBytes();
  const loaded = new Map<string, number>();
  const sources = new Map<string, AssetSource>();
  const report = () => opts.onProgress?.({ loadedBytes: [...loaded.values()].reduce((a, b) => a + b, 0), totalBytes: total });
  let cachePromise: Promise<Cache | null> | null = null;

  const openCache = () =>
    (cachePromise ??= (async () => {
      if (!storage) return null;
      try {
        for (const k of await storage.keys()) if (k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME) await storage.delete(k);
        return await storage.open(CACHE_NAME);
      } catch {
        return null; // storage blocked or full: carry on without it
      }
    })());

  async function download(name: string, url: string): Promise<ArrayBuffer> {
    const res = await doFetch(url, { credentials: "omit", cache: "no-cache" });
    if (!res.ok) throw new Error(`Couldn't ${place.fetch} ${name} (HTTP ${res.status}).`);
    if (!res.body) return res.arrayBuffer();
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      n += value.length;
      loaded.set(name, n);
      report();
    }
    const out = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out.buffer;
  }

  async function get(name: string): Promise<ArrayBuffer> {
    if (!YOSYS_ASSETS[name]) throw new Error(`${name} is not a pinned synthesis engine file.`);
    const url = `${opts.baseUrl}/${name}`;
    const cache = await openCache();
    if (cache) {
      try {
        const hit = await cache.match(url);
        if (hit) {
          const data = await hit.arrayBuffer();
          if (await verify(name, data)) {
            sources.set(name, "cache");
            loaded.set(name, data.byteLength);
            report();
            return data;
          }
          await cache.delete(url);
        }
      } catch {
        /* unreadable cache entry: download instead */
      }
    }
    const data = await download(name, url);
    if (!(await verify(name, data))) throw new IntegrityError(name);
    sources.set(name, "network");
    if (cache) {
      try {
        await cache.put(url, new Response(data, { headers: { "content-type": CONTENT_TYPE(name), "content-length": String(data.byteLength) } }));
      } catch {
        /* quota: fine, it just won't be cached */
      }
    }
    return data;
  }

  /** A fetch for the Yosys runtime: pinned files come verified from get(); nothing else is allowed. */
  const fetchForRuntime = async (input: RequestInfo | URL): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const prefix = `${opts.baseUrl}/`;
    const name = url.startsWith(prefix) ? url.slice(prefix.length) : null;
    if (!name || !YOSYS_ASSETS[name]) throw new Error(`Synthesis worker refused to fetch ${url}: not a pinned synthesis engine file.`);
    const data = await get(name);
    return new Response(data, { headers: { "content-type": CONTENT_TYPE(name) } });
  };

  /** Where the files came from: "cache" only if every file did. */
  const source = (): AssetSource | null => (sources.size === 0 ? null : [...sources.values()].every((s) => s === "cache") ? "cache" : "network");

  return { get, fetchForRuntime, source };
}

/**
 * Makes the verified bundle importable: its sibling files are found through `import.meta.url`, which a blob: URL
 * doesn't have, so that expression (and only that) is replaced with the real versioned URL.
 */
export function bundleForBlob(text: string, bundleUrl: string): string {
  return text.split("import.meta.url").join(JSON.stringify(bundleUrl));
}
