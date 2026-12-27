"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { call, messageOf, onAppEvent } from "../lib/bridge";
import { size } from "./ImportPreview";

export interface UpdateState {
  stage: "idle" | "checking" | "current" | "no-release" | "available" | "downloading" | "ready" | "installing";
  version: string;
  build: string;
  channel: "test" | "beta" | "stable";
  /** Whether this build can update itself at all. */
  on: boolean;
  automatic: boolean;
  checkedAt: string | null;
  latest: { version: string; notes: string | null; date: string | null } | null;
  done: number | null;
  total: number | null;
  problem: string | null;
  note: string | null;
  /** Why the app can't be replaced where it is now. */
  obstacle: string | null;
  page: string;
}
export const CHANNEL = { test: "Test build", beta: "Beta", stable: "Stable" };

export function useUpdates() {
  const [s, setS] = useState<UpdateState | null>(null);
  const read = useCallback(() => void call<UpdateState>("update_status").then(setS, () => {}), []);
  useEffect(() => {
    read();
    return onAppEvent((e) => e === "updates" && read());
  }, [read]);
  return { s, read };
}

/** Which version this is, whether there is a newer one, and installing it when the person says so. */
export function UpdateSection() {
  const { s, read } = useUpdates();
  const [error, setError] = useState<string | null>(null);
  if (!s) return null;
  const run = (command: string, args = {}) => {
    setError(null);
    void call(command, args).then(read, (e) => (setError(messageOf(e)), read()));
  };
  const busy = s.stage === "checking" || s.stage === "downloading" || s.stage === "installing";
  const newest = s.latest?.version ?? (s.stage === "current" ? s.version : null);
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" data-testid="settings-updates" data-stage={s.stage} id="updates">
      <h2 className="font-semibold">Version and updates</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">This version</dt>
        <dd data-testid="update-current">
          {s.version} (build {s.build}, {CHANNEL[s.channel] ?? s.channel})
        </dd>
        {s.on && (
          <>
            <dt className="text-muted-foreground">Latest version</dt>
            <dd data-testid="update-latest">{newest ?? (s.stage === "no-release" ? "None is published yet" : "Not known")}</dd>
          </>
        )}
      </dl>
      {s.note && <Alert variant="info">{s.note}</Alert>}
      {(error ?? s.problem) && (
        <Alert variant="warning" data-testid="update-problem">
          {error ?? s.problem}
        </Alert>
      )}
      {!s.on ? (
        <p className="text-sm text-muted-foreground" data-testid="update-off">
          This build was made for testing. It doesn&apos;t look for updates; a newer one is installed by hand, over this one. Your projects stay.
        </p>
      ) : (
        <>
          {s.latest?.notes && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-lg border border-border p-3 text-xs">{s.latest.notes}</pre>}
          {s.stage === "downloading" && (
            <p className="text-sm" role="status">
              Downloading{s.total ? `: ${size(s.done ?? 0)} of ${size(s.total)}` : "…"} You can go on working.
            </p>
          )}
          {s.stage === "ready" && <p className="text-sm">Downloaded, and its signature is good. Installing saves your work, copies the app&apos;s records, closes the windows and opens the new version. Your projects, and changes that aren&apos;t in your account yet, stay on this Mac.</p>}
          {s.obstacle && <Alert variant="warning">{s.obstacle}</Alert>}
          <div className="flex flex-wrap items-center gap-2">
            {s.stage === "available" && (
              <Button size="sm" onClick={() => run("update_download")} data-testid="update-download">
                Download {s.latest?.version}
              </Button>
            )}
            {s.stage === "ready" && (
              <Button size="sm" disabled={!!s.obstacle} onClick={() => run("update_install")} data-testid="update-install">
                Install and restart
              </Button>
            )}
            {s.stage !== "ready" && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run("update_check")} data-testid="update-check">
                {s.stage === "checking" ? "Looking…" : s.stage === "installing" ? "Installing…" : "Check for updates"}
              </Button>
            )}
            <a href={s.page} className="text-sm text-brand underline underline-offset-2">
              Download by hand
            </a>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={s.automatic} onChange={(e) => run("update_automatic", { on: e.target.checked })} data-testid="update-automatic" />
            Look for updates once a day
          </label>
          <p className="text-xs text-muted-foreground">Only Semitree&apos;s list of versions is asked, without anything about you or your projects. Nothing is downloaded or installed until you press the button.</p>
        </>
      )}
    </section>
  );
}
