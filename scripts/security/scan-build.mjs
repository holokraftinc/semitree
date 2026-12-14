#!/usr/bin/env node
/**
 * Scans the built site (out/) for things that must never be published:
 *   - source maps (*.map files or sourceMappingURL comments pointing at them),
 *   - Supabase secret keys (sb_secret_...) or a legacy JWT whose role is service_role,
 *   - private keys, GitHub / AWS / Google tokens, database URLs with a password,
 *   - .env files and absolute paths from a developer machine or the CI runner.
 *
 *   node scripts/security/scan-build.mjs [out]
 *
 * It never prints a value it finds: only the file, the kind of finding and a short redacted hint.
 * The public Supabase URL and anon/publishable key are expected in the bundle and are not findings.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const OUT = resolve(process.argv[2] ?? "out");
const TEXT = /\.(html|js|mjs|cjs|css|json|txt|xml|svg|map|md|webmanifest)$/i;

const RULES = [
  { kind: "Supabase secret key", re: /sb_secret_[A-Za-z0-9_-]{16,}/g },
  { kind: "private key", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { kind: "GitHub token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}/g },
  { kind: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { kind: "database URL with password", re: /\bpostgres(?:ql)?:\/\/[^\s:@/"'`]+:[^\s@/"'`]{6,}@(?!127\.0\.0\.1|localhost)[^\s"'`]+/g },
  { kind: "developer or CI path", re: /\/(?:Users\/ankur|home\/runner\/work|home\/user\/semitree)\//g },
  { kind: "source map reference", re: /\/[/*]# sourceMappingURL=(?!data:)[^\s*]+\.map/g },
];
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;

function files(dir) {
  const list = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) list.push(...files(p));
    else list.push(p);
  }
  return list;
}

function redact(s) {
  return s.length <= 12 ? "***" : `${s.slice(0, 6)}…(${s.length} chars)`;
}

const findings = [];
const all = files(OUT);
for (const f of all) {
  const rel = relative(OUT, f);
  const base = rel.split("/").pop();
  if (/\.map$/i.test(base)) findings.push({ file: rel, kind: "source map file", hint: base });
  if (/^\.env/i.test(base)) findings.push({ file: rel, kind: ".env file", hint: base });
  if (!TEXT.test(base) || statSync(f).size > 40 * 1024 * 1024) continue;
  const s = readFileSync(f, "utf8");
  for (const { kind, re } of RULES) {
    for (const m of s.matchAll(re)) {
      findings.push({ file: rel, kind, hint: redact(m[0]) });
      break;
    }
  }
  for (const m of s.matchAll(JWT)) {
    try {
      const claims = JSON.parse(Buffer.from(m[0].split(".")[1], "base64url").toString("utf8"));
      if (claims && typeof claims === "object" && claims.role && claims.role !== "anon") {
        findings.push({ file: rel, kind: `JWT with role "${claims.role}"`, hint: redact(m[0]) });
      }
    } catch {
      /* not a JWT */
    }
  }
}

if (findings.length) {
  console.error(`Build scan: ${findings.length} finding(s) in ${OUT}. Nothing was printed in full; rotate any real key that appears here.`);
  for (const x of findings.slice(0, 50)) console.error(`  ${x.kind}: ${x.file} (${x.hint})`);
  process.exit(1);
}
console.log(`Build scan: ${all.length} files checked, no secrets, source maps or local paths.`);
