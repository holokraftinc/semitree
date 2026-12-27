/**
 * Writes the list of a channel's newest release, which installed apps ask for (src-tauri/src/release.rs), from what release.mjs
 * wrote on the Apple silicon and the Intel Mac. It goes to public/downloads/chip-lab-mac/<channel>/latest.json in a pull request of its
 * own, after the packages are at the address given here. Publishes nothing.
 *
 *   node desktop/release-list.mjs <address of the packages' folder> <notes.md> <apple-silicon.json> <intel.json>
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

export function releaseList(base, notes, builds, now = new Date()) {
  const [a, b] = builds;
  if (builds.length !== 2 || new Set(builds.map((r) => r.target)).size !== 2) throw new Error("one build for Apple silicon and one for Intel are needed");
  if (a.version !== b.version || a.channel !== b.channel || a.build !== b.build) throw new Error("the two builds aren't of the same version, channel and build number");
  if (!["beta", "stable"].includes(a.channel)) throw new Error("a test build can't be released");
  if (!builds.every((r) => r.notarized && r.signed === "Developer ID")) throw new Error("both builds must be signed and notarized");
  if (!builds.every((r) => r.update?.signature)) throw new Error("both builds need a signed package for updates");
  if (!/^https:\/\/\S+[^/]$/.test(base)) throw new Error("the address must start with https:// and not end with /");
  return {
    version: a.version,
    notes: notes.trim(),
    pub_date: now.toISOString(),
    platforms: Object.fromEntries(builds.map((r) => [r.target, { url: `${base}/${r.update.file}`, signature: r.update.signature }])),
    // For the download page. The updater doesn't read it.
    installers: Object.fromEntries(builds.map((r) => [r.chip, { url: `${base}/${r.installer.file}`, bytes: r.installer.bytes, sha256: r.installer.sha256 }])),
    build: a.build,
    minimumSystem: a.minimumSystem,
  };
}

if (process.argv[1] && basename(process.argv[1]) === "release-list.mjs") {
  const [base, notes, ...files] = process.argv.slice(2);
  if (files.length !== 2 || !existsSync(notes)) {
    console.error("usage: node desktop/release-list.mjs <address> <notes.md> <apple-silicon.json> <intel.json>");
    process.exit(1);
  }
  writeFileSync("latest.json", `${JSON.stringify(releaseList(base, readFileSync(notes, "utf8"), files.map((f) => JSON.parse(readFileSync(f, "utf8")))), null, 2)}\n`);
  console.log("latest.json");
}
