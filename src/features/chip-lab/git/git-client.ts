/**
 * The browser's side of Chip Lab's GitHub link: every call goes to the chip-lab-git Edge Function with the
 * student's Supabase session. The browser never sees a GitHub token; GitHub's answers come back trimmed to what the
 * page shows.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { FolderMap } from "../../../../supabase/functions/_shared/git/paths.ts";

export type { FolderMap };

type Client = SupabaseClient<Database>;

export interface GitLink {
  repo: string;
  repoId: number;
  installationId: number;
  private: boolean;
  branch: string;
  defaultBranch: string;
  baseCommit: string | null;
  baseBlobs: Record<string, string>;
  mapping: FolderMap[];
  status: "active" | "revoked";
  syncedAt: string | null;
}

export interface GitStatus {
  configured: boolean;
  connected: boolean;
  login: string | null;
  installUrl: string | null;
  manageUrl: string;
  installations: { id: number; account: string; type: string; selection: string; status: string; repoCount: number }[];
  link: GitLink | null;
}

export interface RepoInfo {
  installationId: number;
  id: number;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  sizeKb: number;
  description: string;
  archived: boolean;
}

export interface RemoteFile {
  repoPath: string;
  chipPath: string;
  sha: string;
  size: number;
  text: string | null;
}

export interface FetchResult {
  commit: string;
  branch: string;
  files: RemoteFile[];
  skipped: { path: string; reason: string }[];
  skippedCount: number;
}

export interface CommitSummary {
  sha: string;
  message: string;
  author: string;
  login: string | null;
  date: string | null;
  url: string;
}

export interface CommitDetail extends CommitSummary {
  parents: string[];
  additions: number | null;
  deletions: number | null;
  files: { path: string; chipPath: string | null; status: string; additions: number; deletions: number; patch: string; patchCut: boolean }[];
  filesCut: boolean;
}

export type GitResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number; detail: Record<string, unknown> };

/** Calls one action of the chip-lab-git function. */
export async function gitCall<T>(db: Client, action: string, body: Record<string, unknown> = {}): Promise<GitResult<T>> {
  try {
    const { data, error } = await db.functions.invoke("chip-lab-git", { body: { action, ...body } });
    if (!error) return { ok: true, data: data as T };
    const ctx = (error as { context?: Response }).context;
    const status = ctx && typeof ctx.status === "number" ? ctx.status : 0;
    const json = ctx && typeof ctx.json === "function" ? ((await ctx.json().catch(() => null)) as Record<string, unknown> | null) : null;
    return { ok: false, error: typeof json?.error === "string" ? json.error : status ? "unavailable" : "offline", status, detail: json ?? {} };
  } catch {
    return { ok: false, error: "offline", status: 0, detail: {} };
  }
}

/** What to tell the student for each error code (never GitHub's own text). */
export function gitErrorText(error: string, detail: Record<string, unknown> = {}): string {
  switch (error) {
    case "sign_in_required":
      return "Your session has ended. Sign in again to use source control.";
    case "not_configured":
      return "Source control isn't set up on this site yet.";
    case "not_connected":
      return "Connect your GitHub account first.";
    case "no_access":
      return "You don't have access to that repository through the Semitree GitHub app. Choose repositories on GitHub, then reconnect.";
    case "not_found":
      return detail.reason === "no_link" ? "This design isn't linked to a repository." : "That wasn't found on GitHub (the branch, commit or repository may have been removed).";
    case "installation_revoked":
      return "GitHub no longer allows access: the app was removed or suspended, or this repository was taken out of it. Reconnect, or choose the repository again on GitHub.";
    case "link_revoked":
      return "Access to this repository was withdrawn on GitHub. Reconnect, or choose the repository again on GitHub, to use it.";
    case "github_unauthorized":
      return "GitHub refused the site's app credentials. Try again later; if it keeps happening, the site's GitHub app needs attention.";
    case "github_rate_limited":
      return `GitHub is limiting requests right now. Try again in ${Number(detail.retryAfter) || 60} seconds.`;
    case "github_unavailable":
      return "GitHub didn't answer. Check your connection and try again.";
    case "rate_limited":
      return "Too many source-control actions in the last hour. Try again later.";
    case "remote_moved":
      return "The branch has new commits on GitHub. Pull first, then commit again. Nothing was pushed, and your changes are untouched.";
    case "conflict":
      return detail.reason === "remote_file"
        ? `${String(detail.path)} exists in the repository but isn't part of this design (Chip Lab skipped it), so it wasn't overwritten. Rename the design's file, or leave it out of the commit.`
        : "GitHub reported a conflict. Pull, then try again.";
    case "branch_exists":
      return "A branch with that name already exists.";
    case "branch_protected":
      return "This branch is protected on GitHub, so it can't be pushed to directly. Create a new branch and commit there.";
    case "repo_too_large":
      return "The repository is too large to read in one go. Map only the folders you need (for example src/ and tb/).";
    case "bad_request":
      return typeof detail.reason === "string" && detail.reason.length > 12 ? detail.reason : "That request wasn't valid.";
    case "offline":
      return "Couldn't reach Semitree. Check your connection and try again.";
    default:
      return "Source control isn't available right now. Try again later.";
  }
}

/** The design's link, read straight from the database (Row Level Security: own rows only). No GitHub call. */
export async function readLink(db: Client, designId: string): Promise<GitLink | null> {
  const { data, error } = await db
    .from("chip_lab_repo_links")
    .select("repo_full_name, repo_id, installation_id, private, branch, default_branch, base_commit, base_blobs, mapping, status, synced_at")
    .eq("design_id", designId)
    .maybeSingle();
  if (error || !data) return null;
  const r = data as Record<string, unknown>;
  return {
    repo: r.repo_full_name as string,
    repoId: Number(r.repo_id),
    installationId: Number(r.installation_id),
    private: !!r.private,
    branch: r.branch as string,
    defaultBranch: r.default_branch as string,
    baseCommit: (r.base_commit as string | null) ?? null,
    baseBlobs: (r.base_blobs as Record<string, string>) ?? {},
    mapping: (r.mapping as FolderMap[]) ?? [{ repo: "", chip: "" }],
    status: r.status as "active" | "revoked",
    syncedAt: (r.synced_at as string | null) ?? null,
  };
}

export async function unlinkRepo(db: Client, designId: string) {
  return db.rpc("chip_lab_unlink_repo", { p_design_id: designId });
}

export async function forgetGitHub(db: Client) {
  return db.rpc("chip_lab_forget_github");
}
