/**
 * Looks through a finished app or disk image's contents, and through the logs of a test, for what must never be in them: private
 * keys, service keys, tokens, passwords, the build machine's own folders, source maps and test code.
 *
 *   node desktop/check-secrets.mjs <the app, or a folder> [--logs]        With --logs only secrets count, not the rest
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const [root, only] = process.argv.slice(2);
const SECRETS = [
  ["a private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----\s*[A-Za-z0-9+/=]{40}/],
  ["an updater's private key", /untrusted comment: (?:rsign|minisign) encrypted secret key|dW50cnVzdGVkIGNvbW1lbnQ6IHJzaWduIGVuY3J5cHRlZCBzZWNyZXQga2V5/],
  ["a Supabase secret key", /\bsb_secret_[A-Za-z0-9_]{10,}/],
  ["a GitHub or GitLab token", /\b(?:gh[opsu]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|glpat-[A-Za-z0-9_-]{18,})/],
  ["an AWS key", /\bAKIA[0-9A-Z]{16}\b/],
  ["a Google client secret", /\bGOCSPX-[A-Za-z0-9_-]{20,}/],
  ["a password in an address", /\b(?:postgres(?:ql)?|https?):\/\/[^\s/:@"'<>{}$]+:[^\s/@"'<>{}$]{6,}@[\w.-]+/],
];
const LEFTOVERS = [
  ["the build machine's folder", new RegExp(`${homedir().replace(/[^\w/]/g, "\\$&")}/(?!\\.cargo)`)],
  ["test code", /SEMITREE_(?:SELF_)?TEST_/],
  ["a source map", /\/\/# sourceMappingURL=(?!data:)\S+\.map/],
];
const JWT = /\beyJ[\w-]{10,}\.(eyJ[\w-]{10,})\.[\w-]{10,}/g;

const files = statSync(root).isFile() ? [root] : readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));
let found = 0;
for (const f of files) {
  if (/(^|\/)\.env|\.(p12|p8|pem|key|map|mobileprovision)$/.test(f)) console.log(`  ✗ ${f}: a file that doesn't belong here`, ++found);
  const text = readFileSync(f).toString("latin1");
  for (const [what, r] of only === "--logs" ? SECRETS : [...SECRETS, ...LEFTOVERS]) if (r.test(text)) console.log(`  ✗ ${f}: ${what}`, ++found);
  // The website's public key is a token too, for nobody: its role is "anon".
  for (const [, body] of text.matchAll(JWT)) {
    let role;
    try {
      role = JSON.parse(Buffer.from(body, "base64url").toString()).role;
    } catch {
      continue;
    }
    if (role !== "anon" || only === "--logs") console.log(`  ✗ ${f}: a token of the role ${role}`, ++found);
  }
}
console.log(`  ${found ? "✗" : "✓"} ${files.length} files hold no secret${only === "--logs" ? "" : ", no test code and nothing of the build machine"}${found ? ` but ${found}` : ""}`);
process.exit(found ? 1 : 0);
