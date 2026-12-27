"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import type { ConflictKind } from "@/features/chip-lab/sync/merge";
import { finishBeforeClose } from "@/features/chip-lab/platform/device";
import { callAccount, failureMessage, syncText, type SyncState } from "../lib/account";
import { call } from "../lib/bridge";
import { useDesktop } from "./Shell";

type Choice = "mine" | "theirs" | "both";
const WHAT: Record<ConflictKind, string> = {
  "changed-both": "changed here and on another device",
  "renamed-both": "given two different names",
  "deleted-there": "changed here, deleted on another device",
  "deleted-here": "deleted here, changed on another device",
  "same-name": "two different files with this name",
};
const CHOICES: Record<ConflictKind, [Choice, string][]> = {
  "changed-both": [["mine", "This Mac's"], ["theirs", "The account's"], ["both", "Both, side by side"]],
  "same-name": [["mine", "This Mac's"], ["theirs", "The account's"], ["both", "Both, side by side"]],
  "renamed-both": [["mine", "This Mac's name"], ["theirs", "The account's name"]],
  "deleted-there": [["mine", "Keep the file"], ["theirs", "Delete it here too"]],
  "deleted-here": [["mine", "Delete it there too"], ["theirs", "Bring it back"]],
};
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Beside an open project: whether it is kept in the account too, and what the person has to decide. */
export function SyncPanel({ id }: { id: string }) {
  const { account, sync, reload } = useDesktop();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s: SyncState | undefined = sync[id];
  const online = account?.state === "online";
  const run = async (command: string, args: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    // What is typed and not saved yet belongs to this Mac's side.
    await finishBeforeClose();
    const { failure } = await callAccount(command, { id, ...args });
    if (failure) setError(failureMessage(failure));
    setBusy(false);
    reload();
  };
  if (!account?.account)
    return (
      <p className="text-sm text-muted-foreground">
        Sign in to keep this project in your Semitree account too.{" "}
        <a href="/sign-in/" className="text-brand underline underline-offset-2">
          Sign in
        </a>
      </p>
    );
  return (
    <div className="space-y-4 text-sm" data-testid="sync-panel" data-status={!s ? "off" : s.paused ? "paused" : s.status} data-busy={busy}>
      {error && <Alert variant="danger">{error}</Alert>}
      {!s || s.paused ? (
        <>
          <p>{s ? "Sync is paused. This Mac and your account each keep their copy, and nothing is sent or received." : "This project is on this Mac only."}</p>
          <p className="text-xs text-muted-foreground">With Sync on, its files, names and settings are kept in your private Semitree account and stay the same on this Mac and on the website. Results and the files of its Git repository stay on this Mac.</p>
          <Button size="sm" disabled={busy} onClick={() => void run("sync_link")} data-testid="sync-on">
            {s ? "Go on" : "Turn on Sync"}
          </Button>
        </>
      ) : (
        <>
          <div>
            <p className="font-medium" data-testid="sync-status">
              {syncText(s, online)}
            </p>
            {s.syncedAt && <p className="text-xs text-muted-foreground">Last the same as your account: {when(s.syncedAt)}</p>}
            {s.waiting > 0 && <p className="text-xs text-muted-foreground">{s.waiting === 1 ? "1 changed file isn't" : `${s.waiting} changed files aren't`} in your account yet.</p>}
            {s.largeFiles > 0 && <p className="text-xs text-muted-foreground">{s.largeFiles === 1 ? "1 file is" : `${s.largeFiles} files are`} too large for the website&apos;s editor. Your account keeps them, and other Macs get them.</p>}
          </div>
          {s.message && <Alert variant="warning">{s.message}</Alert>}
          {s.status === "conflict" && <Conflicts key={s.seenRevision} id={id} state={s} busy={busy} online={online} onChoose={(choices) => void run("sync_resolve", { seen: s.seenRevision, choices })} />}
          {s.status === "deleted" && (
            <Alert variant="warning">
              <p>It was moved to the trash on another device after you changed it here. This Mac&apos;s copy is untouched.</p>
              <Button size="sm" className="mt-2" disabled={busy || !online} onClick={() => void run("sync_put_back")} data-testid="sync-put-back">
                Restore it there with my changes
              </Button>
              <p className="mt-2 text-xs">Or move it to the trash here as well, on the Projects page.</p>
            </Alert>
          )}
          {s.status === "gone" && <Alert variant="warning">Your account doesn&apos;t have this project any more: it was deleted there for good. This Mac&apos;s copy stays. Pause to keep it here only; you can turn Sync on again to put it back.</Alert>}
          <div className="flex flex-wrap gap-2">
            {s.status !== "conflict" && s.status !== "gone" && (
              <Button size="sm" variant="outline" disabled={busy || !online} onClick={() => void run("sync_now")} data-testid="sync-now">
                Sync now
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("sync_pause")} data-testid="sync-pause">
              {s.status === "gone" ? "Keep on this Mac only" : "Pause"}
            </Button>
          </div>
          {online && s.revision !== null && s.status !== "gone" && <AccountRuns id={id} />}
        </>
      )}
    </div>
  );
}

function Conflicts({ id, state, busy, online, onChoose }: { id: string; state: SyncState; busy: boolean; online: boolean; onChoose: (c: Record<string, Choice>) => void }) {
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [texts, setTexts] = useState<{ path: string; mine: string | null; theirs: string | null } | null>(null);
  const look = (path: string) => void call<{ mine: string | null; theirs: string | null }>("sync_conflict", { id, path }).then((t) => setTexts({ path, ...t }), () => {});
  return (
    <div className="space-y-3" data-testid="sync-conflicts">
      <p>Choose for each file. Until then both copies stay as they are, and nothing else of this project is sent.</p>
      <ul className="space-y-3">
        {state.conflicts.map((c) => (
          <li key={c.file} className="rounded-lg border border-border p-2" data-testid="sync-conflict" data-path={c.path} data-kind={c.kind}>
            <p className="break-all font-mono text-xs">{c.path}</p>
            <p className="text-xs text-muted-foreground">
              {WHAT[c.kind]}.{" "}
              <button type="button" onClick={() => look(c.path)} className="text-brand underline underline-offset-2" data-testid="sync-compare">
                See both
              </button>
            </p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1" role="radiogroup" aria-label={`What to keep of ${c.path}`}>
              {CHOICES[c.kind].map(([choice, label]) => (
                <label key={choice} className="flex items-center gap-1.5">
                  <input type="radio" name={c.file} checked={choices[c.file] === choice} onChange={() => setChoices({ ...choices, [c.file]: choice })} data-testid={`sync-keep-${choice}`} />
                  {label}
                </label>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <Button size="sm" disabled={busy || !online || state.conflicts.some((c) => !choices[c.file])} onClick={() => onChoose(choices)} data-testid="sync-resolve">
        Keep these
      </Button>
      <p className="text-xs text-muted-foreground">The text you don&apos;t keep can still be found in the version history. If you keep both, rename the module in one of them before you compile.</p>
      <Dialog open={!!texts} onClose={() => setTexts(null)} title={texts?.path ?? ""} wide testId="sync-texts">
        <div className="grid gap-3 md:grid-cols-2">
          {([["On this Mac", texts?.mine], ["In your account", texts?.theirs]] as const).map(([title, text]) => (
            <section key={title} className="min-w-0">
              <h3 className="mb-1 text-sm font-medium">{title}</h3>
              {text === null || text === undefined ? <p className="text-sm text-muted-foreground">Deleted</p> : <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 font-mono text-xs">{text.slice(0, 500_000)}</pre>}
            </section>
          ))}
        </div>
      </Dialog>
    </div>
  );
}

interface Run {
  id: string;
  kind: string;
  status: string;
  verdict: string | null;
  top_module: string | null;
  design_revision: number | null;
  created_at: string;
}

/** What was compiled and simulated on the website. Read there: this Mac's own results are in the project's history. */
function AccountRuns({ id }: { id: string }) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const read = useCallback(() => void callAccount<Run[]>("sync_runs", { id }).then((r) => setRuns(r.data)), [id]);
  useEffect(read, [read]);
  if (!runs?.length) return null;
  return (
    <details className="border-t border-border pt-3" data-testid="account-runs">
      <summary className="cursor-pointer font-medium">Results from the website ({runs.length})</summary>
      <ul className="mt-2 space-y-1 text-xs">
        {runs.map((r) => (
          <li key={r.id}>
            {r.kind === "simulate" ? "Simulation" : "Compile"} {r.top_module && <span className="font-mono">{r.top_module}</span>}: {r.verdict ?? r.status}
            <span className="block text-muted-foreground">
              {when(r.created_at)}
              {r.design_revision !== null && `, revision ${r.design_revision} in your account`}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
