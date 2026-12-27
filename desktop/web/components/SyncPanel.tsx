"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { finishBeforeClose } from "@/features/chip-lab/platform/device";
import { callAccount, failureMessage, syncText, type SyncState } from "../lib/account";
import { ConflictList, when } from "./ConflictDialog";
import { HeldDeletions } from "./SyncCentre";
import { useDesktop } from "./Shell";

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
          <p className="text-xs text-muted-foreground">With Sync on, its files, names and settings are kept in your private Semitree account and stay the same on this Mac and on the website. The files of its Git repository stay on this Mac, and so do results, unless you choose otherwise under Runs.</p>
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
          {s.status === "conflict" && (
            <div className="space-y-2">
              <p>Both copies stay as they are until you choose. The other files of this project go on syncing, unless names are part of the disagreement.</p>
              <ConflictList state={s} />
            </div>
          )}
          {s.held > 0 && <HeldDeletions id={id} n={s.held} />}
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
          <a href="/sync/" className="inline-block text-xs text-brand underline underline-offset-2">
            Open the Sync Centre
          </a>
          {online && s.revision !== null && s.status !== "gone" && <AccountRuns id={id} />}
        </>
      )}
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
  source_client: string | null;
}

/** The compiles and simulations that the account has: the website's, and those a Mac was told to send. */
function AccountRuns({ id }: { id: string }) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const read = useCallback(() => void callAccount<Run[]>("sync_runs", { id }).then((r) => setRuns(r.data)), [id]);
  useEffect(read, [read]);
  if (!runs?.length) return null;
  return (
    <details className="border-t border-border pt-3" data-testid="account-runs">
      <summary className="cursor-pointer font-medium">Results in your account ({runs.length})</summary>
      <ul className="mt-2 space-y-1 text-xs">
        {runs.map((r) => (
          <li key={r.id}>
            {r.kind === "simulate" ? "Simulation" : "Compile"} {r.top_module && <span className="font-mono">{r.top_module}</span>}: {r.verdict ?? r.status}
            <span className="block text-muted-foreground">
              {when(r.created_at)}, {r.source_client === "macos" ? "sent by a Mac" : "on the website"}
              {r.design_revision !== null && `, revision ${r.design_revision} in your account`}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
