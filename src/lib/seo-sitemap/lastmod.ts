/**
 * Accurate `lastmod` values for the sitemap, taken from git history at build
 * time: the date of the most recent commit that touched the files a page is
 * built from (its route folder and the content/data files it reads).
 *
 * No date is ever made up. When git history isn't available (not a checkout,
 * git missing, or a shallow clone whose single commit would stamp every page
 * with the same date), this returns undefined and the sitemap omits lastmod.
 * The deploy workflow checks out full history (fetch-depth: 0) so it works on
 * the live build.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
let historyAvailable: boolean | null = null;
const cache = new Map<string, string | undefined>();

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

function hasHistory(): boolean {
  if (historyAvailable !== null) return historyAvailable;
  try {
    historyAvailable = git(["rev-parse", "--is-shallow-repository"]) === "false";
  } catch {
    historyAvailable = false;
  }
  return historyAvailable;
}

/**
 * Last commit date (ISO 8601) of any of `sources` (repo-relative files or
 * folders). Sources that don't exist are ignored; if none exist, undefined.
 */
export function lastModifiedFromGit(sources: string[]): string | undefined {
  if (!hasHistory()) return undefined;
  const existing = [...new Set(sources)].filter((s) => fs.existsSync(path.join(ROOT, s))).sort();
  if (!existing.length) return undefined;
  const key = existing.join("|");
  if (cache.has(key)) return cache.get(key);
  let value: string | undefined;
  try {
    value = git(["log", "-1", "--format=%cI", "--", ...existing.map((s) => `:(literal)${s}`)]) || undefined;
  } catch {
    value = undefined;
  }
  cache.set(key, value);
  return value;
}

/** The later of two ISO dates (either may be missing). */
export function latest(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(a) >= Date.parse(b) ? a : b;
}
