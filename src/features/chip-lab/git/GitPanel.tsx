"use client";

/**
 * Source control for one Chip Lab design: connect GitHub, link a repository (with a folder mapping), pull with
 * conflict resolution, see changes and diffs, commit and push, branches and history.
 *
 * Everything that talks to GitHub goes through the chip-lab-git Edge Function (git-client.ts). This panel never
 * holds a GitHub token. It never overwrites the student's work without asking: a pull that meets edits on both
 * sides stops at a conflict list, and a commit is refused if the branch moved since the last pull.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { ConfirmDialog } from "../projects/DesignDialogs";
import type { SaveOutcome } from "../projects/DesignStorage";
import { gitBlobSha } from "../../../../supabase/functions/_shared/git/crypto.ts";
import { DEFAULT_MAPPING, GIT_LIMITS, SKIP_LABEL, isBranchName, mappingError, type FolderMap, type SkipReason } from "../../../../supabase/functions/_shared/git/paths.ts";
import {
  forgetGitHub,
  gitCall,
  gitErrorText,
  unlinkRepo,
  type CommitDetail,
  type CommitSummary,
  type FetchResult,
  type GitLink,
  type GitStatus,
  type RepoInfo,
} from "./git-client";
import { applyResolutions, localChanges, planPull, type LocalState, type PullConflict, type PullPlan, type Resolution } from "./git-state";
import { diffLines, diffStats, hasConflictMarkers, hunks, type DiffLine } from "./merge";

type Client = SupabaseClient<Database>;
type Tab = "changes" | "branches" | "history" | "repository";
type Msg = { tone: "info" | "success" | "warning" | "danger"; text: string; action?: "pull" } | null;
type Remote = { state: "not-imported" | "up-to-date" | "remote-ahead" | "diverged"; remoteCommits: number; head: string } | null;

export interface GitPanelProps {
  db: Client;
  designId: string;
  /** Every design file as it is now (unsaved edits included). */
  getFiles(): Record<string, string>;
  dirty: boolean;
  /** Saves the design to the account. */
  save(): Promise<SaveOutcome | "skipped">;
  /** Puts files into the editor as unsaved changes. */
  loadFiles(files: Record<string, string>, message: string): void;
  /** The link changed (the workspace shows the branch and records it with runs). */
  onLink(link: GitLink | null): void;
  /** Bumped whenever the design's files change, so the change list is recomputed. */
  changeTick: unknown;
}

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "");
const firstLine = (s: string) => s.split("\n")[0];
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
const KIND_BADGE: Record<string, { text: string; cls: string }> = {
  added: { text: "A", cls: "bg-success/15 text-success" },
  modified: { text: "M", cls: "bg-warning/15 text-warning" },
  deleted: { text: "D", cls: "bg-danger/15 text-danger" },
};
const CONFLICT_TEXT: Record<PullConflict["kind"], string> = {
  "both-changed": "changed here and on GitHub",
  "both-added": "added here and on GitHub with different contents",
  "changed-here-deleted-there": "changed here, deleted on GitHub",
  "deleted-here-changed-there": "deleted here, changed on GitHub",
};

export function GitPanel(props: GitPanelProps) {
  const { db, designId } = props;
  const propsRef = useRef(props);
  propsRef.current = props;

  const [status, setStatus] = useState<GitStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [link, setLinkState] = useState<GitLink | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [tab, setTab] = useState<Tab>("changes");
  const [local, setLocal] = useState<LocalState | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [diff, setDiff] = useState<{ path: string; lines: DiffLine[] | null } | null>(null);
  const [remote, setRemote] = useState<Remote>(null);
  const [repos, setRepos] = useState<RepoInfo[] | null>(null);
  const [pick, setPick] = useState<string>("");
  const [mapping, setMapping] = useState<FolderMap[]>(DEFAULT_MAPPING);
  const [pull, setPull] = useState<{ plan: PullPlan; start: Record<string, string>; switched?: string } | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, Resolution>>({});
  const [editing, setEditing] = useState<{ path: string; text: string } | null>(null);
  const [branches, setBranches] = useState<{ name: string; sha: string; protected: boolean }[] | null>(null);
  const [newBranch, setNewBranch] = useState("");
  const [switchTo, setSwitchTo] = useState(true);
  const [history, setHistory] = useState<{ commits: CommitSummary[]; page: number; more: boolean } | null>(null);
  const [detail, setDetail] = useState<CommitDetail | null | "loading">(null);
  const [confirm, setConfirm] = useState<null | "unlink" | "disconnect" | { branch: string }>(null);
  const baseTexts = useRef(new Map<string, string | null>());

  /** The latest link, for steps that finish after other awaits (a switch followed by a pull). */
  const linkRef = useRef<GitLink | null>(null);
  const setLink = useCallback((l: GitLink | null) => {
    linkRef.current = l;
    setLinkState(l);
    propsRef.current.onLink(l);
  }, []);

  const fail = (r: { error: string; detail: Record<string, unknown> }, prefix = "") => {
    setMsg({ tone: "danger", text: prefix + gitErrorText(r.error, r.detail), action: r.error === "remote_moved" ? "pull" : undefined });
    if (r.error === "link_revoked" || r.error === "installation_revoked") void loadStatus();
  };

  const loadStatus = useCallback(async () => {
    const r = await gitCall<GitStatus>(db, "status", { designId });
    if (!r.ok) {
      setLoadError(gitErrorText(r.error, r.detail));
      return null;
    }
    setLoadError(null);
    setStatus(r.data);
    setLink(r.data.link);
    if (r.data.link) setMapping(r.data.link.mapping);
    return r.data;
  }, [db, designId, setLink]);

  const refreshRemote = useCallback(async () => {
    const r = await gitCall<NonNullable<Remote>>(db, "remote-status", { designId });
    if (r.ok) setRemote(r.data);
  }, [db, designId]);

  // First load, and what GitHub's sign-in sent back in the address (#git=…).
  useEffect(() => {
    const m = typeof window !== "undefined" ? window.location.hash.match(/(?:^#|&)git=([a-z-]+)/) : null;
    if (m) {
      history_replaceHash();
      const texts: Record<string, Msg> = {
        connected: { tone: "success", text: "GitHub is connected. Choose a repository to link to this design." },
        "no-installation": { tone: "warning", text: "You're signed in to GitHub, but the Semitree app isn't installed on any account you can use. Install it and choose repositories, then connect again." },
        installed: { tone: "info", text: "The Semitree app is installed on GitHub. Connect to finish." },
        "error-denied": { tone: "warning", text: "GitHub sign-in was cancelled, so nothing was connected." },
        "error-state": { tone: "danger", text: "That GitHub sign-in link had expired or wasn't valid. Start again with Connect GitHub." },
        "error-not-configured": { tone: "danger", text: "Source control isn't set up on this site yet." },
      };
      setMsg(texts[m[1]] ?? { tone: "danger", text: "GitHub didn't complete the connection. Try again." });
    }
    void loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (link?.status === "active" && link.baseCommit !== undefined) void refreshRemote();
  }, [link?.status, link?.branch, link?.baseCommit, refreshRemote]); // eslint-disable-line react-hooks/exhaustive-deps

  // Local changes, recomputed when the design's files or the link change.
  useEffect(() => {
    if (!link) {
      setLocal(null);
      return;
    }
    let cancelled = false;
    void localChanges(propsRef.current.getFiles(), link.baseCommit ? link.baseBlobs : {}, link.mapping).then((s) => !cancelled && setLocal(s));
    return () => {
      cancelled = true;
    };
  }, [link, props.changeTick]);

  const repoUrl = link ? `https://github.com/${link.repo}` : null;
  const linked = !!link && link.status === "active";

  // ------------------------------------------------------------------ connect and link

  const connect = async (kind: "authorize" | "install") => {
    setBusy("Opening GitHub…");
    const r = await gitCall<{ authorizeUrl: string; installUrl: string }>(db, "connect-start", { designId, origin: window.location.origin, returnPath: window.location.pathname + window.location.search });
    setBusy(null);
    if (!r.ok) return fail(r);
    window.location.assign(kind === "install" ? r.data.installUrl : r.data.authorizeUrl);
  };

  const loadRepos = useCallback(async () => {
    setRepos(null);
    const r = await gitCall<{ repos: RepoInfo[] }>(db, "repos", { designId });
    if (!r.ok) return fail(r);
    setRepos(r.data.repos);
  }, [db, designId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (status?.connected && !link && repos === null) void loadRepos();
  }, [status?.connected, link, repos, loadRepos]);

  const linkRepo = async () => {
    const repo = repos?.find((r) => `${r.installationId}:${r.id}` === pick);
    if (!repo) return;
    const bad = mappingError(mapping);
    if (bad) return setMsg({ tone: "danger", text: bad });
    setBusy("Linking the repository…");
    const r = await gitCall<{ branch: string }>(db, "link", { designId, installationId: repo.installationId, repoId: repo.id, mapping });
    if (!r.ok) {
      setBusy(null);
      return fail(r);
    }
    const s = await loadStatus();
    setBusy(null);
    if (s?.link) await startPull(s.link, "import");
  };

  // ------------------------------------------------------------------ pull

  const blobs = useCallback(
    async (shas: string[]) => {
      const want = shas.filter((s) => !baseTexts.current.has(s));
      if (want.length) {
        const r = await gitCall<{ blobs: Record<string, string | null> }>(db, "blobs", { designId, shas: want });
        if (r.ok) for (const [k, v] of Object.entries(r.data.blobs)) baseTexts.current.set(k, v);
      }
      return Object.fromEntries(shas.map((s) => [s, baseTexts.current.get(s) ?? null]));
    },
    [db, designId],
  );

  const startPull = async (l: GitLink, kind: "import" | "pull" | "switch") => {
    setMsg(null);
    setBusy(kind === "import" ? "Importing files from GitHub…" : "Pulling from GitHub…");
    const start = propsRef.current.getFiles();
    const have = await Promise.all(Object.values(start).map(gitBlobSha));
    const f = await gitCall<FetchResult>(db, "fetch", { designId, have });
    if (!f.ok) {
      setBusy(null);
      return fail(f);
    }
    const plan = await planPull(start, l.baseCommit ? l.baseBlobs : {}, l.mapping, f.data, blobs, `repository (${l.branch})`);
    setBusy(null);
    if (f.data.skippedCount) {
      const shown = f.data.skipped.filter((s) => s.reason !== "outside-mapping");
      if (shown.length) setMsg({ tone: "info", text: `Skipped ${shown.length} repository file${shown.length === 1 ? "" : "s"}: ${shown.slice(0, 6).map((s) => `${s.path} (${SKIP_LABEL[s.reason as SkipReason] ?? s.reason})`).join(", ")}${shown.length > 6 ? ", …" : ""}. Chip Lab never runs anything from a repository.` });
    }
    if (plan.conflicts.length) {
      setResolutions({});
      setPull({ plan, start, switched: kind === "switch" ? l.branch : undefined });
      setTab("changes");
      return;
    }
    await finishPull(plan, start, {});
  };

  const finishPull = async (plan: PullPlan, start: Record<string, string>, res: Record<string, Resolution>) => {
    const now = propsRef.current.getFiles();
    if (JSON.stringify(Object.entries(now).sort()) !== JSON.stringify(Object.entries(start).sort())) {
      setPull(null);
      return setMsg({ tone: "warning", text: "The design changed while the pull was open, so nothing was applied. Pull again." });
    }
    const result = applyResolutions(plan, res);
    const count = Object.keys(result).length;
    const chars = Object.values(result).reduce((n, t) => n + new TextEncoder().encode(t).length, 0);
    if (count > GIT_LIMITS.maxFiles || chars > GIT_LIMITS.maxProjectChars) {
      setPull(null);
      return setMsg({
        tone: "danger",
        text: `Pulling would give this design ${count} files (${chars.toLocaleString()} bytes of text); a design holds at most ${GIT_LIMITS.maxFiles} files and ${GIT_LIMITS.maxProjectChars.toLocaleString()} bytes (about 1 MB). Nothing was changed. Map fewer folders in the Repository tab, or remove files from the design.`,
      });
    }
    const changed = JSON.stringify(Object.entries(result).sort()) !== JSON.stringify(Object.entries(start).sort());
    setBusy("Saving the pulled files…");
    if (changed) {
      propsRef.current.loadFiles(result, `Pulled ${short(plan.commit)} from GitHub.`);
      const o = await propsRef.current.save();
      if (o !== "saved") {
        setBusy(null);
        setPull(null);
        return setMsg({ tone: "danger", text: "The pulled files are in the editor but couldn't be saved, so the pull isn't finished. Save the design, then pull again." });
      }
    }
    // The repository files the design now holds (sent so the server records their blob ids as the new base).
    const repoPaths = plan.repoPaths.filter((p) => plan.repoChip[p] in result);
    const r = await gitCall<{ baseCommit: string; baseBlobs: Record<string, string> }>(db, "synced", { designId, commit: plan.commit, paths: repoPaths });
    setBusy(null);
    setPull(null);
    if (!r.ok) return fail(r, "The files were pulled and saved, but the sync point couldn't be recorded. ");
    const l = linkRef.current ?? (await loadStatus())?.link ?? null;
    if (l) setLink({ ...l, baseCommit: r.data.baseCommit, baseBlobs: r.data.baseBlobs, syncedAt: new Date().toISOString() });
    else await loadStatus();
    const parts = [plan.updated.length && `${plan.updated.length} updated`, plan.added.length && `${plan.added.length} added`, plan.removed.length && `${plan.removed.length} removed`, plan.merged.length && `${plan.merged.length} merged line by line`, plan.conflicts.length && `${plan.conflicts.length} conflict${plan.conflicts.length === 1 ? "" : "s"} resolved`].filter(Boolean);
    setMsg((m) => (m?.tone === "info" ? { ...m, text: `In step with ${short(plan.commit)}${parts.length ? ` (${parts.join(", ")})` : ""}. ${m.text}` } : { tone: "success", text: `In step with ${short(plan.commit)}${parts.length ? `: ${parts.join(", ")}` : " (nothing to change)"}.` }));
    void refreshRemote();
  };

  // ------------------------------------------------------------------ commit

  const commitPush = async () => {
    if (!link?.baseCommit) return;
    setMsg(null);
    if (propsRef.current.dirty) {
      setBusy("Saving the design first…");
      const o = await propsRef.current.save();
      if (o !== "saved") {
        setBusy(null);
        return setMsg({ tone: "danger", text: "Save the design first: it couldn't be saved, so nothing was committed." });
      }
    }
    setBusy("Committing and pushing…");
    const files = propsRef.current.getFiles();
    const s = await localChanges(files, link.baseBlobs, link.mapping);
    const chosen = s.changes.filter((c) => !excluded.has(c.chipPath));
    if (!chosen.length) {
      setBusy(null);
      return setMsg({ tone: "info", text: "There are no selected changes to commit." });
    }
    const r = await gitCall<{ commit: string; url: string; baseCommit: string; baseBlobs: Record<string, string> }>(db, "commit", {
      designId,
      message: message.trim(),
      expectedHead: link.baseCommit,
      changes: chosen.map((c) => ({ path: c.chipPath, text: c.kind === "deleted" ? null : files[c.chipPath] })),
    });
    setBusy(null);
    if (!r.ok) return fail(r);
    setLink({ ...link, baseCommit: r.data.baseCommit, baseBlobs: r.data.baseBlobs, syncedAt: new Date().toISOString() });
    setMessage("");
    setExcluded(new Set());
    setDiff(null);
    setHistory(null);
    setMsg({ tone: "success", text: `Committed ${short(r.data.commit)} and pushed ${chosen.length} file${chosen.length === 1 ? "" : "s"} to ${link.branch}.` });
    void refreshRemote();
  };

  const showDiff = async (path: string) => {
    if (diff?.path === path) return setDiff(null);
    const c = local?.changes.find((x) => x.chipPath === path);
    if (!c) return;
    setDiff({ path, lines: null });
    const now = propsRef.current.getFiles()[path] ?? "";
    const base = c.baseSha ? ((await blobs([c.baseSha]))[c.baseSha] ?? "") : "";
    setDiff({ path, lines: diffLines(base, c.kind === "deleted" ? "" : now) });
  };

  // ------------------------------------------------------------------ branches and history

  const loadBranches = useCallback(async () => {
    const r = await gitCall<{ branches: { name: string; sha: string; protected: boolean }[] }>(db, "branches", { designId });
    if (r.ok) setBranches(r.data.branches);
    else fail(r);
  }, [db, designId]); // eslint-disable-line react-hooks/exhaustive-deps

  const doSwitch = async (branch: string) => {
    if (!link) return;
    setBusy(`Switching to ${branch}…`);
    const r = await gitCall<{ branch: string; head: string }>(db, "switch-branch", { designId, branch });
    setBusy(null);
    if (!r.ok) return fail(r);
    const next = { ...link, branch };
    setLink(next);
    setBranches(null);
    setHistory(null);
    // Same commit (a branch just created from here): nothing to bring in.
    if (r.data.head === link.baseCommit) {
      setMsg({ tone: "success", text: `Now on ${branch}.` });
      return void refreshRemote();
    }
    await startPull(next, "switch");
  };

  const createBranch = async () => {
    if (!isBranchName(newBranch)) return setMsg({ tone: "danger", text: "Branch names use letters, digits, . _ - and /, and can't start with . or - or contain .." });
    setBusy("Creating the branch…");
    const r = await gitCall<{ name: string }>(db, "create-branch", { designId, name: newBranch, from: link?.baseCommit ?? undefined });
    setBusy(null);
    if (!r.ok) return fail(r);
    setMsg({ tone: "success", text: `Created ${r.data.name} from ${short(link?.baseCommit)}.` });
    setNewBranch("");
    setBranches(null);
    if (switchTo) await doSwitch(r.data.name);
    else void loadBranches();
  };

  const loadHistory = useCallback(
    async (page = 1) => {
      const r = await gitCall<{ commits: CommitSummary[]; more: boolean; page: number }>(db, "history", { designId, page });
      if (!r.ok) return fail(r);
      setHistory((h) => ({ commits: page === 1 ? r.data.commits : [...(h?.commits ?? []), ...r.data.commits], page, more: r.data.more }));
    },
    [db, designId], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const openCommit = async (sha: string) => {
    if (detail !== "loading" && detail?.sha === sha) return setDetail(null);
    setDetail("loading");
    const r = await gitCall<CommitDetail>(db, "commit-detail", { designId, sha });
    if (!r.ok) {
      setDetail(null);
      return fail(r);
    }
    setDetail(r.data);
  };

  useEffect(() => {
    if (!linked) return;
    if (tab === "branches" && branches === null) void loadBranches();
    if (tab === "history" && history === null) void loadHistory(1);
  }, [tab, linked, branches, history, loadBranches, loadHistory]);

  // ------------------------------------------------------------------ settings

  const saveMapping = async () => {
    const bad = mappingError(mapping);
    if (bad) return setMsg({ tone: "danger", text: bad });
    setBusy("Saving the folder mapping…");
    const r = await gitCall<{ mapping: FolderMap[] }>(db, "set-mapping", { designId, mapping });
    setBusy(null);
    if (!r.ok) return fail(r);
    if (link) setLink({ ...link, mapping: r.data.mapping });
    setMsg({ tone: "success", text: "Folder mapping saved. Pull to bring in files from the newly mapped folders." });
  };

  const selectedCount = (local?.changes ?? []).filter((c) => !excluded.has(c.chipPath)).length;
  const unresolved = pull ? pull.plan.conflicts.filter((c) => !resolutions[c.chipPath]).length : 0;
  const syncText = useMemo(() => {
    if (!remote) return null;
    if (remote.state === "not-imported") return { text: "Not pulled yet", tone: "text-warning" };
    if (remote.state === "up-to-date") return { text: "Up to date with GitHub", tone: "text-success" };
    if (remote.state === "remote-ahead") return { text: `${remote.remoteCommits} new commit${remote.remoteCommits === 1 ? "" : "s"} on GitHub`, tone: "text-warning" };
    return { text: "This branch no longer contains the design's last commit (it was switched or rewritten). Pull to bring the two together.", tone: "text-danger" };
  }, [remote]);

  // ------------------------------------------------------------------ render

  if (loadError) {
    return (
      <div className="space-y-2 text-sm" data-testid="git-panel" data-state="error">
        <Alert variant="warning">{loadError}</Alert>
        <Button size="sm" variant="outline" onClick={() => void loadStatus()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!status) return <p className="text-sm text-muted-foreground" data-testid="git-panel" data-state="loading">Loading source control…</p>;

  return (
    <div className="space-y-3 text-sm" data-testid="git-panel" data-state={!status.configured ? "not-configured" : !status.connected ? "disconnected" : linked ? "linked" : link ? "revoked" : "connected"}>
      {msg && (
        <Alert variant={msg.tone} data-testid="git-msg" data-tone={msg.tone}>
          <span>{msg.text}</span>
          {msg.action === "pull" && link && (
            <button type="button" className="ml-2 underline" onClick={() => void startPull(link, "pull")} data-testid="git-msg-pull">
              Pull now
            </button>
          )}
        </Alert>
      )}
      {busy && (
        <p className="text-xs text-muted-foreground" data-testid="git-busy" role="status">
          {busy}
        </p>
      )}

      {!status.configured ? (
        <Alert variant="info" data-testid="git-not-configured">
          Source control isn&apos;t set up on this site yet. Your design is saved to your account as usual.
        </Alert>
      ) : !status.connected ? (
        <div className="space-y-2" data-testid="git-connect">
          <p>Connect GitHub to keep this design in a repository: pull, commit, push, branches and history.</p>
          <p className="text-xs text-muted-foreground">
            Semitree uses a GitHub app that can read and write only the contents of repositories you choose, and read their names. Private repositories are used only if you add them to the app on GitHub. Semitree never stores a GitHub password or token.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void connect("authorize")} disabled={!!busy} data-testid="git-connect-btn">
              Connect GitHub
            </Button>
            <Button size="sm" variant="outline" onClick={() => void connect("install")} disabled={!!busy} data-testid="git-install-btn">
              Install the app and choose repositories
            </Button>
          </div>
        </div>
      ) : !link ? (
        <div className="space-y-3" data-testid="git-pick">
          <p>
            Signed in to GitHub as <strong data-testid="git-login">{status.login}</strong>. Link a repository to this design:
          </p>
          {repos === null ? (
            <p className="text-xs text-muted-foreground">Loading your repositories…</p>
          ) : repos.length === 0 ? (
            <Alert variant="info" data-testid="git-no-repos">
              No repositories are available. On GitHub, add repositories to the Semitree app, then reconnect.
            </Alert>
          ) : (
            <ul className="max-h-56 space-y-1 overflow-auto rounded-md border border-border p-1" data-testid="git-repo-list">
              {repos.map((r) => {
                const key = `${r.installationId}:${r.id}`;
                return (
                  <li key={key}>
                    <label className={cn("flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 hover:bg-muted/50", pick === key && "bg-muted")}>
                      <input type="radio" name="git-repo" checked={pick === key} onChange={() => setPick(key)} data-testid="git-repo" data-repo={r.fullName} />
                      <span className="font-mono text-xs">{r.fullName}</span>
                      <span className={cn("rounded px-1.5 text-[10px] font-semibold", r.private ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground")}>{r.private ? "Private" : "Public"}</span>
                      {r.archived && <span className="text-[10px] text-muted-foreground">archived</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <MappingEditor mapping={mapping} onChange={setMapping} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void linkRepo()} disabled={!pick || !!busy} data-testid="git-link-btn">
              Link and import
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void loadRepos()} disabled={!!busy}>
              Refresh list
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void connect("install")} disabled={!!busy} data-testid="git-choose-repos">
              Choose repositories on GitHub
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Importing merges the repository&apos;s files into this design. A file that exists in both with different contents is shown as a conflict for you to resolve; nothing is overwritten.</p>
          <DisconnectRow onDisconnect={() => setConfirm("disconnect")} manageUrl={status.manageUrl} />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-muted/20 px-3 py-2" data-testid="git-header">
            <a href={repoUrl ?? "#"} target="_blank" rel="noopener noreferrer" className="font-mono text-xs font-semibold underline-offset-2 hover:underline" data-testid="git-repo-name">
              {link.repo}
            </a>
            <span className={cn("rounded px-1.5 text-[10px] font-semibold", link.private ? "bg-warning/15 text-warning" : "bg-muted text-muted-foreground")}>{link.private ? "Private" : "Public"}</span>
            <span className="text-xs">
              Branch <strong className="font-mono" data-testid="git-branch">{link.branch}</strong>
            </span>
            {link.baseCommit && (
              <span className="text-xs text-muted-foreground">
                at <span className="font-mono" data-testid="git-base">{short(link.baseCommit)}</span>
              </span>
            )}
            {syncText && linked && (
              <span className={cn("text-xs", syncText.tone)} data-testid="git-sync" data-state={remote?.state}>
                {syncText.text}
              </span>
            )}
            {linked && (
              <span className="ml-auto flex gap-1.5">
                <Button size="sm" variant="outline" onClick={() => void startPull(link, link.baseCommit ? "pull" : "import")} disabled={!!busy || !!pull} data-testid="git-pull">
                  Pull
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void refreshRemote()} disabled={!!busy} data-testid="git-check">
                  Check GitHub
                </Button>
              </span>
            )}
          </div>

          {!linked && (
            <Alert variant="warning" data-testid="git-revoked">
              Access to this repository was withdrawn on GitHub (the app was removed or suspended, or the repository was taken out of it). Your design is unchanged. Choose the repository again on GitHub and reconnect, or unlink it.
              <span className="mt-2 flex gap-2">
                <Button size="sm" variant="outline" onClick={() => void connect("authorize")} data-testid="git-reconnect">
                  Reconnect
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirm("unlink")} data-testid="git-unlink-revoked">
                  Unlink
                </Button>
              </span>
            </Alert>
          )}

          {pull && (
            <ConflictResolver
              pull={pull}
              resolutions={resolutions}
              onResolve={(p, r) => setResolutions((x) => ({ ...x, [p]: r }))}
              editing={editing}
              setEditing={setEditing}
              unresolved={unresolved}
              busy={!!busy}
              onFinish={() => void finishPull(pull.plan, pull.start, resolutions)}
              onCancel={() => {
                setPull(null);
                setEditing(null);
                setMsg({ tone: "info", text: pull.switched ? `Pull cancelled. The link now points at ${pull.switched}, but the design is unchanged; pull again when you're ready.` : "Pull cancelled. Nothing changed." });
              }}
            />
          )}

          {linked && !pull && (
            <>
              <div className="flex gap-1 border-b border-border" role="tablist" aria-label="Source control">
                {(["changes", "branches", "history", "repository"] as Tab[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    aria-selected={tab === t}
                    onClick={() => setTab(t)}
                    className={cn("-mb-px border-b-2 px-3 py-1.5 text-xs font-medium", tab === t ? "border-brand text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
                    data-testid={`git-tab-${t}`}
                  >
                    {t === "changes" ? `Changes${local ? ` (${local.changes.length})` : ""}` : t === "branches" ? "Branches" : t === "history" ? "History" : "Repository"}
                  </button>
                ))}
              </div>

              {tab === "changes" && (
                <div className="space-y-2" data-testid="git-changes">
                  {!link.baseCommit ? (
                    <p className="text-xs text-muted-foreground">Pull once to bring the design in step with the repository; then changes can be committed.</p>
                  ) : !local ? (
                    <p className="text-xs text-muted-foreground">Comparing…</p>
                  ) : local.changes.length === 0 ? (
                    <p className="text-xs text-muted-foreground" data-testid="git-clean">
                      No changes since {short(link.baseCommit)}.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border rounded-md border border-border" data-testid="git-change-list">
                      {local.changes.map((c) => (
                        <li key={c.chipPath}>
                          <div className="flex items-center gap-2 px-2 py-1.5">
                            <input
                              type="checkbox"
                              checked={!excluded.has(c.chipPath)}
                              onChange={(e) =>
                                setExcluded((s) => {
                                  const n = new Set(s);
                                  if (e.target.checked) n.delete(c.chipPath);
                                  else n.add(c.chipPath);
                                  return n;
                                })
                              }
                              aria-label={`Include ${c.chipPath}`}
                              data-testid="git-change-check"
                            />
                            <span className={cn("rounded px-1 font-mono text-[10px] font-bold", KIND_BADGE[c.kind].cls)}>{KIND_BADGE[c.kind].text}</span>
                            <button type="button" className="min-w-0 flex-1 truncate text-left font-mono text-xs hover:underline" onClick={() => void showDiff(c.chipPath)} data-testid="git-change" data-path={c.chipPath} data-kind={c.kind}>
                              {c.chipPath}
                              {c.repoPath !== c.chipPath && <span className="text-muted-foreground"> → {c.repoPath}</span>}
                            </button>
                          </div>
                          {diff?.path === c.chipPath && <DiffView lines={diff.lines} />}
                        </li>
                      ))}
                    </ul>
                  )}
                  {local && local.untracked.length > 0 && (
                    <p className="text-xs text-muted-foreground" data-testid="git-untracked">
                      Not in a mapped folder (never committed): {local.untracked.join(", ")}
                    </p>
                  )}
                  {link.baseCommit && local && local.changes.length > 0 && (
                    <div className="space-y-2">
                      <textarea
                        className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                        rows={2}
                        placeholder="Commit message (what changed and why)"
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                        maxLength={2000}
                        data-testid="git-message"
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" onClick={() => void commitPush()} disabled={!!busy || !message.trim() || selectedCount === 0} data-testid="git-commit">
                          Commit and push {selectedCount} file{selectedCount === 1 ? "" : "s"}
                        </Button>
                        <span className="text-xs text-muted-foreground">to {link.branch}. Unsaved edits are saved first.</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === "branches" && (
                <div className="space-y-2" data-testid="git-branches">
                  {branches === null ? (
                    <p className="text-xs text-muted-foreground">Loading branches…</p>
                  ) : (
                    <ul className="max-h-48 divide-y divide-border overflow-auto rounded-md border border-border">
                      {branches.map((b) => (
                        <li key={b.name} className="flex items-center gap-2 px-2 py-1.5" data-testid="git-branch-row" data-branch={b.name}>
                          <span className="font-mono text-xs">{b.name}</span>
                          {b.protected && <span className="rounded bg-muted px-1 text-[10px]">protected</span>}
                          <span className="font-mono text-[10px] text-muted-foreground">{short(b.sha)}</span>
                          {b.name === link.branch ? (
                            <span className="ml-auto text-xs font-semibold">current</span>
                          ) : (
                            <Button size="sm" variant="ghost" className="ml-auto" disabled={!!busy} onClick={() => ((local?.changes.length ?? 0) > 0 ? setConfirm({ branch: b.name }) : void doSwitch(b.name))} data-testid="git-switch">
                              Switch
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <input className="rounded-md border border-border bg-background px-2 py-1 font-mono text-xs" placeholder="new-branch" value={newBranch} onChange={(e) => setNewBranch(e.target.value)} spellCheck={false} data-testid="git-new-branch" />
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" checked={switchTo} onChange={(e) => setSwitchTo(e.target.checked)} /> switch to it
                    </label>
                    <Button size="sm" variant="outline" onClick={() => void createBranch()} disabled={!newBranch || !!busy} data-testid="git-create-branch">
                      Create branch
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">New branches start from {link.baseCommit ? short(link.baseCommit) : "the current branch"}. Switching carries uncommitted changes over and stops at conflicts before changing anything.</p>
                </div>
              )}

              {tab === "history" && (
                <div className="space-y-2" data-testid="git-history">
                  {history === null ? (
                    <p className="text-xs text-muted-foreground">Loading history…</p>
                  ) : (
                    <ul className="divide-y divide-border rounded-md border border-border">
                      {history.commits.map((c) => (
                        <li key={c.sha}>
                          <button type="button" className="flex w-full items-start gap-2 px-2 py-1.5 text-left hover:bg-muted/40" onClick={() => void openCommit(c.sha)} data-testid="git-commit-row" data-sha={c.sha}>
                            <span className="font-mono text-[11px] text-muted-foreground">{short(c.sha)}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium">{firstLine(c.message)}</span>
                              <span className="block text-[11px] text-muted-foreground">
                                {c.login ?? c.author} · {when(c.date)}
                                {c.sha === link.baseCommit ? " · this design" : ""}
                              </span>
                            </span>
                          </button>
                          {detail !== null && detail !== "loading" && detail.sha === c.sha && <CommitView detail={detail} />}
                          {detail === "loading" && <p className="px-2 pb-2 text-xs text-muted-foreground">Loading…</p>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {history?.more && (
                    <Button size="sm" variant="ghost" onClick={() => void loadHistory(history.page + 1)} data-testid="git-more">
                      Older commits
                    </Button>
                  )}
                </div>
              )}

              {tab === "repository" && (
                <div className="space-y-3" data-testid="git-repository">
                  <MappingEditor mapping={mapping} onChange={setMapping} />
                  <Button size="sm" variant="outline" onClick={() => void saveMapping()} disabled={!!busy} data-testid="git-save-mapping">
                    Save folder mapping
                  </Button>
                  <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                    <Button size="sm" variant="ghost" onClick={() => setConfirm("unlink")} data-testid="git-unlink">
                      Unlink repository
                    </Button>
                  </div>
                  <DisconnectRow onDisconnect={() => setConfirm("disconnect")} manageUrl={status.manageUrl} />
                </div>
              )}
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === "unlink" ? "Unlink this repository?" : confirm === "disconnect" ? "Disconnect GitHub?" : "Switch branch?"}
        body={
          confirm === "unlink"
            ? "The design keeps its files; it just stops syncing with the repository. Nothing changes on GitHub."
            : confirm === "disconnect"
              ? "Semitree forgets your GitHub account and every repository link. Your designs keep their files and nothing changes on GitHub. To remove the app from GitHub as well, use “Manage on GitHub”."
              : confirm
                ? `You have ${local?.changes.length ?? 0} uncommitted change${local?.changes.length === 1 ? "" : "s"}. They are carried over to ${confirm.branch}: Chip Lab merges them with that branch and shows any conflicts before changing anything.`
                : null
        }
        confirmLabel={confirm === "unlink" ? "Unlink" : confirm === "disconnect" ? "Disconnect" : "Switch and carry changes"}
        danger={confirm === "unlink" || confirm === "disconnect"}
        testId="git-confirm"
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          const c = confirm;
          setConfirm(null);
          if (c === "unlink") {
            const { error } = await unlinkRepo(db, designId);
            if (error) return setMsg({ tone: "danger", text: "The repository couldn't be unlinked. Try again." });
            setLink(null);
            setRemote(null);
            setRepos(null);
            setMsg({ tone: "success", text: "Repository unlinked. The design's files are unchanged." });
          } else if (c === "disconnect") {
            const { error } = await forgetGitHub(db);
            if (error) return setMsg({ tone: "danger", text: "GitHub couldn't be disconnected. Try again." });
            setLink(null);
            setRemote(null);
            setRepos(null);
            await loadStatus();
            setMsg({ tone: "success", text: "GitHub disconnected. Semitree no longer has any record of your GitHub account." });
          } else if (c) await doSwitch(c.branch);
        }}
      />
    </div>
  );
}

function history_replaceHash() {
  const h = window.location.hash.replace(/(^#|&)git=[a-z-]+/, "").replace(/^#&/, "#");
  window.history.replaceState(null, "", window.location.pathname + window.location.search + (h === "#" ? "" : h));
}

function DisconnectRow({ onDisconnect, manageUrl }: { onDisconnect: () => void; manageUrl: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <Button size="sm" variant="ghost" onClick={onDisconnect} data-testid="git-disconnect">
        Disconnect GitHub
      </Button>
      <a href={manageUrl} target="_blank" rel="noopener noreferrer" className="underline">
        Manage on GitHub
      </a>
    </div>
  );
}

/** Which repository folder goes to which project folder. */
function MappingEditor({ mapping, onChange }: { mapping: FolderMap[]; onChange: (m: FolderMap[]) => void }) {
  const err = mappingError(mapping);
  const set = (i: number, k: keyof FolderMap, v: string) => onChange(mapping.map((m, j) => (j === i ? { ...m, [k]: v } : m)));
  return (
    <fieldset className="space-y-1.5" data-testid="git-mapping">
      <legend className="text-xs font-medium">Folder mapping</legend>
      <p className="text-xs text-muted-foreground">Repository folder → project folder. Leave both empty for the whole repository; otherwise end folders with / (for example hw/rtl/ → src/).</p>
      {mapping.map((m, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <input className="w-36 rounded border border-border bg-background px-1.5 py-1 font-mono text-xs" placeholder="(repository root)" value={m.repo} onChange={(e) => set(i, "repo", e.target.value)} spellCheck={false} data-testid="git-map-repo" aria-label="Repository folder" />
          <span aria-hidden>→</span>
          <input className="w-36 rounded border border-border bg-background px-1.5 py-1 font-mono text-xs" placeholder="(project root)" value={m.chip} onChange={(e) => set(i, "chip", e.target.value)} spellCheck={false} data-testid="git-map-chip" aria-label="Project folder" />
          {mapping.length > 1 && (
            <button type="button" className="px-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => onChange(mapping.filter((_, j) => j !== i))} aria-label="Remove folder pair">
              ×
            </button>
          )}
        </div>
      ))}
      {mapping.length < 20 && (
        <button type="button" className="text-xs underline" onClick={() => onChange([...mapping, { repo: "", chip: "" }])} data-testid="git-map-add">
          Add a folder pair
        </button>
      )}
      {err && (
        <p className="text-xs text-danger" data-testid="git-map-error">
          {err}
        </p>
      )}
    </fieldset>
  );
}

function DiffView({ lines }: { lines: DiffLine[] | null }) {
  if (!lines) return <p className="px-2 pb-2 text-xs text-muted-foreground">Loading the diff…</p>;
  const s = diffStats(lines);
  const hs = hunks(lines);
  return (
    <div className="border-t border-border bg-background px-2 py-1.5" data-testid="git-diff">
      <p className="mb-1 text-[11px] text-muted-foreground">
        <span className="text-success">+{s.added}</span> <span className="text-danger">−{s.removed}</span>
      </p>
      <pre className="max-h-72 overflow-auto font-mono text-[11px] leading-4">
        {hs.map((h, i) => (
          <div key={i} className={cn(i > 0 && "mt-1 border-t border-dashed border-border pt-1")}>
            {h.lines.map((l, j) => (
              <div key={j} className={cn(l.kind === "add" ? "bg-success/10 text-success" : l.kind === "del" ? "bg-danger/10 text-danger" : "text-muted-foreground")} data-kind={l.kind}>
                <span className="inline-block w-8 select-none text-right opacity-60">{l.a ?? ""}</span>
                <span className="inline-block w-8 select-none text-right opacity-60">{l.b ?? ""}</span> {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "} {l.text.replace(/\n$/, "")}
              </div>
            ))}
          </div>
        ))}
      </pre>
    </div>
  );
}

function CommitView({ detail }: { detail: CommitDetail }) {
  return (
    <div className="space-y-1.5 border-t border-border bg-background px-2 py-2" data-testid="git-commit-detail">
      <pre className="whitespace-pre-wrap font-sans text-xs">{detail.message}</pre>
      <p className="text-[11px] text-muted-foreground">
        <span className="font-mono">{detail.sha}</span> · {detail.login ?? detail.author} · {when(detail.date)}
        {detail.additions !== null && (
          <>
            {" "}
            · <span className="text-success">+{detail.additions}</span> <span className="text-danger">−{detail.deletions}</span>
          </>
        )}{" "}
        ·{" "}
        <a href={detail.url} target="_blank" rel="noopener noreferrer" className="underline">
          on GitHub
        </a>
      </p>
      {detail.files.map((f) => (
        <details key={f.path} className="rounded border border-border" data-testid="git-commit-file" data-path={f.path}>
          <summary className="cursor-pointer px-2 py-1 font-mono text-[11px]">
            {f.status} {f.path}
            {f.chipPath && f.chipPath !== f.path ? ` → ${f.chipPath}` : ""} <span className="text-success">+{f.additions}</span> <span className="text-danger">−{f.deletions}</span>
          </summary>
          <pre className="max-h-60 overflow-auto px-2 pb-1 font-mono text-[11px] leading-4">
            {f.patch.split("\n").map((l, i) => (
              <div key={i} className={cn(l.startsWith("+") ? "text-success" : l.startsWith("-") ? "text-danger" : l.startsWith("@@") ? "text-brand" : "text-muted-foreground")}>
                {l}
              </div>
            ))}
            {f.patchCut && <div className="italic">(diff cut short)</div>}
          </pre>
        </details>
      ))}
      {detail.filesCut && <p className="text-[11px] text-muted-foreground">Only the first 100 files are shown.</p>}
    </div>
  );
}

function ConflictResolver(props: {
  pull: { plan: PullPlan; switched?: string };
  resolutions: Record<string, Resolution>;
  onResolve: (path: string, r: Resolution) => void;
  editing: { path: string; text: string } | null;
  setEditing: (e: { path: string; text: string } | null) => void;
  unresolved: number;
  busy: boolean;
  onFinish: () => void;
  onCancel: () => void;
}) {
  const { plan } = props.pull;
  const ed = props.editing;
  return (
    <div className="space-y-2 rounded-md border border-warning/50 bg-warning/5 p-3" data-testid="git-conflicts">
      <p className="font-medium">
        {plan.conflicts.length} file{plan.conflicts.length === 1 ? "" : "s"} changed both here and on GitHub. Choose what to keep for each; nothing is applied until you finish.
      </p>
      <ul className="space-y-2">
        {plan.conflicts.map((c) => {
          const r = props.resolutions[c.chipPath];
          return (
            <li key={c.chipPath} className="rounded border border-border bg-card p-2" data-testid="git-conflict" data-path={c.chipPath} data-resolved={r ? r.kind : ""}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-semibold">{c.chipPath}</span>
                <span className="text-xs text-muted-foreground">{CONFLICT_TEXT[c.kind]}</span>
                {r && <span className="text-xs text-success">✓ {r.kind === "mine" ? "keeping this design's" : r.kind === "theirs" ? "taking GitHub's" : "merged by hand"}</span>}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <Button size="sm" variant={r?.kind === "mine" ? "secondary" : "outline"} onClick={() => props.onResolve(c.chipPath, { kind: "mine" })} data-testid="git-keep-mine">
                  {c.mine === null ? "Keep it deleted" : "Keep this design's"}
                </Button>
                <Button size="sm" variant={r?.kind === "theirs" ? "secondary" : "outline"} onClick={() => props.onResolve(c.chipPath, { kind: "theirs" })} data-testid="git-take-theirs">
                  {c.theirs === null ? "Delete it (as on GitHub)" : "Take GitHub's"}
                </Button>
                {c.mine !== null && c.theirs !== null && (
                  <Button size="sm" variant={r?.kind === "text" ? "secondary" : "outline"} onClick={() => props.setEditing({ path: c.chipPath, text: r?.kind === "text" ? r.text : (c.merged ?? c.mine ?? "") })} data-testid="git-edit-merge">
                    Edit merged
                  </Button>
                )}
              </div>
              {ed?.path === c.chipPath && (
                <div className="mt-2 space-y-1.5">
                  <p className="text-xs text-muted-foreground">
                    Keep what you want between the markers: lines after <code>&lt;&lt;&lt;&lt;&lt;&lt;&lt; this design</code> are yours, after <code>=======</code> GitHub&apos;s. Remove the marker lines when done.
                  </p>
                  <textarea className="h-56 w-full rounded border border-border bg-background p-2 font-mono text-xs" value={ed.text} onChange={(e) => props.setEditing({ path: c.chipPath, text: e.target.value })} spellCheck={false} data-testid="git-merge-text" />
                  {hasConflictMarkers(ed.text) && (
                    <p className="text-xs text-danger" data-testid="git-markers-left">
                      Conflict markers are still in the text.
                    </p>
                  )}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={hasConflictMarkers(ed.text)}
                      onClick={() => {
                        props.onResolve(c.chipPath, { kind: "text", text: ed.text });
                        props.setEditing(null);
                      }}
                      data-testid="git-merge-accept"
                    >
                      Use this text
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => props.setEditing(null)}>
                      Close
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={props.onFinish} disabled={props.unresolved > 0 || props.busy} data-testid="git-finish-pull">
          {props.unresolved > 0 ? `Resolve ${props.unresolved} more` : "Finish pull and save"}
        </Button>
        <Button size="sm" variant="ghost" onClick={props.onCancel} data-testid="git-cancel-pull">
          Cancel pull
        </Button>
      </div>
    </div>
  );
}
