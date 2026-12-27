"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, buttonClasses } from "@/components/ui/Button";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import { callAccount, failureMessage } from "../lib/account";
import { call, goTo, onAppEvent } from "../lib/bridge";
import { CONNECTION, FOUND, OPERATION_STATUS, PART, PROJECT_STATE, operationText, type Found, type Operation, type Overview, type ServicePart, type Standing } from "../lib/sync";
import { ConflictList, when } from "./ConflictDialog";
import { size } from "./ImportPreview";
import { useDesktop } from "./Shell";

const card = "space-y-3 rounded-xl border border-border bg-card p-4";
/** What is on its way changes without a word from the app. This asks only this Mac's own records. */
const EVERY_MS = 2500;
const SHOWN = 50;

/** Kept fresh while the page is looked at. */
export function useOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const read = useCallback(() => void call<Overview>("sync_overview").then(setData, () => {}), []);
  useEffect(() => {
    read();
    const every = setInterval(() => !document.hidden && read(), EVERY_MS);
    const end = onAppEvent((e) => (e === "sync" || e === "account") && read());
    return () => (clearInterval(every), end());
  }, [read]);
  return { data, read };
}

/** Many files gone at once are more often a disk or a folder that went missing than a wish, so the person is asked. */
export function HeldDeletions({ id, n, name }: { id: string; n: number; name?: string }) {
  const { reload } = useDesktop();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const settle = async (del: boolean) => {
    setBusy(true);
    const { failure } = await callAccount("sync_deletions", { id, delete: del });
    setError(failure && failureMessage(failure));
    setBusy(false);
    reload();
  };
  return (
    <Alert variant="warning" data-testid="held-deletions" data-project={id}>
      <p>
        {n === 1 ? "1 file" : `${n} files`} {name ? <>of &ldquo;{name}&rdquo; </> : ""}disappeared from this Mac at once, outside Chip Lab. Your account still has {n === 1 ? "it" : "them"}. Did you mean to delete {n === 1 ? "it" : "them"}?
      </p>
      {error && <p className="mt-1 text-danger">{error}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" disabled={busy} onClick={() => void settle(false)} data-testid="held-put-back">
          Put {n === 1 ? "it" : "them"} back
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void settle(true)} data-testid="held-delete">
          Delete {n === 1 ? "it" : "them"} in my account too
        </Button>
      </div>
    </Alert>
  );
}

function Rows({ rows, empty, testId, action }: { rows: Operation[]; empty: string; testId: string; action?: (o: Operation) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <>
      <ul className="divide-y divide-border text-sm" data-testid={testId}>
        {(all ? rows : rows.slice(0, SHOWN)).map((o) => (
          <li key={o.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5" data-testid="operation" data-type={o.type} data-status={o.status} data-path={o.path ?? ""}>
            <span className="min-w-0">
              <span className="break-all font-mono text-xs">{o.previous && o.previous !== o.path ? `${o.previous} → ${o.path}` : (o.path ?? "")}</span> <span className="text-xs text-muted-foreground">{operationText(o)}, in {o.projectName}</span>
              {o.error && <span className="block text-xs text-warning">{o.error}</span>}
            </span>
            <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {!!o.bytes && size(o.bytes)}
              <span title={o.attemptedAt ? `Last tried ${when(o.attemptedAt)}` : undefined}>
                {o.held ? "Waits for you" : OPERATION_STATUS[o.status]}
                {o.tries > 1 && !o.finishedAt ? `, tried ${o.tries} times` : ""}
              </span>
              <span>{when(o.finishedAt ?? o.modifiedAt)}</span>
              {action?.(o)}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && !all && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          Show all {rows.length}
        </Button>
      )}
    </>
  );
}

function Section({ title, count, children, testId }: { title: string; count?: number; children: ReactNode; testId: string }) {
  return (
    <section className={card} aria-label={title} data-testid={testId}>
      <h2 className="font-semibold">
        {title}
        {count !== undefined && count > 0 && <span className="ml-2 text-sm font-normal text-muted-foreground">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

export function SyncCentre() {
  const { account, reload } = useDesktop();
  const { data: o, read } = useOverview();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (command: string, args: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    const { failure } = await callAccount(command, args);
    if (failure) setError(failureMessage(failure));
    setBusy(false);
    read();
    reload();
    return !failure;
  };
  const by = useMemo(() => {
    const open = (o?.operations ?? []).filter((x) => !x.finishedAt);
    return {
      failed: open.filter((x) => x.status === "failed"),
      up: open.filter((x) => x.type !== "download" && x.status !== "failed"),
      down: open.filter((x) => x.type === "download" && x.status !== "failed"),
      done: (o?.operations ?? []).filter((x) => x.finishedAt),
    };
  }, [o]);
  if (!o) return <p className="text-sm text-muted-foreground">Reading…</p>;
  const c = CONNECTION[o.connection.state];
  const signedIn = !!account?.account;
  const name = (id: string) => o.projects.find((p) => p.id === id)?.name ?? "A project";
  const live = o.states.filter((s) => !s.paused);
  const conflicts = live.filter((s) => s.conflicts.length && s.status === "conflict");
  const trashed = live.filter((s) => s.status === "deleted");
  const held = live.filter((s) => s.held > 0);
  const troubled = o.projects.filter((p) => p.state === "error" && !p.paused);
  const needs = conflicts.length + trashed.length + held.length + troubled.length + by.failed.length;

  return (
    <div className="space-y-6" data-testid="sync-centre">
      <section className={card} aria-label="Connection" data-testid="connection" data-state={o.connection.state}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-semibold">
              {c.title} {o.working && <Badge variant="info">{name(o.working)}</Badge>}
            </h2>
            <p className="text-sm text-muted-foreground">{c.text}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!signedIn || o.connection.state === "sign-in" ? (
              <a href="/sign-in/" className={buttonClasses("primary", "sm")}>
                Sign in
              </a>
            ) : (
              <>
                <Button size="sm" disabled={busy} onClick={() => void run("sync_all")} data-testid="sync-all">
                  Sync now
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("sync_pause_all", { on: !o.paused })} data-testid="sync-pause-all">
                  {o.paused ? "Go on" : "Pause all"}
                </Button>
              </>
            )}
          </div>
        </div>
        {signedIn && (
          <p className="text-xs text-muted-foreground" data-testid="last-synced">
            {o.lastSynchronized ? `Last successful sync: ${when(o.lastSynchronized)}.` : "Nothing was synced yet."}{" "}
            {(Object.entries(o.connection.parts) as [ServicePart, Found][]).map(([p, f]) => `${PART[p]}: ${FOUND[f]}`).join(" · ")}
            {o.connection.internet === false && " · No internet connection"}
          </p>
        )}
        {o.repairedAt && <Alert variant="info">Part of the list of waiting changes couldn&apos;t be read on {when(o.repairedAt)}. It was made again from your files, and none of them was lost.</Alert>}
        {error && <Alert variant="danger">{error}</Alert>}
      </section>

      {needs > 0 && (
        <Section title="Needs you" count={needs} testId="needs-you">
          {conflicts.map((s) => (
            <div key={s.project} className="space-y-2">
              <h3 className="text-sm font-medium">{name(s.project)}: both copies are kept until you choose</h3>
              <ConflictList state={s} />
            </div>
          ))}
          {held.map((s) => (
            <HeldDeletions key={s.project} id={s.project} n={s.held} name={name(s.project)} />
          ))}
          {trashed.map((s) => (
            <Alert key={s.project} variant="warning">
              <p>&ldquo;{name(s.project)}&rdquo; was moved to the trash on another device after you changed it here. This Mac&apos;s copy is untouched.</p>
              <Button size="sm" className="mt-2" disabled={busy} onClick={() => void run("sync_put_back", { id: s.project })}>
                Restore it there with my changes
              </Button>
            </Alert>
          ))}
          {troubled.map((p) => (
            <Alert key={p.id} variant="warning" data-testid="project-trouble">
              &ldquo;{p.name}&rdquo;: {p.message ?? "It couldn't be synced."} Your files are safe on this Mac, and the other projects go on.
            </Alert>
          ))}
          {by.failed.length > 0 && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">Refused by your account</h3>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("sync_retry", {})} data-testid="retry-all">
                  Try again
                </Button>
              </div>
              <Rows rows={by.failed} empty="" testId="failures" />
            </div>
          )}
        </Section>
      )}

      <Section title="Projects" count={o.projects.length} testId="centre-projects">
        <Projects rows={o.projects} working={o.working} copying={o.copying} signedIn={signedIn} busy={busy} run={run} />
      </Section>
      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="Waiting to be sent" count={by.up.length} testId="pending-uploads">
          <Rows rows={by.up} empty="Nothing. Everything you changed in your synced projects is in your account." testId="uploads" />
        </Section>
        <Section title="Waiting to be received" count={by.down.length} testId="pending-downloads">
          <Rows rows={by.down} empty="Nothing is waiting." testId="downloads" />
        </Section>
      </div>
      <Section title="Deleted in the last 30 days" count={o.deletedFiles.length} testId="deleted-files">
        {o.deletedFiles.length === 0 ? (
          <p className="text-sm text-muted-foreground">No deleted files. Files you delete from synced projects can be brought back here.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {o.deletedFiles.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-1.5" data-testid="deleted-file" data-path={f.path}>
                <span className="min-w-0">
                  <span className="break-all font-mono text-xs">{f.path}</span>{" "}
                  <span className="text-xs text-muted-foreground">
                    {f.projectName}, {size(f.bytes)}, {when(f.deletedAt)}
                    {f.source === "cloud" ? ", on another device" : ""}
                  </span>
                </span>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("sync_restore_deleted", { row: f.id })} data-testid="restore-deleted">
                  Bring back
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {by.done.length > 0 && (
        <details className={card}>
          <summary className="cursor-pointer font-semibold">Done lately</summary>
          <Rows rows={by.done} empty="" testId="done" />
        </details>
      )}
    </div>
  );
}

function Projects({ rows, working, copying, signedIn, busy, run }: { rows: Standing[]; working: string | null; copying: string[]; signedIn: boolean; busy: boolean; run: (command: string, args?: Record<string, unknown>) => Promise<boolean> }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No projects yet.</p>;
  return (
    <ul className="divide-y divide-border" data-testid="standings">
      {rows.map((p) => {
        const s = PROJECT_STATE[p.state];
        const linked = p.offline && p.state !== "local-only";
        const on = copying.includes(p.id);
        return (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm" data-testid="standing" data-project={p.id} data-state={p.state}>
            <div className="min-w-0">
              {p.offline && !p.trashed ? (
                <a href={designHref(p.id)} className="font-medium hover:underline">
                  {p.name}
                </a>
              ) : (
                <span className="font-medium">{p.name}</span>
              )}
              <div className="mt-0.5 flex flex-wrap gap-1.5">
                <Badge variant={p.paused || s.tone === "neutral" ? "neutral" : s.tone} title={s.title}>
                  {p.paused ? "Sync paused" : s.label}
                  {p.state === "pending" && p.pending > 1 ? `: ${p.pending}` : ""}
                </Badge>
                {p.cloudChanges && p.state !== "cloud-changes" && <Badge title={PROJECT_STATE["cloud-changes"].title}>Changes to receive</Badge>}
                {linked && <Badge title="This Mac has a copy, so it opens without a connection">{p.keepOffline ? "Always kept here" : "Available offline"}</Badge>}
                {p.archived && <Badge>Archived</Badge>}
                {p.trashed && <Badge>In the trash</Badge>}
                {p.folder && <Badge title={p.folder}>In its own folder</Badge>}
              </div>
              {p.syncedAt && <p className="mt-0.5 text-xs text-muted-foreground">Last the same as your account: {when(p.syncedAt)}</p>}
            </div>
            {signedIn && !p.trashed && (
              <span className="flex flex-wrap gap-1.5">
                {p.state === "cloud-only" ? (
                  <Button size="sm" variant="outline" disabled={busy || on} onClick={() => void run("sync_copy_here", { id: p.id }).then((done) => done && goTo(designHref(p.id)))} data-testid="centre-copy">
                    {on ? "Copying…" : "Copy to this Mac"}
                  </Button>
                ) : p.state === "local-only" || p.paused ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("sync_link", { id: p.id })} data-testid="centre-link">
                    {p.paused ? "Go on" : "Turn on Sync"}
                  </Button>
                ) : (
                  <>
                    <Button size="sm" variant="outline" disabled={busy || working === p.id} onClick={() => void run("sync_now", { id: p.id })} data-testid="centre-sync">
                      {working === p.id ? "Syncing…" : "Sync now"}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run("sync_pause", { id: p.id })}>
                      Pause
                    </Button>
                  </>
                )}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
