/**
 * The chip-lab-git request handler, with its outside world passed in (so it is unit tested without Deno, GitHub or
 * a Supabase project: handler.test.ts). index.ts wires it to Deno.serve, Supabase Auth and the database.
 *
 * Chip Lab acts as a GitHub App with the least it needs: repository contents (read, and write only for actions that
 * change GitHub) and metadata (read).
 *
 *   - No GitHub token is stored, returned, logged or put in a URL. For each request the function signs a short-lived
 *     App token with the App's private key (an Edge Function secret) and trades it for an installation token limited
 *     to the one repository and the permission the action needs. It is dropped when the request ends.
 *   - Connecting: the student signs in to GitHub (the App's OAuth). The callback trades the code for a user token,
 *     reads who they are, which installations of the App they can access and which repositories in each, stores only
 *     those ids, then revokes the user token. A repository is offered and linked only if it is in that list, so a
 *     private repository is reachable only after its owner installed the App on it and the student can access it.
 *   - Every action checks the caller's Supabase session, that the design is theirs, the rate limit, and writes an
 *     audit row. Repository files are read as text only; nothing from a repository is ever run.
 *   - GitHub webhooks (signed with the webhook secret) revoke links when an installation is deleted or suspended, a
 *     repository is removed from it, or the user revokes the App.
 */
import { appJwt, b64url, fromB64, signState, verifyState, verifyWebhook } from "./crypto.ts";
import { GitError, githubClient, type FetchLike, type GitHubClient } from "./github.ts";
import {
  GIT_LIMITS,
  chipToRepo,
  decodeText,
  isBranchName,
  isSha,
  mappingError,
  repoToChip,
  selectFiles,
  type FolderMap,
  type TreeEntry,
} from "./paths.ts";

export interface GitConfig {
  appId: string;
  appSlug: string;
  privateKey: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string;
  stateSecret: string;
  /** https://api.github.com (a test server in tests). */
  apiUrl: string;
  /** https://github.com (a test server in tests). */
  webUrl: string;
  /** This function's /callback URL, as set in the GitHub App. */
  callbackUrl: string;
  allowedOrigins: string[];
}

export interface GitDeps {
  config: GitConfig;
  fetch: FetchLike;
  now(): number;
  /** Verifies the Supabase access token; returns the user id or null. */
  userIdFor(token: string): Promise<string | null>;
  /** Calls a service-role database function (migration 21) with named arguments. */
  rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T>;
}

interface Installation {
  installation_id: number;
  account_login: string;
  account_type: "User" | "Organization";
  repository_selection: "all" | "selected";
  repo_ids: number[];
  status: "active" | "revoked" | "suspended";
}

export interface LinkRow {
  design_id: string;
  installation_id: number;
  repo_id: number;
  repo_full_name: string;
  private: boolean;
  default_branch: string;
  branch: string;
  base_commit: string | null;
  base_blobs: Record<string, string>;
  mapping: FolderMap[];
  status: "active" | "revoked";
  synced_at: string | null;
}

interface Context {
  account: { github_user_id: number; login: string } | null;
  installations: Installation[];
  design: boolean;
  link: LinkRow | null;
}

export function configFrom(env: (k: string) => string | undefined): GitConfig {
  const origins = (env("ALLOWED_ORIGINS") ?? "https://semitree.in,https://www.semitree.in").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    appId: env("GITHUB_APP_ID") ?? "",
    appSlug: env("GITHUB_APP_SLUG") ?? "",
    privateKey: env("GITHUB_APP_PRIVATE_KEY") ?? "",
    clientId: env("GITHUB_APP_CLIENT_ID") ?? "",
    clientSecret: env("GITHUB_APP_CLIENT_SECRET") ?? "",
    webhookSecret: env("GITHUB_WEBHOOK_SECRET") ?? "",
    stateSecret: env("CHIP_LAB_GIT_STATE_SECRET") ?? "",
    apiUrl: env("GITHUB_API_URL") ?? "https://api.github.com",
    webUrl: env("GITHUB_WEB_URL") ?? "https://github.com",
    callbackUrl: env("CHIP_LAB_GIT_CALLBACK_URL") ?? `${(env("SUPABASE_URL") ?? "").replace(/\/+$/, "")}/functions/v1/chip-lab-git/callback`,
    allowedOrigins: origins,
  };
}

const isConfigured = (c: GitConfig) => !!(c.appId && c.appSlug && c.privateKey && c.clientId && c.clientSecret && c.stateSecret && c.callbackUrl && c.stateSecret.length >= 32);

const MAX_BODY = 2_600_000;
const STATE_TTL_SEC = 600;
const ACTIONS = new Set(["status", "connect-start", "repos", "link", "set-mapping", "fetch", "blobs", "synced", "branches", "create-branch", "switch-branch", "remote-status", "commit", "history", "commit-detail"]);
/** The database's rate-limit groups (chip_lab_git_rate_ok). */
const RATE_NAME: Record<string, string> = { synced: "pull-done", "set-mapping": "link" };

function cors(origin: string | null, allowed: string[]): Record<string, string> {
  const ok = origin && allowed.includes(origin) ? origin : (allowed[0] ?? "");
  return {
    "access-control-allow-origin": ok,
    "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    vary: "origin",
  };
}

const enc = encodeURIComponent;
const repoPath = (full: string) => full.split("/").map(enc).join("/");
const refPath = (branch: string) => branch.split("/").map(enc).join("/");

/** Runs fn over items with at most `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

export async function handleGit(req: Request, deps: GitDeps): Promise<Response> {
  const url = new URL(req.url);
  if (url.pathname.endsWith("/callback")) return handleCallback(url, deps);
  if (url.pathname.endsWith("/webhook")) return handleWebhook(req, deps);

  const origin = req.headers.get("origin");
  const h = { ...cors(origin, deps.config.allowedOrigins), "content-type": "application/json", "cache-control": "no-store" };
  const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: h });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  if (origin && !deps.config.allowedOrigins.includes(origin)) return reply(403, { error: "origin_not_allowed" });

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const userId = token ? await deps.userIdFor(token) : null;
  if (!userId) return reply(401, { error: "sign_in_required" });

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return reply(413, { error: "bad_request", reason: "too_large" });
  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return reply(413, { error: "bad_request", reason: "too_large" });
    body = JSON.parse(text || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return reply(400, { error: "bad_request" });
  }
  const action = String(body.action ?? "");
  if (!ACTIONS.has(action)) return reply(400, { error: "bad_request", reason: "unknown_action" });
  const designId = typeof body.designId === "string" && /^[0-9a-f-]{36}$/i.test(body.designId) ? body.designId : null;

  if (action !== "status" && !isConfigured(deps.config)) return reply(503, { error: "not_configured" });

  const audit = { repo: null as string | null, ref: null as string | null, commit: null as string | null, detail: null as string | null };
  try {
    if (action !== "status") {
      const ok = await deps.rpc<boolean>("chip_lab_git_rate_ok", { p_user: userId, p_action: RATE_NAME[action] ?? action });
      if (!ok) throw new GitError("rate_limited", 429);
    }
    const ctx = await deps.rpc<Context>("chip_lab_git_context", { p_user: userId, p_design: designId });
    const run = new Actions(deps, userId, ctx, designId, audit);
    const out = await run.dispatch(action, body);
    if (action !== "status") await log(deps, userId, designId, action, audit, true);
    return reply(200, out);
  } catch (e) {
    if (e instanceof GitError) {
      if (action !== "status" && e.code !== "rate_limited") await log(deps, userId, designId, action, { ...audit, detail: e.code }, false);
      const retry: Record<string, string> = e.code === "github_rate_limited" || e.code === "rate_limited" ? { "retry-after": String(e.extra.retryAfter ?? 60) } : {};
      return new Response(JSON.stringify({ error: e.code, ...e.extra }), { status: e.status, headers: { ...h, ...retry } });
    }
    // Never log the error object itself: keep server logs free of anything a request carried.
    console.error("chip-lab-git: unexpected failure in", action, e instanceof Error ? e.name : typeof e);
    await log(deps, userId, designId, action, { ...audit, detail: "internal" }, false);
    return reply(500, { error: "internal" });
  }
}

async function log(deps: GitDeps, user: string, design: string | null, action: string, a: { repo: string | null; ref: string | null; commit: string | null; detail: string | null }, ok: boolean) {
  try {
    await deps.rpc("chip_lab_git_log", { p_user: user, p_design: design, p_action: action, p_repo: a.repo, p_ref: a.ref, p_commit: a.commit, p_ok: ok, p_detail: a.detail });
  } catch {
    /* the action's result stands even if its audit row could not be written */
  }
}

class Actions {
  private gh: GitHubClient;
  constructor(
    private deps: GitDeps,
    private user: string,
    private ctx: Context,
    private designId: string | null,
    private audit: { repo: string | null; ref: string | null; commit: string | null; detail: string | null },
  ) {
    this.gh = githubClient(deps.fetch, deps.config.apiUrl);
  }

  dispatch(action: string, b: Record<string, unknown>): Promise<Record<string, unknown>> {
    switch (action) {
      case "status":
        return this.status();
      case "connect-start":
        return this.connectStart(b);
      case "repos":
        return this.repos();
      case "link":
        return this.link(b);
      case "set-mapping":
        return this.setMapping(b);
      case "fetch":
        return this.fetchFiles(b);
      case "blobs":
        return this.blobs(b);
      case "synced":
        return this.synced(b);
      case "branches":
        return this.branches();
      case "create-branch":
        return this.createBranch(b);
      case "switch-branch":
        return this.switchBranch(b);
      case "remote-status":
        return this.remoteStatus();
      case "commit":
        return this.commit(b);
      case "history":
        return this.history(b);
      case "commit-detail":
        return this.commitDetail(b);
    }
    throw new GitError("bad_request", 400);
  }

  // -------------------------------------------------------------- tokens

  private nowSec() {
    return Math.floor(this.deps.now() / 1000);
  }

  /** A short-lived installation token for one installation, limited to `repoId` when given. Never stored. */
  private async installationToken(installationId: number, repoId: number | null, write: boolean): Promise<string> {
    const { config } = this.deps;
    const jwt = await appJwt(config.appId, config.privateKey, this.nowSec());
    const permissions: Record<string, string> = repoId === null ? { metadata: "read" } : { metadata: "read", contents: write ? "write" : "read" };
    try {
      const r = await this.gh.call<{ token: string }>("POST", `/app/installations/${installationId}/access_tokens`, `Bearer ${jwt}`, {
        ...(repoId !== null ? { repository_ids: [repoId] } : {}),
        permissions,
      });
      if (!r || typeof r.token !== "string") throw new GitError("github_unavailable", 502);
      return r.token;
    } catch (e) {
      if (e instanceof GitError && (e.code === "not_found" || e.code === "no_access")) {
        // 404: the App was uninstalled; 403: suspended, or the repository was removed from it.
        if (repoId === null || e.code === "not_found") await this.deps.rpc("chip_lab_git_set_installation", { p_installation: installationId, p_status: e.code === "not_found" ? "revoked" : "suspended" });
        else await this.deps.rpc("chip_lab_git_repos_removed", { p_installation: installationId, p_repo_ids: [repoId] });
        throw new GitError("installation_revoked", 410);
      }
      if (e instanceof GitError && e.code === "invalid") {
        // 422: the repository is no longer part of the installation.
        if (repoId !== null) await this.deps.rpc("chip_lab_git_repos_removed", { p_installation: installationId, p_repo_ids: [repoId] });
        throw new GitError("installation_revoked", 410);
      }
      throw e;
    }
  }

  /** The design's active link and an installation token for its repository. */
  private async linked(write: boolean): Promise<{ link: LinkRow; auth: string; full: string }> {
    const { link } = this.ctx;
    if (!this.designId || !this.ctx.design) throw new GitError("not_found", 404);
    if (!link) throw new GitError("not_found", 404, { reason: "no_link" });
    this.audit.repo = link.repo_full_name;
    this.audit.ref = link.branch;
    if (link.status !== "active") throw new GitError("link_revoked", 410);
    const inst = this.ctx.installations.find((i) => i.installation_id === link.installation_id);
    if (!inst || inst.status !== "active" || !inst.repo_ids.map(Number).includes(Number(link.repo_id))) throw new GitError("link_revoked", 410);
    const token = await this.installationToken(link.installation_id, link.repo_id, write);
    return { link, auth: `Bearer ${token}`, full: link.repo_full_name };
  }

  // -------------------------------------------------------------- connect

  private async status() {
    const c = this.ctx;
    const l = c.link;
    return {
      configured: isConfigured(this.deps.config),
      connected: !!c.account,
      login: c.account?.login ?? null,
      installUrl: this.deps.config.appSlug ? `${this.deps.config.webUrl}/apps/${enc(this.deps.config.appSlug)}/installations/new` : null,
      manageUrl: `${this.deps.config.webUrl}/settings/installations`,
      installations: c.installations.map((i) => ({ id: i.installation_id, account: i.account_login, type: i.account_type, selection: i.repository_selection, status: i.status, repoCount: i.repo_ids.length })),
      link:
        l && c.design
          ? {
              repo: l.repo_full_name,
              repoId: l.repo_id,
              installationId: l.installation_id,
              private: l.private,
              branch: l.branch,
              defaultBranch: l.default_branch,
              baseCommit: l.base_commit,
              baseBlobs: l.base_blobs,
              mapping: l.mapping,
              status: l.status,
              syncedAt: l.synced_at,
            }
          : null,
    };
  }

  private async connectStart(b: Record<string, unknown>) {
    const { config } = this.deps;
    const origin = typeof b.origin === "string" && config.allowedOrigins.includes(b.origin) ? b.origin : config.allowedOrigins[0];
    const ret = typeof b.returnPath === "string" && /^\/chip-lab\/[A-Za-z0-9_\-/]*(\?[A-Za-z0-9_=&-]{0,200})?$/.test(b.returnPath) ? b.returnPath : "/chip-lab/";
    const nonce = b64url(crypto.getRandomValues(new Uint8Array(12)));
    const state = await signState(config.stateSecret, { u: this.user, o: origin, r: ret, n: nonce, exp: this.nowSec() + STATE_TTL_SEC });
    const q = (p: Record<string, string>) => new URLSearchParams(p).toString();
    return {
      authorizeUrl: `${config.webUrl}/login/oauth/authorize?${q({ client_id: config.clientId, redirect_uri: config.callbackUrl, state })}`,
      installUrl: `${config.webUrl}/apps/${enc(config.appSlug)}/installations/new?${q({ state })}`,
    };
  }

  // -------------------------------------------------------------- repositories

  private async repos() {
    if (!this.ctx.account) throw new GitError("not_connected", 409);
    const out: Record<string, unknown>[] = [];
    let revoked = 0;
    for (const inst of this.ctx.installations.filter((i) => i.status === "active")) {
      let token: string;
      try {
        token = await this.installationToken(inst.installation_id, null, false);
      } catch (e) {
        if (e instanceof GitError && e.code === "installation_revoked") {
          revoked++;
          continue;
        }
        throw e;
      }
      const allowed = new Set(inst.repo_ids.map(Number));
      for (let page = 1; page <= 10; page++) {
        const r = await this.gh.call<{ repositories: { id: number; full_name: string; private: boolean; default_branch: string; size: number; description: string | null; archived: boolean }[] }>(
          "GET",
          `/installation/repositories?per_page=100&page=${page}`,
          `Bearer ${token}`,
        );
        for (const repo of r.repositories ?? []) {
          // Only repositories this GitHub user proved access to when connecting.
          if (!allowed.has(repo.id)) continue;
          out.push({ installationId: inst.installation_id, id: repo.id, fullName: repo.full_name, private: repo.private, defaultBranch: repo.default_branch, sizeKb: repo.size, description: (repo.description ?? "").slice(0, 200), archived: !!repo.archived });
        }
        if ((r.repositories ?? []).length < 100) break;
      }
    }
    return { repos: out, revokedInstallations: revoked };
  }

  private async link(b: Record<string, unknown>) {
    if (!this.ctx.account) throw new GitError("not_connected", 409);
    if (!this.designId || !this.ctx.design) throw new GitError("not_found", 404);
    const installationId = Number(b.installationId);
    const repoId = Number(b.repoId);
    const mapping = (b.mapping ?? [{ repo: "", chip: "" }]) as FolderMap[];
    const bad = mappingError(mapping);
    if (bad) throw new GitError("bad_request", 400, { reason: bad });
    const inst = this.ctx.installations.find((i) => i.installation_id === installationId);
    // A repository is reachable only when this GitHub user proved access to it through an active installation.
    if (!inst || inst.status !== "active" || !inst.repo_ids.map(Number).includes(repoId)) throw new GitError("no_access", 403);
    const token = await this.installationToken(installationId, repoId, false);
    const repo = await this.gh.call<{ id: number; full_name: string; private: boolean; default_branch: string }>("GET", `/repositories/${repoId}`, `Bearer ${token}`);
    if (repo.id !== repoId) throw new GitError("no_access", 403);
    this.audit.repo = repo.full_name;
    const branch = typeof b.branch === "string" && b.branch ? b.branch : repo.default_branch;
    if (!isBranchName(branch)) throw new GitError("bad_request", 400, { reason: "branch" });
    await this.gh.call("GET", `/repos/${repoPath(repo.full_name)}/branches/${enc(branch)}`, `Bearer ${token}`);
    this.audit.ref = branch;
    await this.deps.rpc("chip_lab_git_save_link", {
      p_user: this.user,
      p_design: this.designId,
      p_link: { installation_id: installationId, repo_id: repoId, repo_full_name: repo.full_name, private: repo.private, default_branch: repo.default_branch, branch, mapping: mapping.map((m) => ({ repo: m.repo, chip: m.chip })) },
    });
    return { linked: true, repo: repo.full_name, private: repo.private, branch, defaultBranch: repo.default_branch };
  }

  private async setMapping(b: Record<string, unknown>) {
    const { link } = await this.linked(false);
    const bad = mappingError(b.mapping);
    if (bad) throw new GitError("bad_request", 400, { reason: bad });
    const mapping = (b.mapping as FolderMap[]).map((m) => ({ repo: m.repo, chip: m.chip }));
    await this.deps.rpc("chip_lab_git_update_link", { p_user: this.user, p_design: link.design_id, p_patch: { mapping } });
    return { mapping };
  }

  // -------------------------------------------------------------- reading

  private async head(full: string, branch: string, auth: string) {
    const r = await this.gh.call<{ commit: { sha: string; commit: { tree: { sha: string } } } }>("GET", `/repos/${repoPath(full)}/branches/${enc(branch)}`, auth);
    return { sha: r.commit.sha, tree: r.commit.commit.tree.sha };
  }

  /** Every file under the mapped folders. A tree too big for one GitHub answer is walked folder by folder. */
  private async tree(full: string, treeSha: string, mapping: FolderMap[], auth: string): Promise<TreeEntry[]> {
    type Tree = { tree: TreeEntry[]; truncated: boolean };
    const r = await this.gh.call<Tree>("GET", `/repos/${repoPath(full)}/git/trees/${treeSha}?recursive=1`, auth);
    if (!r.truncated) return r.tree;
    if (mapping.some((m) => m.repo === "")) throw new GitError("repo_too_large", 413);
    const out: TreeEntry[] = [];
    for (const m of mapping) {
      let sha: string | null = treeSha;
      for (const seg of m.repo.slice(0, -1).split("/")) {
        const t: Tree = await this.gh.call<Tree>("GET", `/repos/${repoPath(full)}/git/trees/${sha}`, auth);
        sha = t.tree.find((e) => e.path === seg && e.type === "tree")?.sha ?? null;
        if (!sha) break;
      }
      if (!sha) continue;
      const sub = await this.gh.call<Tree>("GET", `/repos/${repoPath(full)}/git/trees/${sha}?recursive=1`, auth);
      if (sub.truncated) throw new GitError("repo_too_large", 413);
      for (const e of sub.tree) out.push({ ...e, path: m.repo + e.path });
    }
    return out;
  }

  private async blobText(full: string, sha: string, auth: string): Promise<string | null> {
    const r = await this.gh.call<{ content: string; encoding: string; size: number }>("GET", `/repos/${repoPath(full)}/git/blobs/${sha}`, auth);
    if (r.encoding !== "base64" || r.size > GIT_LIMITS.maxFileChars) return null;
    return decodeText(fromB64(r.content));
  }

  /**
   * Blob ids of the files the design holds from the repository. Only `keep` paths count: a file GitHub has but the
   * design skipped (binary, too large) is not in the base, so it never looks deleted in the design.
   */
  private baseBlobsOf(entries: TreeEntry[], mapping: FolderMap[], keep: Set<string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const f of selectFiles(entries, mapping).files) if (keep.has(f.repoPath)) out[f.repoPath] = f.sha;
    return out;
  }

  /** The files of the branch head under the mapped folders (text sent only for blobs the browser doesn't have). */
  private async fetchFiles(b: Record<string, unknown>) {
    const { link, auth, full } = await this.linked(false);
    const have = new Set(Array.isArray(b.have) ? (b.have as unknown[]).filter(isSha).slice(0, 500) : []);
    const head = await this.head(full, link.branch, auth);
    this.audit.commit = head.sha;
    const entries = await this.tree(full, head.tree, link.mapping, auth);
    const sel = selectFiles(entries, link.mapping);
    const skipped = [...sel.skipped];
    let skippedCount = sel.skippedCount;
    const files = (
      await pool(sel.files, 6, async (f) => {
        if (have.has(f.sha)) return { ...f, text: null as string | null };
        const text = await this.blobText(full, f.sha, auth);
        if (text === null) {
          skippedCount++;
          if (skipped.length < GIT_LIMITS.maxSkippedListed) skipped.push({ path: f.repoPath, reason: "binary" });
          return null;
        }
        return { ...f, text };
      })
    ).filter((f) => f !== null);
    return { commit: head.sha, branch: link.branch, files, skipped, skippedCount };
  }

  /** File contents by blob id (the merge base for a pull), from the linked repository only. */
  private async blobs(b: Record<string, unknown>) {
    const { auth, full } = await this.linked(false);
    const shas = Array.isArray(b.shas) ? [...new Set((b.shas as unknown[]).filter(isSha))].slice(0, GIT_LIMITS.maxFiles) : [];
    const texts = await pool(shas, 6, (s) => this.blobText(full, s, auth).catch(() => null));
    return { blobs: Object.fromEntries(shas.map((s, i) => [s, texts[i]])) };
  }

  /**
   * The browser has brought the design in step with `commit`, holding the repository files `paths`: store that as
   * the new base (blob ids read from GitHub, not taken from the browser).
   */
  private async synced(b: Record<string, unknown>) {
    const { link, auth, full } = await this.linked(false);
    if (!isSha(b.commit)) throw new GitError("bad_request", 400);
    const c = await this.gh.call<{ sha: string; tree: { sha: string } }>("GET", `/repos/${repoPath(full)}/git/commits/${b.commit}`, auth);
    const paths = new Set(Array.isArray(b.paths) ? (b.paths as unknown[]).filter((p): p is string => typeof p === "string").slice(0, GIT_LIMITS.maxFiles) : []);
    const entries = await this.tree(full, c.tree.sha, link.mapping, auth);
    const base_blobs = this.baseBlobsOf(entries, link.mapping, paths);
    this.audit.commit = c.sha;
    this.audit.detail = link.base_commit ? "pull" : "import";
    await this.deps.rpc("chip_lab_git_update_link", { p_user: this.user, p_design: link.design_id, p_patch: { base_commit: c.sha, base_blobs } });
    return { baseCommit: c.sha, baseBlobs: base_blobs };
  }

  private async remoteStatus() {
    const { link, auth, full } = await this.linked(false);
    const head = await this.head(full, link.branch, auth);
    if (!link.base_commit) return { head: head.sha, base: null, state: "not-imported", remoteCommits: 0 };
    if (head.sha === link.base_commit) return { head: head.sha, base: link.base_commit, state: "up-to-date", remoteCommits: 0 };
    try {
      const cmp = await this.gh.call<{ status: string; ahead_by: number; behind_by: number }>("GET", `/repos/${repoPath(full)}/compare/${link.base_commit}...${head.sha}`, auth);
      // "ahead": the branch has commits the design hasn't pulled. Anything else: the branch no longer contains the base.
      return { head: head.sha, base: link.base_commit, state: cmp.status === "ahead" ? "remote-ahead" : "diverged", remoteCommits: cmp.ahead_by };
    } catch (e) {
      if (e instanceof GitError && e.code === "not_found") return { head: head.sha, base: link.base_commit, state: "diverged", remoteCommits: 0 };
      throw e;
    }
  }

  // -------------------------------------------------------------- branches

  private async branches() {
    const { link, auth, full } = await this.linked(false);
    const out: { name: string; sha: string; protected: boolean }[] = [];
    for (let page = 1; page <= 3; page++) {
      const r = await this.gh.call<{ name: string; commit: { sha: string }; protected: boolean }[]>("GET", `/repos/${repoPath(full)}/branches?per_page=100&page=${page}`, auth);
      for (const br of r) out.push({ name: br.name, sha: br.commit.sha, protected: !!br.protected });
      if (r.length < 100) break;
    }
    return { branches: out, current: link.branch, defaultBranch: link.default_branch };
  }

  private async createBranch(b: Record<string, unknown>) {
    const { link, auth, full } = await this.linked(true);
    if (!isBranchName(b.name)) throw new GitError("bad_request", 400, { reason: "branch" });
    const from = isSha(b.from) ? b.from : (link.base_commit ?? (await this.head(full, link.branch, auth)).sha);
    this.audit.ref = b.name;
    this.audit.commit = from;
    try {
      await this.gh.call("POST", `/repos/${repoPath(full)}/git/refs`, auth, { ref: `refs/heads/${b.name}`, sha: from });
    } catch (e) {
      if (e instanceof GitError && e.code === "invalid" && e.extra.exists) throw new GitError("branch_exists", 409);
      throw e;
    }
    return { name: b.name, sha: from };
  }

  /** Points the link at another branch. The browser then pulls it (merging any local changes, never dropping them). */
  private async switchBranch(b: Record<string, unknown>) {
    const { link, auth, full } = await this.linked(false);
    if (!isBranchName(b.branch)) throw new GitError("bad_request", 400, { reason: "branch" });
    const head = await this.head(full, b.branch, auth);
    this.audit.ref = b.branch;
    this.audit.commit = head.sha;
    await this.deps.rpc("chip_lab_git_update_link", { p_user: this.user, p_design: link.design_id, p_patch: { branch: b.branch } });
    return { branch: b.branch, head: head.sha };
  }

  // -------------------------------------------------------------- commit and push

  /**
   * Commits the given project files to the linked branch and pushes, in one step, only if the branch is still at
   * `expectedHead` (the commit the design was last in step with). Otherwise nothing is written and the browser is
   * told to pull first, so neither side's changes are overwritten.
   */
  private async commit(b: Record<string, unknown>) {
    const { link, auth, full } = await this.linked(true);
    const message = typeof b.message === "string" ? b.message.trim() : "";
    if (!message || message.length > GIT_LIMITS.maxMessageChars || message.includes("\u0000")) throw new GitError("bad_request", 400, { reason: "message" });
    if (!isSha(b.expectedHead)) throw new GitError("bad_request", 400, { reason: "expected_head" });
    const changes = Array.isArray(b.changes) ? (b.changes as { path?: unknown; text?: unknown }[]) : [];
    if (changes.length === 0 || changes.length > GIT_LIMITS.maxCommitChanges) throw new GitError("bad_request", 400, { reason: "changes" });
    const items: { path: string; text: string | null }[] = [];
    const seen = new Set<string>();
    for (const c of changes) {
      const repoFile = typeof c.path === "string" ? chipToRepo(c.path, link.mapping) : null;
      if (!repoFile || seen.has(repoFile)) throw new GitError("bad_request", 400, { reason: "path", path: String(c.path).slice(0, 140) });
      if (c.text !== null && (typeof c.text !== "string" || c.text.length > GIT_LIMITS.maxFileChars || c.text.includes("\u0000"))) throw new GitError("bad_request", 400, { reason: "file", path: c.path });
      seen.add(repoFile);
      items.push({ path: repoFile, text: c.text as string | null });
    }

    const head = await this.head(full, link.branch, auth);
    if (head.sha !== b.expectedHead) throw new GitError("remote_moved", 409, { head: head.sha });
    const entries = await this.tree(full, head.tree, [{ repo: "", chip: "" }], auth).catch(async (e) => {
      if (e instanceof GitError && e.code === "repo_too_large") return this.tree(full, head.tree, link.mapping, auth);
      throw e;
    });
    const existing = new Map(entries.filter((e) => e.type !== "tree").map((e) => [e.path, e]));
    // Only files the design holds from the repository may be changed or deleted. A repository file the design never
    // took (skipped, or outside the last pull) is not overwritten by a design file of the same name.
    for (const i of items) {
      const e = existing.get(i.path);
      if (e && (link.base_blobs ?? {})[i.path] !== e.sha) throw new GitError("conflict", 409, { reason: "remote_file", path: i.path });
    }
    const tree = items
      .filter((i) => i.text !== null || existing.has(i.path))
      .map((i) => (i.text === null ? { path: i.path, mode: "100644", type: "blob", sha: null } : { path: i.path, mode: existing.get(i.path)?.mode === "100755" ? "100755" : "100644", type: "blob", content: i.text }));
    if (tree.length === 0) throw new GitError("bad_request", 400, { reason: "no_changes" });
    for (const t of tree) {
      const e = existing.get(t.path);
      if (e && (e.mode === "120000" || e.mode === "160000")) throw new GitError("bad_request", 400, { reason: "path", path: t.path });
    }

    const newTree = await this.gh.call<{ sha: string }>("POST", `/repos/${repoPath(full)}/git/trees`, auth, { base_tree: head.tree, tree });
    const acct = this.ctx.account;
    const author = acct ? { name: acct.login, email: `${acct.github_user_id}+${acct.login}@users.noreply.github.com`, date: new Date(this.deps.now()).toISOString() } : undefined;
    const commit = await this.gh.call<{ sha: string; html_url: string }>("POST", `/repos/${repoPath(full)}/git/commits`, auth, { message, tree: newTree.sha, parents: [head.sha], ...(author ? { author } : {}) });
    this.audit.commit = commit.sha;
    try {
      await this.gh.call("PATCH", `/repos/${repoPath(full)}/git/refs/heads/${refPath(link.branch)}`, auth, { sha: commit.sha, force: false });
    } catch (e) {
      if (e instanceof GitError && (e.extra.protected || (e.code === "no_access" && e.status === 403))) throw new GitError("branch_protected", 403);
      if (e instanceof GitError && (e.code === "invalid" || e.code === "conflict")) throw new GitError("remote_moved", 409);
      throw e;
    }
    const after = await this.tree(full, newTree.sha, link.mapping, auth);
    const keep = new Set(Object.keys(link.base_blobs ?? {}));
    for (const i of items) {
      if (i.text === null) keep.delete(i.path);
      else keep.add(i.path);
    }
    const base_blobs = this.baseBlobsOf(after, link.mapping, keep);
    await this.deps.rpc("chip_lab_git_update_link", { p_user: this.user, p_design: link.design_id, p_patch: { base_commit: commit.sha, base_blobs } });
    return { commit: commit.sha, url: commit.html_url, files: tree.length, baseCommit: commit.sha, baseBlobs: base_blobs };
  }

  // -------------------------------------------------------------- history

  private async history(b: Record<string, unknown>) {
    const { link, auth, full } = await this.linked(false);
    const page = Math.max(1, Math.min(50, Number(b.page) || 1));
    const r = await this.gh.call<{ sha: string; html_url: string; author: { login: string } | null; commit: { message: string; author: { name: string; date: string } } }[]>(
      "GET",
      `/repos/${repoPath(full)}/commits?sha=${enc(link.branch)}&per_page=30&page=${page}`,
      auth,
    );
    return {
      branch: link.branch,
      page,
      more: r.length === 30,
      commits: r.map((c) => ({ sha: c.sha, message: c.commit.message.slice(0, 2000), author: c.commit.author?.name ?? "", login: c.author?.login ?? null, date: c.commit.author?.date ?? null, url: c.html_url })),
    };
  }

  private async commitDetail(b: Record<string, unknown>) {
    const { link, auth, full } = await this.linked(false);
    if (!isSha(b.sha)) throw new GitError("bad_request", 400);
    const c = await this.gh.call<{
      sha: string;
      html_url: string;
      parents: { sha: string }[];
      author: { login: string } | null;
      commit: { message: string; author: { name: string; date: string } };
      stats?: { additions: number; deletions: number };
      files?: { filename: string; status: string; additions: number; deletions: number; patch?: string }[];
    }>("GET", `/repos/${repoPath(full)}/commits/${b.sha}`, auth);
    let budget = 400_000;
    const files = (c.files ?? []).slice(0, 100).map((f) => {
      const patch = (f.patch ?? "").slice(0, Math.min(20_000, Math.max(0, budget)));
      budget -= patch.length;
      return { path: f.filename, chipPath: repoToChip(f.filename, link.mapping), status: f.status, additions: f.additions, deletions: f.deletions, patch, patchCut: (f.patch ?? "").length > patch.length };
    });
    return {
      sha: c.sha,
      url: c.html_url,
      parents: c.parents.map((p) => p.sha),
      message: c.commit.message.slice(0, 5000),
      author: c.commit.author?.name ?? "",
      login: c.author?.login ?? null,
      date: c.commit.author?.date ?? null,
      additions: c.stats?.additions ?? null,
      deletions: c.stats?.deletions ?? null,
      files,
      filesCut: (c.files ?? []).length > 100,
    };
  }
}

// ------------------------------------------------------------------ GitHub sign-in callback

async function handleCallback(url: URL, deps: GitDeps): Promise<Response> {
  const { config } = deps;
  const nowSec = Math.floor(deps.now() / 1000);
  const go = (origin: string, path: string, result: string) =>
    new Response(null, { status: 303, headers: { location: `${origin}${path}#git=${result}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  const fallback = config.allowedOrigins[0] ?? "";
  if (!isConfigured(config)) return go(fallback, "/chip-lab/", "error-not-configured");

  const state = await verifyState<{ u: string; o: string; r: string; exp: number }>(config.stateSecret, url.searchParams.get("state") ?? "", nowSec);
  if (!state || !config.allowedOrigins.includes(state.o)) return go(fallback, "/chip-lab/", "error-state");
  const back = (result: string) => go(state.o, state.r, result);

  if (url.searchParams.get("error")) return back("error-denied");
  const code = url.searchParams.get("code");
  // Installed without the sign-in step: ask the student to connect (sign in) now.
  if (!code) return back(url.searchParams.get("setup_action") ? "installed" : "error-denied");
  if (code.length > 200) return back("error-denied");

  const gh = githubClient(deps.fetch, config.apiUrl);
  let userToken = "";
  try {
    const r = await deps.fetch(`${config.webUrl.replace(/\/+$/, "")}/login/oauth/access_token`, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", "user-agent": "chip-lab-git" },
      body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code, redirect_uri: config.callbackUrl }),
      signal: AbortSignal.timeout(20_000),
    });
    const t = (await r.json().catch(() => ({}))) as { access_token?: string };
    if (!r.ok || typeof t.access_token !== "string") return back("error-denied");
    userToken = t.access_token;

    const auth = `Bearer ${userToken}`;
    const me = await gh.call<{ id: number; login: string }>("GET", "/user", auth);
    const list = await gh.call<{ installations: { id: number; app_id?: number; account: { login: string; type: string } | null; repository_selection: string }[] }>("GET", "/user/installations?per_page=100", auth);
    const mine = (list.installations ?? []).filter((i) => !i.app_id || String(i.app_id) === config.appId).slice(0, 50);
    const installs = [];
    for (const i of mine) {
      const ids: number[] = [];
      for (let page = 1; page <= 10 && ids.length < 5000; page++) {
        const r2 = await gh.call<{ repositories: { id: number }[] }>("GET", `/user/installations/${i.id}/repositories?per_page=100&page=${page}`, auth);
        for (const repo of r2.repositories ?? []) ids.push(repo.id);
        if ((r2.repositories ?? []).length < 100) break;
      }
      installs.push({
        installation_id: i.id,
        account_login: (i.account?.login ?? "unknown").slice(0, 39),
        account_type: i.account?.type === "Organization" ? "Organization" : "User",
        repository_selection: i.repository_selection === "all" ? "all" : "selected",
        repo_ids: ids.slice(0, 5000),
      });
    }
    await deps.rpc("chip_lab_git_save_connection", { p_user: state.u, p_github_user_id: me.id, p_login: me.login, p_installations: installs });
    return back(installs.length ? "connected" : "no-installation");
  } catch {
    return back("error-github");
  } finally {
    // The user token was needed only to learn the above. Revoke it on GitHub; it was never stored.
    if (userToken) {
      const basic = `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`;
      await gh.call("DELETE", `/applications/${enc(config.clientId)}/token`, basic, { access_token: userToken }).catch(() => {});
    }
  }
}

// ------------------------------------------------------------------ GitHub webhooks

async function handleWebhook(req: Request, deps: GitDeps): Promise<Response> {
  const out = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (req.method !== "POST") return out(405, { error: "method_not_allowed" });
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.length > 1_000_000) return out(413, { error: "too_large" });
  if (!(await verifyWebhook(deps.config.webhookSecret, raw, req.headers.get("x-hub-signature-256")))) return out(401, { error: "bad_signature" });
  let p: { action?: string; installation?: { id: number }; repositories_removed?: { id: number }[]; sender?: { id: number } };
  try {
    p = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return out(400, { error: "bad_request" });
  }
  const event = req.headers.get("x-github-event");
  const inst = Number(p.installation?.id);
  if (event === "installation" && inst > 0) {
    const status = p.action === "deleted" ? "revoked" : p.action === "suspend" ? "suspended" : p.action === "unsuspend" ? "active" : null;
    if (status) await deps.rpc("chip_lab_git_set_installation", { p_installation: inst, p_status: status });
    return out(202, { handled: !!status });
  }
  if (event === "installation_repositories" && inst > 0 && p.action === "removed") {
    const ids = (p.repositories_removed ?? []).map((r) => Number(r.id)).filter((n) => n > 0);
    if (ids.length) await deps.rpc("chip_lab_git_repos_removed", { p_installation: inst, p_repo_ids: ids });
    return out(202, { handled: true });
  }
  if (event === "github_app_authorization" && p.action === "revoked" && Number(p.sender?.id) > 0) {
    await deps.rpc("chip_lab_git_forget_github_user", { p_github_user_id: Number(p.sender!.id) });
    return out(202, { handled: true });
  }
  return out(202, { handled: false });
}
