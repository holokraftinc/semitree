#!/usr/bin/env node
/**
 * Adds a Content Security Policy <meta> tag to every HTML page of the static export (out/).
 *
 *   node scripts/security/apply-csp.mjs [out]          # run after `next build` (npm run build does it)
 *   node scripts/security/apply-csp.mjs out --check    # fail if a page has no policy or an inline script without a hash
 *
 * Why a <meta> tag: the site is on GitHub Pages, which can't send custom response headers. A meta policy covers
 * scripts, styles, connections, workers, images and fonts, but browsers ignore frame-ancestors, report-uri and
 * sandbox in a meta tag; framing is handled by public/security/frame-guard.js instead (docs/SECURITY_REPORT.md).
 *
 * Scripts: Next.js writes its page data as inline <script> blocks. Each page gets the SHA-256 hashes of its own
 * inline scripts, so no 'unsafe-inline' is needed for scripts. Every other script is a file from this site, plus
 * Google Analytics. 'wasm-unsafe-eval' lets the 3D model decoders compile WebAssembly (they run in blob: workers,
 * which inherit this policy); it does not allow JavaScript eval.
 *
 * Styles keep 'unsafe-inline': React style attributes, the code editor and the 3D labs set styles at run time, which
 * hashes can't cover. Inline styles can't run script.
 *
 * Origins come from the build environment: NEXT_PUBLIC_SUPABASE_URL (API + realtime websocket) and
 * NEXT_PUBLIC_WORDPRESS_API_URL (default https://cms.semitree.in).
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const OUT = resolve(args.find((a) => !a.startsWith("--")) ?? "out");

function origin(url) {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

const supabase = origin(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
const wordpress = origin(process.env.NEXT_PUBLIC_WORDPRESS_API_URL || "https://cms.semitree.in");
const supabaseWs = supabase ? supabase.replace(/^http/, "ws") : null;

// Google Analytics 4, as Google's CSP guide lists it (developers.google.com/tag-platform/security/guides/csp),
// including the Google Signals hosts and Google's India domain.
const GOOGLE_SCRIPT = ["https://*.googletagmanager.com"];
const GOOGLE_CONNECT = [
  "https://*.googletagmanager.com",
  "https://*.google-analytics.com",
  "https://*.analytics.google.com",
  "https://*.g.doubleclick.net",
  "https://*.google.com",
  "https://*.google.co.in",
];

/** The policy for one page, given the hashes of its inline scripts. */
export function policy(hashes) {
  const list = (...xs) => [...new Set(xs.flat().filter(Boolean))].join(" ");
  return [
    "default-src 'self'",
    `script-src ${list("'self'", hashes.map((h) => `'sha256-${h}'`), "'wasm-unsafe-eval'", GOOGLE_SCRIPT)}`,
    "style-src 'self' 'unsafe-inline'",
    // Avatars (Google, Supabase storage), CMS images and analytics pixels come from several https hosts.
    `img-src ${list("'self'", "data:", "blob:", "https:", supabase)}`,
    "font-src 'self' data:",
    // blob: lets the page read back files it made itself (downloads); blob URLs can only come from this origin.
    `connect-src ${list("'self'", "blob:", supabase, supabaseWs, wordpress, GOOGLE_CONNECT)}`,
    "media-src 'self' blob:",
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "manifest-src 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const DATA_TYPES = /\btype\s*=\s*["']?(application\/(ld\+)?json|text\/template)["']?/i;
const META = /<meta http-equiv="Content-Security-Policy" content="[^"]*"\s*\/?>/i;

function inlineHashes(html) {
  const hashes = [];
  for (const m of html.matchAll(INLINE_SCRIPT)) {
    const attrs = m[1];
    if (/\bsrc\s*=/.test(attrs) || DATA_TYPES.test(attrs)) continue;
    hashes.push(createHash("sha256").update(m[2], "utf8").digest("base64"));
  }
  return [...new Set(hashes)];
}

function escapeAttr(s) {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

function htmlFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) files.push(...htmlFiles(p));
    else if (name.endsWith(".html")) files.push(p);
  }
  return files;
}

function main() {
  const files = htmlFiles(OUT);
  let changed = 0;
  const problems = [];
  for (const file of files) {
    const html = readFileSync(file, "utf8");
    const hashes = inlineHashes(html.replace(META, ""));
    const tag = `<meta http-equiv="Content-Security-Policy" content="${escapeAttr(policy(hashes))}"/>`;
    if (CHECK) {
      const m = html.match(META);
      const first = html.search(/<script\b/i);
      if (!m) problems.push(`${file}: no Content-Security-Policy meta tag`);
      else if (first >= 0 && html.indexOf(m[0]) > first) problems.push(`${file}: the policy comes after a script`);
      else {
        const missing = hashes.filter((h) => !m[0].includes(`'sha256-${h}'`));
        if (missing.length) problems.push(`${file}: ${missing.length} inline script(s) without a hash (re-run apply-csp after the build)`);
        if (/script-src[^;]*'unsafe-(inline|eval)'/.test(m[0])) problems.push(`${file}: script-src allows unsafe-inline or unsafe-eval`);
      }
      continue;
    }
    let next;
    if (META.test(html)) next = html.replace(META, tag);
    else if (/<meta charSet="utf-8"\s*\/?>/i.test(html)) next = html.replace(/(<meta charSet="utf-8"\s*\/?>)/i, `$1${tag}`);
    else if (/<head[^>]*>/i.test(html)) next = html.replace(/(<head[^>]*>)/i, `$1${tag}`);
    else {
      problems.push(`${file}: no <head>`);
      continue;
    }
    if (next !== html) {
      writeFileSync(file, next);
      changed++;
    }
  }
  if (problems.length) {
    console.error(`Content Security Policy: ${problems.length} problem(s)`);
    for (const p of problems.slice(0, 20)) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(
    CHECK
      ? `Content Security Policy: all ${files.length} pages have an up-to-date policy.`
      : `Content Security Policy: ${changed} of ${files.length} pages updated (supabase: ${supabase ?? "none"}, cms: ${wordpress}).`,
  );
}

main();
