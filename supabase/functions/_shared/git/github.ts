/**
 * A minimal GitHub REST client for the chip-lab-git Edge Function. The token is passed per call and never kept,
 * logged or put into an error message. GitHub's own error text is not passed on either: errors become a short code.
 */

export type GitErrorCode =
  | "sign_in_required"
  | "bad_request"
  | "not_configured"
  | "not_connected"
  | "no_access"
  | "not_found"
  | "installation_revoked"
  | "link_revoked"
  | "github_unauthorized"
  | "github_rate_limited"
  | "github_unavailable"
  | "rate_limited"
  | "remote_moved"
  | "branch_exists"
  | "branch_protected"
  | "repo_too_large"
  | "conflict"
  | "invalid";

export class GitError extends Error {
  constructor(
    public code: GitErrorCode,
    public status: number,
    public extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface GitHubClient {
  /** JSON request. `token` is "Bearer <installation or user token>" or "Basic …"; never stored. */
  call<T = unknown>(method: string, path: string, auth: string, body?: unknown): Promise<T>;
}

const TIMEOUT_MS = 20_000;

export function githubClient(fetchImpl: FetchLike, apiUrl: string): GitHubClient {
  const base = apiUrl.replace(/\/+$/, "");
  return {
    async call<T>(method: string, path: string, auth: string, body?: unknown): Promise<T> {
      if (!path.startsWith("/")) throw new GitError("bad_request", 400);
      let res: Response;
      try {
        res = await fetchImpl(base + path, {
          method,
          headers: {
            accept: "application/vnd.github+json",
            "x-github-api-version": "2022-11-28",
            "user-agent": "chip-lab-git",
            authorization: auth,
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        throw new GitError("github_unavailable", 502);
      }
      if (res.status === 204) return undefined as T;
      if (res.ok) return (await res.json()) as T;
      // Read GitHub's message only to tell cases apart; it is not passed on.
      let msg = "";
      try {
        msg = String(((await res.json()) as { message?: unknown }).message ?? "");
      } catch {
        /* not JSON */
      }
      if (res.status === 401) throw new GitError("github_unauthorized", 502);
      if (res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(msg)))) {
        throw new GitError("github_rate_limited", 429, { retryAfter: Number(res.headers.get("retry-after") ?? 60) || 60 });
      }
      if (res.status === 403 || res.status === 404) throw new GitError(res.status === 404 ? "not_found" : "no_access", res.status === 404 ? 404 : 403, { protected: /protected branch/i.test(msg) });
      if (res.status === 409) throw new GitError("conflict", 409);
      if (res.status === 422) throw new GitError("invalid", 422, { exists: /already exists/i.test(msg), fastForward: /fast forward/i.test(msg), protected: /protected branch/i.test(msg) });
      throw new GitError("github_unavailable", 502);
    },
  };
}
