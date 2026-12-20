/**
 * What changed, and how a pull combines the repository with the design, worked out in the browser.
 *
 * The design remembers the commit it was last in step with (the link's base commit) and the Git blob id of every
 * repository file it holds at that commit (base blobs). Hashing the design's files the way Git does then tells
 *   - local changes (design vs base): what a commit would send;
 *   - remote changes (branch head vs base): what a pull brings;
 * without downloading anything that hasn't changed. A pull is a three-way merge per file. Where both sides changed a
 * file and the edits can't be combined line by line, the file is a conflict for the student to resolve: nothing is
 * overwritten on either side without them choosing.
 */
import { gitBlobSha } from "../../../../supabase/functions/_shared/git/crypto.ts";
import { chipToRepo, repoToChip, type FolderMap } from "../../../../supabase/functions/_shared/git/paths.ts";
import { merge3 } from "./merge";
import type { FetchResult } from "./git-client";

export interface LocalChange {
  chipPath: string;
  repoPath: string;
  kind: "added" | "modified" | "deleted";
  baseSha: string | null;
}

export interface LocalState {
  changes: LocalChange[];
  /** Design files outside every mapped folder (never committed). */
  untracked: string[];
}

/** Design files that differ from the base commit. */
export async function localChanges(files: Record<string, string>, baseBlobs: Record<string, string>, mapping: FolderMap[]): Promise<LocalState> {
  const changes: LocalChange[] = [];
  const untracked: string[] = [];
  const seen = new Set<string>();
  for (const chipPath of Object.keys(files).sort()) {
    const repoPath = chipToRepo(chipPath, mapping);
    if (!repoPath) {
      untracked.push(chipPath);
      continue;
    }
    seen.add(repoPath);
    const base = baseBlobs[repoPath] ?? null;
    if (!base) changes.push({ chipPath, repoPath, kind: "added", baseSha: null });
    else if ((await gitBlobSha(files[chipPath])) !== base) changes.push({ chipPath, repoPath, kind: "modified", baseSha: base });
  }
  for (const [repoPath, sha] of Object.entries(baseBlobs)) {
    if (seen.has(repoPath)) continue;
    const chipPath = repoToChip(repoPath, mapping);
    if (chipPath) changes.push({ chipPath, repoPath, kind: "deleted", baseSha: sha });
  }
  changes.sort((a, b) => (a.chipPath < b.chipPath ? -1 : 1));
  return { changes, untracked };
}

export type ConflictKind = "both-changed" | "both-added" | "changed-here-deleted-there" | "deleted-here-changed-there";

export interface PullConflict {
  chipPath: string;
  repoPath: string;
  kind: ConflictKind;
  mine: string | null;
  theirs: string | null;
  /** The line-by-line merge with conflict markers (both-changed and both-added only). */
  merged: string | null;
  conflicts: number;
}

export interface PullPlan {
  commit: string;
  /** The design's files after the pull, with each conflicted file still as it is in the design. */
  files: Record<string, string>;
  updated: string[];
  added: string[];
  removed: string[];
  merged: string[];
  conflicts: PullConflict[];
  /** Repository paths at this commit that map into the design, and where each goes. */
  repoPaths: string[];
  repoChip: Record<string, string>;
}

/**
 * Plans a pull of `remote` (the branch head's mapped files) into `files`. `blobs` fetches merge-base contents by
 * blob id, only for files both sides changed.
 */
export async function planPull(
  files: Record<string, string>,
  baseBlobs: Record<string, string>,
  mapping: FolderMap[],
  remote: FetchResult,
  blobs: (shas: string[]) => Promise<Record<string, string | null>>,
  theirsLabel: string,
): Promise<PullPlan> {
  const local = new Map<string, { chipPath: string; text: string; sha: string }>();
  const shaText = new Map<string, string>();
  for (const [chipPath, text] of Object.entries(files)) {
    const repoPath = chipToRepo(chipPath, mapping);
    const sha = await gitBlobSha(text);
    shaText.set(sha, text);
    if (repoPath) local.set(repoPath, { chipPath, text, sha });
  }
  const theirs = new Map<string, { chipPath: string; text: string; sha: string }>();
  for (const f of remote.files) {
    const text = f.text ?? shaText.get(f.sha);
    if (text === undefined) continue; // not sent and not here: can't happen unless the browser's copy changed meanwhile
    theirs.set(f.repoPath, { chipPath: f.chipPath, text, sha: f.sha });
  }
  // Files the repository has but Chip Lab skipped are unknown, not deleted.
  const skipped = new Set(remote.skipped.map((s) => s.path));
  const base = new Map(Object.entries(baseBlobs).filter(([p]) => repoToChip(p, mapping)));

  const out = { ...files };
  const plan: PullPlan = { commit: remote.commit, files: out, updated: [], added: [], removed: [], merged: [], conflicts: [], repoPaths: [], repoChip: {} };
  const needBase: string[] = [];
  const pending: { repoPath: string; l: { chipPath: string; text: string }; r: { chipPath: string; text: string }; b: string | null }[] = [];

  for (const repoPath of [...new Set([...local.keys(), ...theirs.keys(), ...base.keys()])].sort()) {
    const B = base.get(repoPath) ?? null;
    const L = local.get(repoPath) ?? null;
    const R = theirs.get(repoPath) ?? null;
    if (!R && skipped.has(repoPath)) continue;
    if ((L?.sha ?? null) === (R?.sha ?? null)) continue;
    if ((L?.sha ?? null) === B) {
      // Unchanged here: take the repository's version.
      if (R) {
        if (L && L.chipPath !== R.chipPath) delete out[L.chipPath];
        (L ? plan.updated : plan.added).push(R.chipPath);
        out[R.chipPath] = R.text;
      } else if (L) {
        delete out[L.chipPath];
        plan.removed.push(L.chipPath);
      }
      continue;
    }
    if ((R?.sha ?? null) === B) continue; // unchanged there: keep the design's version
    if (L && R) {
      if (B) needBase.push(B);
      pending.push({ repoPath, l: L, r: R, b: B });
      continue;
    }
    plan.conflicts.push({
      chipPath: (L ?? R)!.chipPath,
      repoPath,
      kind: L ? "changed-here-deleted-there" : "deleted-here-changed-there",
      mine: L?.text ?? null,
      theirs: R?.text ?? null,
      merged: null,
      conflicts: 1,
    });
  }

  const baseTexts = needBase.length ? await blobs([...new Set(needBase)]) : {};
  for (const p of pending) {
    const baseText = p.b ? baseTexts[p.b] : "";
    if (baseText === null || baseText === undefined) {
      plan.conflicts.push({ chipPath: p.l.chipPath, repoPath: p.repoPath, kind: "both-changed", mine: p.l.text, theirs: p.r.text, merged: null, conflicts: 1 });
      continue;
    }
    const m = merge3(baseText, p.l.text, p.r.text, theirsLabel);
    if (m.conflicts === 0) {
      out[p.l.chipPath] = m.text;
      plan.merged.push(p.l.chipPath);
    } else {
      plan.conflicts.push({ chipPath: p.l.chipPath, repoPath: p.repoPath, kind: p.b ? "both-changed" : "both-added", mine: p.l.text, theirs: p.r.text, merged: m.text, conflicts: m.conflicts });
    }
  }
  plan.repoPaths = [...theirs.keys()];
  for (const [p, t] of theirs) plan.repoChip[p] = t.chipPath;
  return plan;
}

/** How the student resolved one conflict: keep the design's file, take the repository's, or a merged text. */
export type Resolution = { kind: "mine" } | { kind: "theirs" } | { kind: "text"; text: string };

/** The design's files once every conflict has a resolution. */
export function applyResolutions(plan: PullPlan, resolutions: Record<string, Resolution>): Record<string, string> {
  const out = { ...plan.files };
  for (const c of plan.conflicts) {
    const r = resolutions[c.chipPath];
    if (!r) throw new Error(`No resolution for ${c.chipPath}`);
    const text = r.kind === "mine" ? c.mine : r.kind === "theirs" ? c.theirs : r.text;
    if (text === null) delete out[c.chipPath];
    else out[c.chipPath] = text;
  }
  return out;
}
