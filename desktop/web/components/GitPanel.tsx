"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { saveOpenWork, showInWorkspace } from "@/features/chip-lab/platform/device";
import { cn } from "@/lib/utils/cn";
import { callAccount, type Failure } from "../lib/account";
import { onAppEvent } from "../lib/bridge";
import { useJob } from "../lib/jobs";
import { DiffView, type Diff } from "./DiffView";

interface Change {
  path: string;
  previous: string | null;
  staged: string | null;
  unstaged: string | null;
  conflict: boolean;
}
type Status =
  | { repository: false; around: string | null }
  | {
      repository: true;
      branch: string | null;
      head: string | null;
      state: "clean" | "merging" | "busy";
      changes: Change[];
      total: number;
      remotes: { name: string; url: string }[];
      identity: string | null;
      upstream: string | null;
      ahead: number | null;
      behind: number | null;
      hooks: boolean;
      signing: boolean;
      submodules: boolean;
      merging: string | null;
    };
interface Branch {
  name: string;
  remote: boolean;
  current: boolean;
  upstream: string | null;
}
interface Commit {
  id: string;
  message: string;
  author: string;
  at: string;
  parents: number;
  names: string[];
}

const field = "min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const hostOf = (url: string) => url.replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
const HOW: Record<string, string> = {
  same: "Already up to date.",
  forward: "Brought up to date.",
  merged: "Merged.",
  conflicts: "Both sides changed the same lines of some files. They are listed under Conflicts.",
};

/** A name and token for one Git server. It goes to the Keychain; no page can read it back. */
export function GitSignIn({ host, onDone }: { host: string; onDone: () => void }) {
  const [user, setUser] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const { failure } = await callAccount("git_sign_in", { host, user, token });
    if (failure) return setError(failure.message);
    setToken("");
    onDone();
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-2 rounded-lg border border-border p-3" data-testid="git-sign-in">
      <p className="font-medium">Sign in to {host}</p>
      <p className="text-xs text-muted-foreground">
        Use a personal access token made on {host}, not your password{host === "github.com" ? " (GitHub: Settings, Developer settings, Personal access tokens, with access to this repository's contents)" : ""}. It is kept in this Mac&apos;s Keychain and sent only to {host}.
      </p>
      <Input label="Your name there" value={user} onChange={(e) => setUser(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} data-testid="git-user" />
      <Input label="Token" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" data-testid="git-token" />
      {error && <p className="text-xs text-danger">{error}</p>}
      <Button size="sm" type="submit" disabled={!user.trim() || !token.trim()} data-testid="git-sign-in-go">
        Keep and try again
      </Button>
    </form>
  );
}

function Part({ title, count, action, children, testId }: { title: string; count?: number; action?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <section className="space-y-1.5" data-testid={testId}>
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {title}
          {count !== undefined && <span className="ml-1 font-normal text-muted-foreground">{count}</span>}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const LETTER: Record<string, [string, string]> = { added: ["A", "text-success"], untracked: ["U", "text-success"], modified: ["M", "text-warning"], deleted: ["D", "text-danger"], renamed: ["R", "text-brand"] };

/** The project's Git repository: what changed, staging, commits, branches, merging, and the server's copy. */
export function GitPanel({ id }: { id: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [branches, setBranches] = useState<Branch[]>([]);
  const [newBranch, setNewBranch] = useState<string | null>(null);
  const [mergeFrom, setMergeFrom] = useState("");
  const [commits, setCommits] = useState<Commit[]>([]);
  const [more, setMore] = useState(false);
  const [shown, setShown] = useState<{ title: string; diff: Diff | null } | null>(null);
  const [remote, setRemote] = useState<string | null>(null);
  const [who, setWho] = useState<{ name: string; email: string } | null>(null);
  /** The network step that waits for a sign-in. */
  const [asking, setAsking] = useState<"fetch" | "pull" | "push" | null>(null);
  const { progress, run, stop } = useJob();
  const alive = useRef(true);

  /** Several readings can be under way at once. Only the last one started shows what it found; the others wait for it. */
  const latest = useRef<Promise<void> | null>(null);
  const refresh = useCallback((): Promise<void> => {
    const current = (): boolean => alive.current && latest.current === reading;
    const read = async () => {
      const s = await callAccount<Status>("git_status", { id });
      if (!current()) return;
      if (s.failure) return setFailure(s.failure);
      setStatus(s.data);
      if (!s.data.repository) return;
      const [b, l] = await Promise.all([callAccount<{ branches: Branch[] }>("git_branches", { id }), callAccount<Commit[]>("git_log", { id, from: 0 })]);
      if (!current()) return;
      setBranches(b.data?.branches ?? []);
      setCommits(l.data ?? []);
      setMore((l.data?.length ?? 0) === 100);
    };
    const reading: Promise<void> = read().then(() => (alive.current && latest.current !== reading ? latest.current! : undefined));
    latest.current = reading;
    return reading;
  }, [id]);
  useEffect(() => {
    alive.current = true;
    void saveOpenWork().then(refresh);
    const off = onAppEvent((e) => (e === "git-changed" || e === "files-changed" || e === "folder-changed") && void refresh());
    return () => {
      alive.current = false;
      off();
    };
  }, [refresh]);

  /** Every step: what is typed is saved first, so that Git and the editor have the same files. */
  const act = async <T,>(command: string, args: Record<string, unknown> = {}, done?: (data: T) => string | null | void): Promise<Failure | null> => {
    setBusy(true);
    setFailure(null);
    setSaid(null);
    try {
      if (!(await saveOpenWork())) {
        const f = { code: "unsaved", message: "Your latest edits aren't saved yet. Save them (or settle the conflict above the editor) and try again." };
        setFailure(f);
        return f;
      }
      const r = await callAccount<T>(command, { id, ...args });
      if (r.failure) setFailure(r.failure);
      await refresh();
      if (!r.failure) setSaid(done?.(r.data) ?? null);
      return r.failure;
    } finally {
      setBusy(false);
    }
  };
  const sync = (what: "fetch" | "pull" | "push") =>
    run(async (job) => {
      const f = await act<string | null>("git_sync", { what, job }, (how) => (what === "fetch" ? "Fetched." : what === "push" ? "Pushed." : HOW[how ?? "same"]));
      setAsking(f?.code === "auth" ? what : null);
    });
  const show = async (title: string, command: string, args: Record<string, unknown>) => {
    setShown({ title, diff: null });
    const r = await callAccount<Diff>(command, { id, ...args });
    if (r.failure) {
      setShown(null);
      setFailure(r.failure);
    } else setShown({ title, diff: r.data });
  };

  if (!status) return failure ? <Alert variant="warning">{failure.message}</Alert> : <p className="text-sm text-muted-foreground">Reading the repository…</p>;
  if (!status.repository)
    return (
      <div className="space-y-3 text-sm" data-testid="git-none">
        <p>This project has no Git repository.</p>
        {status.around && (
          <p className="text-muted-foreground">
            The folder is inside a repository at <span className="break-all font-mono text-xs">{status.around}</span>. To use that one, open that folder in place.
          </p>
        )}
        <p className="text-muted-foreground">Git keeps commits and branches in the project&apos;s folder, on this Mac. It is separate from Chip Lab&apos;s version history, and neither changes the other.</p>
        {failure && <Alert variant="warning">{failure.message}</Alert>}
        <Button size="sm" disabled={busy} onClick={() => void act("git_init")} data-testid="git-init">
          Start a repository here
        </Button>
      </div>
    );

  const conflicts = status.changes.filter((c) => c.conflict);
  const staged = status.changes.filter((c) => c.staged && !c.conflict);
  const unstaged = status.changes.filter((c) => c.unstaged && !c.conflict);
  const both = (c: Change) => [c.path, ...(c.previous ? [c.previous] : [])];
  const stage = (list: Change[], on: boolean) => act("git_stage", { paths: list.flatMap(both), on });
  const origin = status.remotes.find((r) => status.upstream?.startsWith(`${r.name}/`)) ?? status.remotes.find((r) => r.name === "origin") ?? status.remotes[0];
  const locked = busy || status.state === "busy";

  const row = (c: Change, isStaged: boolean) => {
    const what = isStaged ? c.staged! : (c.unstaged ?? "modified");
    const [letter, colour] = LETTER[what] ?? ["?", ""];
    return (
      <li key={c.path} className="group flex items-center gap-1.5" data-testid="git-change" data-path={c.path} data-what={c.conflict ? "conflict" : what}>
        <button type="button" onClick={() => void show(c.path, "git_diff", { path: c.path, staged: isStaged })} className="flex min-w-0 flex-1 items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title={c.previous ? `${c.previous} → ${c.path}` : `${c.path} (${what})`}>
          <span className={cn("w-3 shrink-0 text-center font-mono text-xs font-semibold", c.conflict ? "text-danger" : colour)} aria-label={c.conflict ? "conflict" : what}>
            {c.conflict ? "!" : letter}
          </span>
          <span className="truncate font-mono text-xs">{c.path}</span>
        </button>
        {c.conflict && (
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => showInWorkspace({ file: c.path })}>
            Edit
          </Button>
        )}
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={locked} onClick={() => void stage([c], !isStaged)} data-testid={isStaged ? "git-unstage" : "git-stage"}>
          {isStaged ? "Unstage" : c.conflict ? "Settled" : "Stage"}
        </Button>
      </li>
    );
  };

  return (
    <div className="space-y-4 text-sm" data-testid="git-panel" data-busy={busy}>
      <div className="flex items-center gap-2">
        <select
          aria-label="Branch"
          value={status.branch ?? ""}
          disabled={locked || status.state !== "clean" || !status.head}
          onChange={(e) => (e.target.value === "+" ? setNewBranch("") : void act("git_switch", { name: e.target.value }, () => `Switched to ${e.target.value}.`))}
          className={field}
          data-testid="git-branch"
        >
          {!status.branch && <option value="">{status.head ? `At commit ${status.head.slice(0, 7)}, on no branch` : "No branch"}</option>}
          {status.branch && !branches.some((b) => b.name === status.branch) && <option>{status.branch}</option>}
          {branches.filter((b) => !b.remote).map((b) => (
            <option key={b.name}>{b.name}</option>
          ))}
          {branches.some((b) => b.remote) && (
            <optgroup label="On the server">
              {branches.filter((b) => b.remote && !branches.some((l) => !l.remote && l.upstream === b.name)).map((b) => (
                <option key={b.name}>{b.name}</option>
              ))}
            </optgroup>
          )}
          <option value="+">New branch…</option>
        </select>
      </div>
      {newBranch !== null && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act("git_create_branch", { name: newBranch }).then((f) => f ?? act("git_switch", { name: newBranch.trim() }, () => `Made and switched to ${newBranch.trim()}.`)).then((f) => !f && setNewBranch(null));
          }}
        >
          <input autoFocus aria-label="New branch's name" placeholder="New branch's name" value={newBranch} onChange={(e) => setNewBranch(e.target.value)} className={field} data-testid="git-new-branch" />
          <Button size="sm" type="submit" disabled={locked || !newBranch.trim()} data-testid="git-new-branch-go">
            Create
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setNewBranch(null)}>
            Cancel
          </Button>
        </form>
      )}

      {failure && failure.code !== "cancelled" && failure.code !== "auth" && (
        <Alert variant="warning" data-testid="git-failure" data-code={failure.code}>
          {failure.message}
        </Alert>
      )}
      {said && (
        <p role="status" className="text-muted-foreground" data-testid="git-said">
          {said}
        </p>
      )}
      {asking && origin && (
        <>
          <p className="text-warning">{failure?.message}</p>
          <GitSignIn host={hostOf(origin.url)} onDone={() => void sync(asking)} />
        </>
      )}
      {status.state === "busy" && <Alert variant="warning">Another program began a Git operation here, such as a rebase. Finish it there first; until then Chip Lab only shows the repository.</Alert>}
      {status.state === "merging" && (
        <Alert variant="warning" data-testid="git-merging">
          <p>
            {conflicts.length ? "A merge is waiting for you. Open each file under Conflicts, keep the lines you want between the <<<<<<< and >>>>>>> marks, remove the marks, save, and press Settled." : "Every conflict is settled. Commit to finish the merge."}
          </p>
          <Button size="sm" variant="outline" className="mt-2" disabled={busy} onClick={() => void act("git_cancel_merge", {}, () => "The merge was cancelled. Everything is as before it.")} data-testid="git-cancel-merge">
            Cancel the merge
          </Button>
        </Alert>
      )}

      {conflicts.length > 0 && (
        <Part title="Conflicts" count={conflicts.length} testId="git-conflicts">
          <ul>{conflicts.map((c) => row(c, false))}</ul>
        </Part>
      )}
      <Part
        title="Changes"
        count={unstaged.length}
        testId="git-changes"
        action={
          unstaged.length > 0 && (
            <Button size="sm" variant="ghost" className="h-7" disabled={locked} onClick={() => void stage(unstaged, true)} data-testid="git-stage-all">
              Stage all
            </Button>
          )
        }
      >
        {unstaged.length ? <ul>{unstaged.map((c) => row(c, false))}</ul> : <p className="text-xs text-muted-foreground">{status.changes.length ? "Nothing else changed." : "No changes since the last commit."}</p>}
        {status.total > status.changes.length && <p className="text-xs text-muted-foreground">The first {status.changes.length} of {status.total} changed files are shown.</p>}
      </Part>
      {(staged.length > 0 || status.state === "merging") && (
        <Part
          title="Staged for the next commit"
          count={staged.length}
          testId="git-staged"
          action={
            staged.length > 0 && (
              <Button size="sm" variant="ghost" className="h-7" disabled={locked} onClick={() => void stage(staged, false)}>
                Unstage all
              </Button>
            )
          }
        >
          <ul>{staged.map((c) => row(c, true))}</ul>
          {status.identity === null || who ? (
            <form
              className="space-y-2 rounded-lg border border-border p-3"
              data-testid="git-identity"
              onSubmit={(e) => {
                e.preventDefault();
                void act("git_identity", who ?? { name: "", email: "" }).then((f) => !f && setWho(null));
              }}
            >
              <p className="text-xs text-muted-foreground">Git writes a name and an email address into every commit, where anyone with the repository can read them. They are kept in this repository&apos;s own settings.</p>
              <Input label="Name" value={who?.name ?? ""} onChange={(e) => setWho({ name: e.target.value, email: who?.email ?? "" })} data-testid="git-name" />
              <Input label="Email" value={who?.email ?? ""} onChange={(e) => setWho({ name: who?.name ?? "", email: e.target.value })} data-testid="git-email" />
              <Button size="sm" type="submit" disabled={locked || !who?.name.trim() || !who?.email.trim()} data-testid="git-identity-go">
                Use for commits
              </Button>
            </form>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void act<string>("git_commit", { message: message.trim() || status.merging }, (c) => `Committed as ${c.slice(0, 7)}.`).then((f) => !f && setMessage(""));
              }}
            >
              <textarea
                aria-label="Commit message"
                placeholder={status.merging ?? "What this commit changes"}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={3}
                className={cn(field, "w-full")}
                data-testid="git-message"
              />
              <div className="flex items-center justify-between gap-2">
                <button type="button" className="min-w-0 truncate text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setWho({ name: "", email: "" })} title="Change the name and email address on commits here">
                  as {status.identity}
                </button>
                <Button size="sm" type="submit" disabled={locked || conflicts.length > 0 || !(message.trim() || status.merging)} data-testid="git-commit">
                  Commit
                </Button>
              </div>
              {(status.hooks || status.signing) && (
                <p className="text-xs text-muted-foreground" data-testid="git-hooks">
                  {status.hooks && "This repository has hooks. Chip Lab never runs them. "}
                  {status.signing && "Your settings ask for signed commits. Commits made here are not signed."}
                </p>
              )}
            </form>
          )}
        </Part>
      )}

      <Part title="Server" testId="git-remote">
        {origin ? (
          <>
            <p className="break-all text-xs text-muted-foreground">
              {origin.name}: {origin.url}
            </p>
            <p className="text-xs text-muted-foreground" data-testid="git-ahead">
              {status.upstream ? `${status.ahead ?? 0} to push, ${status.behind ?? 0} to pull, as of the last fetch.` : "This branch isn't on the server yet."}
            </p>
            <div className="flex flex-wrap gap-2">
              {(["fetch", "pull", "push"] as const).map((w) => (
                <Button key={w} size="sm" variant="outline" disabled={locked || (w !== "fetch" && status.state !== "clean")} onClick={() => void sync(w)} data-testid={`git-${w}`}>
                  {w[0].toUpperCase() + w.slice(1)}
                </Button>
              ))}
              {progress && (
                <Button size="sm" variant="ghost" onClick={stop}>
                  Stop
                </Button>
              )}
            </div>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">No server yet. Commits stay on this Mac.</p>
        )}
        {remote === null ? (
          <div className="flex gap-3 text-xs">
            <button type="button" className="text-brand underline underline-offset-2" onClick={() => setRemote(origin?.url ?? "")} data-testid="git-remote-edit">
              {origin ? "Change the address" : "Add a server"}
            </button>
            {origin && (
              <button type="button" className="text-brand underline underline-offset-2" onClick={() => void act("git_sign_out", { host: hostOf(origin.url) }, () => `The token for ${hostOf(origin.url)} is gone from the Keychain.`)}>
                Forget the token
              </button>
            )}
          </div>
        ) : (
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act("git_set_remote", { name: origin?.name ?? "origin", url: remote }).then((f) => !f && setRemote(null));
            }}
          >
            <input autoFocus aria-label="Address of the repository" placeholder="https://github.com/name/project.git" value={remote} onChange={(e) => setRemote(e.target.value)} className={field} data-testid="git-remote-url" />
            <Button size="sm" type="submit" disabled={locked || !remote.trim()} data-testid="git-remote-go">
              Set
            </Button>
          </form>
        )}
      </Part>

      {branches.length > 1 && status.state === "clean" && status.branch && (
        <Part title={`Merge into ${status.branch}`}>
          <div className="flex gap-2">
            <select aria-label="Branch to merge" value={mergeFrom} onChange={(e) => setMergeFrom(e.target.value)} className={field} data-testid="git-merge-from">
              <option value="">Choose a branch</option>
              {branches.filter((b) => !b.current).map((b) => (
                <option key={b.name}>{b.name}</option>
              ))}
            </select>
            <Button size="sm" variant="outline" disabled={locked || !mergeFrom} onClick={() => void act<string>("git_merge", { name: mergeFrom }, (how) => HOW[how])} data-testid="git-merge">
              Merge
            </Button>
          </div>
        </Part>
      )}

      <Part title="History" testId="git-history">
        {commits.length === 0 && <p className="text-xs text-muted-foreground">No commits yet.</p>}
        <ul className="space-y-0.5">
          {commits.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => void show(c.message.split("\n")[0], "git_commit_diff", { commit: c.id })} className="block w-full rounded px-1 py-1 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title={c.message} data-testid="git-log-row">
                <span className="block truncate">{c.message.split("\n")[0] || "(no message)"}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  <span className="font-mono">{c.id.slice(0, 7)}</span> · {c.author} · {when(c.at)}
                  {c.names.length > 0 && ` · ${c.names.join(", ")}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {more && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void callAccount<Commit[]>("git_log", { id, from: commits.length }).then((r) => {
                setCommits([...commits, ...(r.data ?? [])]);
                setMore(r.data?.length === 100);
              })
            }
          >
            Show older commits
          </Button>
        )}
        {status.submodules && <p className="text-xs text-muted-foreground">This repository has submodules. Chip Lab doesn&apos;t fetch or change them.</p>}
      </Part>

      <Dialog open={!!shown} onClose={() => setShown(null)} title={shown?.title ?? ""} wide testId="git-diff">
        {shown?.diff ? <DiffView diff={shown.diff} /> : <p className="text-sm text-muted-foreground">Comparing…</p>}
      </Dialog>
    </div>
  );
}
