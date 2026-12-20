/**
 * Small Web Crypto helpers for the chip-lab-git Edge Function (and gitBlobSha for the browser): base64url, HMAC
 * signatures for the connect state and GitHub webhooks, the GitHub App's RS256 JSON Web Token, and Git blob ids.
 * Uses only globalThis.crypto.subtle, which Deno, Node 20+ and browsers all have.
 */

const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64(s: string): Uint8Array {
  const t = s.replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const bin = atob(t + "=".repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

export async function hmacSha256(secret: string, data: string | Uint8Array): Promise<Uint8Array> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), (typeof data === "string" ? enc.encode(data) : data) as BufferSource);
  return new Uint8Array(sig);
}

/** Compares two strings in time that doesn't depend on where they differ. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Signs a small JSON payload: "<payload>.<signature>", both base64url. */
export async function signState(secret: string, payload: Record<string, unknown>): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${b64url(await hmacSha256(secret, body))}`;
}

/** Returns the payload of a state signed by signState, or null if the signature is wrong or it has expired. */
export async function verifyState<T extends { exp: number }>(secret: string, state: string, nowSec: number): Promise<T | null> {
  const [body, sig, extra] = String(state).split(".");
  if (!body || !sig || extra !== undefined || body.length > 2000) return null;
  if (!safeEqual(sig, b64url(await hmacSha256(secret, body)))) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(fromB64(body))) as T;
    return typeof p.exp === "number" && p.exp > nowSec ? p : null;
  } catch {
    return null;
  }
}

/** Checks GitHub's X-Hub-Signature-256 header ("sha256=<hex HMAC of the raw body>"). */
export async function verifyWebhook(secret: string, rawBody: Uint8Array, header: string | null): Promise<boolean> {
  if (!secret || !header || !header.startsWith("sha256=")) return false;
  return safeEqual(header.slice(7), hex(await hmacSha256(secret, rawBody)));
}

// ------------------------------------------------------------------ GitHub App JWT (RS256)

function derLength(n: number): Uint8Array {
  if (n < 0x80) return Uint8Array.of(n);
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}
const der = (tag: number, body: Uint8Array) => Uint8Array.of(tag, ...derLength(body.length), ...body);

/** GitHub hands out PKCS#1 ("BEGIN RSA PRIVATE KEY") keys; Web Crypto imports PKCS#8. Wraps one in the other. */
export function pemToPkcs8(pem: string): Uint8Array {
  const text = pem.replace(/\\n/g, "\n").trim();
  const body = fromB64(text.replace(/-----(BEGIN|END) [A-Z ]+-----/g, ""));
  if (text.includes("BEGIN PRIVATE KEY")) return body;
  if (!text.includes("BEGIN RSA PRIVATE KEY")) throw new Error("GITHUB_APP_PRIVATE_KEY is not a PEM private key");
  const rsaAlgorithm = Uint8Array.of(0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00);
  return der(0x30, Uint8Array.of(0x02, 0x01, 0x00, ...rsaAlgorithm, ...der(0x04, body)));
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function signingKey(pem: string) {
  let k = keyCache.get(pem);
  if (!k) {
    k = crypto.subtle.importKey("pkcs8", pemToPkcs8(pem) as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
    keyCache.set(pem, k);
  }
  return k;
}

/** The App's own token (valid 9 minutes), used only to mint installation tokens. */
export async function appJwt(appId: string, pem: string, nowSec: number): Promise<string> {
  const head = b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const body = b64url(enc.encode(JSON.stringify({ iat: nowSec - 60, exp: nowSec + 540, iss: appId })));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await signingKey(pem), enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(new Uint8Array(sig))}`;
}

// ------------------------------------------------------------------ Git object ids

/** The id Git gives a file's content: SHA-1 of "blob <bytes>\0<content>". Tells changed files apart without a download. */
export async function gitBlobSha(text: string): Promise<string> {
  const content = enc.encode(text);
  const head = enc.encode(`blob ${content.length}\u0000`);
  const all = new Uint8Array(head.length + content.length);
  all.set(head);
  all.set(content, head.length);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-1", all)));
}
