/**
 * Repository paths, the folder mapping between a repository and a Chip Lab project, and which repository files a
 * project may take. Shared by the chip-lab-git Edge Function and the browser (no imports, no Deno or DOM APIs).
 *
 * Chip Lab never runs anything from a repository: files come in as text for the editor, compiler and simulator only.
 * Symbolic links, submodules, binary files, scripts and names that aren't plain paths are skipped and listed.
 */

/** Same limits as a Chip Lab project (migration 18 and project-files.ts). */
export const GIT_LIMITS = {
  maxFiles: 64,
  maxFileChars: 500_000,
  /** Bytes of text in all (project-files.ts MAX_PROJECT_BYTES; the database check, migration 18). Was 1,500,000. */
  maxProjectChars: 1_000_000,
  maxMappings: 20,
  maxCommitChanges: 64,
  maxMessageChars: 2000,
  /** Skipped paths listed back to the user (the rest are counted). */
  maxSkippedListed: 200,
} as const;

/** One folder pair: repository folder -> project folder. "" is the root; otherwise a folder ending in "/". */
export interface FolderMap {
  repo: string;
  chip: string;
}

export const DEFAULT_MAPPING: FolderMap[] = [{ repo: "", chip: "" }];

/** Text files a hardware project uses. Everything else is skipped (and never executed). */
export const IMPORT_EXTENSIONS = new Set([
  "v", "sv", "vh", "svh", "vlog", "vhd", "vhdl", // HDL
  "md", "txt", // specifications and notes
  "json", "yaml", "yml", "csv", // settings and data
  "xdc", "sdc", "pcf", "lpf", "ucf", "tcl", "f", // constraints and file lists (read as text, never run)
]);

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
/** A project file path (the database's chip_lab_files_ok rule). */
export function isProjectPath(p: unknown): p is string {
  return typeof p === "string" && p.length > 0 && p.length <= 128 && /^[A-Za-z0-9_][A-Za-z0-9_.\-/]{0,127}$/.test(p) && p.split("/").every((s) => SEGMENT.test(s));
}

/** A path inside a repository as GitHub reports it: relative, no "." or ".." parts, no backslashes or control characters. */
export function isRepoPath(p: unknown): p is string {
  if (typeof p !== "string" || p.length === 0 || p.length > 400) return false;
  if (p.startsWith("/") || p.endsWith("/") || p.includes("\\") || p.includes("//") || /[\u0000-\u001f\u007f]/.test(p)) return false;
  return p.split("/").every((s) => s !== "" && s !== "." && s !== "..");
}

const isFolder = (p: string, check: (s: string) => boolean) => p === "" || (p.endsWith("/") && check(p.slice(0, -1)));

/** Checks a mapping; returns why it is refused, or null. */
export function mappingError(mapping: unknown): string | null {
  if (!Array.isArray(mapping) || mapping.length === 0) return "Map at least one folder.";
  if (mapping.length > GIT_LIMITS.maxMappings) return `At most ${GIT_LIMITS.maxMappings} folder pairs.`;
  const list: FolderMap[] = [];
  for (const m of mapping) {
    if (!m || typeof m !== "object") return "Each folder pair needs a repository folder and a project folder.";
    const { repo, chip } = m as Record<string, unknown>;
    if (typeof repo !== "string" || !isFolder(repo, isRepoPath)) return `"${String(repo)}" isn't a repository folder (use "" for the root, or a path ending in /).`;
    if (typeof chip !== "string" || !isFolder(chip, isProjectPath)) return `"${String(chip)}" isn't a project folder (letters, digits, _ . - and /, ending in /).`;
    list.push({ repo, chip });
  }
  // No folder may sit inside another one on either side: every file then has exactly one place on the other side.
  for (let i = 0; i < list.length; i++) {
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      if (list[j].repo.startsWith(list[i].repo)) return `The repository folders "${list[i].repo || "(root)"}" and "${list[j].repo || "(root)"}" overlap.`;
      if (list[j].chip.startsWith(list[i].chip)) return `The project folders "${list[i].chip || "(root)"}" and "${list[j].chip || "(root)"}" overlap.`;
    }
  }
  return null;
}

/** Where a repository file goes in the project, or null when no mapped folder holds it (or the name won't fit). */
export function repoToChip(repoPath: string, mapping: FolderMap[]): string | null {
  for (const m of mapping) {
    if (repoPath.startsWith(m.repo)) {
      const chip = m.chip + repoPath.slice(m.repo.length);
      return isProjectPath(chip) ? chip : null;
    }
  }
  return null;
}

/** Where a project file goes in the repository, or null when it is outside every mapped folder. */
export function chipToRepo(chipPath: string, mapping: FolderMap[]): string | null {
  for (const m of mapping) {
    if (chipPath.startsWith(m.chip)) {
      const repo = m.repo + chipPath.slice(m.chip.length);
      return isRepoPath(repo) ? repo : null;
    }
  }
  return null;
}

export const extOf = (path: string) => {
  const base = path.split("/").pop() ?? path;
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
};

export interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
}

export interface SelectedFile {
  repoPath: string;
  chipPath: string;
  sha: string;
  size: number;
}

export type SkipReason = "outside-mapping" | "symlink" | "submodule" | "type" | "name" | "too-large" | "binary" | "limit";

export const SKIP_LABEL: Record<SkipReason, string> = {
  "outside-mapping": "not in a mapped folder",
  symlink: "symbolic link (never followed)",
  submodule: "submodule (not imported)",
  type: "not a text file type Chip Lab uses",
  name: "name not allowed in a project",
  "too-large": "file too large",
  binary: "not a text file",
  limit: "project file limit reached",
};

export interface Selection {
  files: SelectedFile[];
  skipped: { path: string; reason: SkipReason }[];
  skippedCount: number;
}

/** Picks the repository files that map into the project, within the project limits. */
export function selectFiles(entries: TreeEntry[], mapping: FolderMap[], room = GIT_LIMITS.maxFiles): Selection {
  const files: SelectedFile[] = [];
  const skipped: Selection["skipped"] = [];
  let skippedCount = 0;
  let total = 0;
  const skip = (path: string, reason: SkipReason) => {
    skippedCount++;
    if (skipped.length < GIT_LIMITS.maxSkippedListed) skipped.push({ path, reason });
  };
  const sorted = [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const e of sorted) {
    if (e.type === "tree") continue;
    if (!isRepoPath(e.path)) {
      skip(String(e.path).slice(0, 200), "name");
      continue;
    }
    const chip = repoToChip(e.path, mapping);
    const inMapping = mapping.some((m) => e.path.startsWith(m.repo));
    if (!inMapping) {
      skip(e.path, "outside-mapping");
      continue;
    }
    if (e.mode === "120000") {
      skip(e.path, "symlink");
      continue;
    }
    if (e.type === "commit" || e.mode === "160000") {
      skip(e.path, "submodule");
      continue;
    }
    if (e.type !== "blob" || !/^[0-9a-f]{40}$/.test(e.sha)) {
      skip(e.path, "type");
      continue;
    }
    if (!IMPORT_EXTENSIONS.has(extOf(e.path))) {
      skip(e.path, "type");
      continue;
    }
    if (!chip) {
      skip(e.path, "name");
      continue;
    }
    const size = e.size ?? 0;
    if (size > GIT_LIMITS.maxFileChars) {
      skip(e.path, "too-large");
      continue;
    }
    if (files.length >= room || total + size > GIT_LIMITS.maxProjectChars) {
      skip(e.path, "limit");
      continue;
    }
    total += size;
    files.push({ repoPath: e.path, chipPath: chip, sha: e.sha, size });
  }
  return { files, skipped, skippedCount };
}

/** A branch name GitHub and Git both accept (a safe subset of git check-ref-format). */
export function isBranchName(name: unknown): name is string {
  if (typeof name !== "string" || name.length === 0 || name.length > 100) return false;
  if (!/^[A-Za-z0-9._/-]+$/.test(name)) return false;
  if (name.startsWith("/") || name.endsWith("/") || name.endsWith(".") || name.includes("..") || name.includes("//") || name === "HEAD") return false;
  return name.split("/").every((s) => s !== "" && !s.startsWith(".") && !s.startsWith("-") && !s.endsWith(".lock"));
}

export const isSha = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{40}$/.test(s);

/** A text file: valid UTF-8 without NUL bytes. Returns the text, or null for anything else. */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
