"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { callAccount, failureMessage } from "../lib/account";
import { call, messageOf } from "../lib/bridge";
import { size } from "./ImportPreview";
import { useDesktop } from "./Shell";

const card = "space-y-3 rounded-xl border border-border bg-card p-4";
const big = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : size(n));

interface ProjectSize {
  id: string;
  name: string;
  folder: string | null;
  trashed: boolean;
  linked: boolean;
  /** The account has a copy. */
  inAccount: boolean;
  keepOffline: boolean;
  runs: number;
  source: number;
  waves: number;
  artifacts: number;
  otherFiles: number;
  git: number;
}
interface Report {
  localProjects: number;
  cachedProjects: number;
  source: number;
  waves: number;
  artifacts: number;
  otherFiles: number;
  pending: number;
  pendingChanges: number;
  disposable: number;
  records: number;
  backups: number;
  total: number;
  free: number | null;
  projects: ProjectSize[];
}

/** What Chip Lab takes on this Mac, and what of it can go. Nothing here ever changes the account. */
export function StorageManager() {
  const { account, reload } = useDesktop();
  const [r, setR] = useState<Report | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [days, setDays] = useState(30);
  const [removing, setRemoving] = useState<ProjectSize | null>(null);
  const read = useCallback(() => void call<Report>("storage_report").then(setR, (e) => setMessage({ ok: false, text: messageOf(e) })), []);
  useEffect(read, [read]);
  const act = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    await work().then((text) => text && setMessage({ ok: true, text }), (e) => setMessage({ ok: false, text: messageOf(e) }));
    setBusy(false);
    read();
    reload();
  };
  const freed = (n: number) => (n ? `${big(n)} came free.` : "There was nothing to remove.");
  if (!r) return message ? <Alert variant="danger">{message.text}</Alert> : <p className="text-sm text-muted-foreground">Measuring…</p>;
  const facts: [string, string, string][] = [
    ["Projects on this Mac only", String(r.localProjects), "local-projects"],
    ["Copies of projects in your account", String(r.cachedProjects), "cached-projects"],
    ["Source files", big(r.source), "source"],
    ["Waveforms", big(r.waves), "waves"],
    ["Other results of runs", big(r.artifacts), "artifacts"],
    ["Other files and Git history", big(r.otherFiles), "other"],
    ["The app's records and their copies", big(r.records + r.backups), "records"],
    ["Changes waiting to be sent", r.pendingChanges ? `${r.pendingChanges}, ${big(r.pending)}` : "None", "pending"],
    ["Used by Chip Lab", big(r.total), "total"],
    ["Free on this disk", r.free === null ? "Not known" : big(r.free), "free"],
  ];
  return (
    <div className="space-y-6" data-testid="storage-manager">
      {message && (
        <Alert variant={message.ok ? "success" : "danger"} data-testid="storage-message">
          {message.text}
        </Alert>
      )}
      <section className={card} aria-label="Storage on this Mac">
        <h2 className="font-semibold">On this Mac</h2>
        <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
          {facts.map(([label, value, id]) => (
            <div key={id} className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums" data-testid={`storage-${id}`}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">Files in folders of your own are not counted: they are yours, and Chip Lab never deletes from them.</p>
      </section>
      <section className={card} aria-label="Make room">
        <h2 className="font-semibold">Make room</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="flex items-center gap-2">
            Remove waveforms and other results older than
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="rounded-md border border-input bg-background px-2 py-1" data-testid="artifact-days">
              <option value={7}>7 days</option>
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={0}>today</option>
            </select>
          </label>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => call<number>("storage_remove_artifacts", { days }).then(freed))} data-testid="remove-artifacts">
            Remove
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">The list of runs and their outcomes stay, and each project&apos;s newest run keeps everything. Waveforms can be made again by simulating again.</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Clear caches{r.disposable ? ` (at least ${big(r.disposable)})` : ""}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => call<number>("storage_clear_caches").then(freed))} data-testid="clear-caches">
            Clear
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Half-finished downloads, old undo states and the list of what was already synced. No project, version or unsent change is touched.</p>
      </section>
      <section className={card} aria-label="By project">
        <h2 className="font-semibold">By project</h2>
        <ul className="divide-y divide-border" data-testid="storage-projects">
          {[...r.projects]
            .sort((a, b) => weight(b) - weight(a))
            .map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm" data-testid="storage-project" data-project={p.id}>
                <div className="min-w-0">
                  <p className="font-medium">
                    {p.name} {p.trashed && <Badge>In the trash</Badge>} {!p.inAccount && <Badge>On this Mac only</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {big(weight(p))}
                    {p.folder ? ", its files are in a folder of yours" : `, of it ${big(p.source)} source`}
                    {p.waves > 0 && `, ${big(p.waves)} waveforms`}
                  </p>
                </div>
                {p.linked && account?.account && (
                  <span className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-1.5 text-xs">
                      <input type="checkbox" checked={p.keepOffline} disabled={busy} onChange={(e) => void act(() => call("storage_keep_offline", { id: p.id, on: e.target.checked }).then(() => null))} className="h-4 w-4 accent-[rgb(var(--brand))]" data-testid="keep-offline" />
                      Always keep on this Mac
                    </label>
                    {!p.folder && !p.trashed && p.inAccount && (
                      <Button size="sm" variant="outline" disabled={busy || p.keepOffline} onClick={() => setRemoving(p)} data-testid="remove-copy">
                        Remove from this Mac…
                      </Button>
                    )}
                  </span>
                )}
              </li>
            ))}
        </ul>
        {!r.projects.length && <p className="text-sm text-muted-foreground">No projects yet.</p>}
      </section>
      <Dialog open={!!removing} onClose={() => setRemoving(null)} title={`Remove ${removing?.name ?? ""} from this Mac`} testId="remove-copy-dialog">
        {removing && <RemoveCopy project={removing} onClose={() => setRemoving(null)} onDone={() => (setRemoving(null), setMessage({ ok: true, text: `${removing.name} is not on this Mac any more. It is in your account, and you can copy it here again.` }), read(), reload())} />}
      </Dialog>
    </div>
  );
}
const weight = (p: ProjectSize) => p.source + p.waves + p.artifacts + p.otherFiles + p.git;

function RemoveCopy({ project: p, onClose, onDone }: { project: ProjectSize; onClose: () => void; onDone: () => void }) {
  const [only, setOnly] = useState<string[] | null>(null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const look = useCallback(() => void call<string[]>("storage_only_here", { id: p.id }).then(setOnly, (e) => setError(messageOf(e))), [p.id]);
  useEffect(look, [look]);
  const remove = async () => {
    setBusy(true);
    setError(null);
    const { failure } = await callAccount("storage_remove_copy", { id: p.id, confirm: only?.length ? typed : null });
    setBusy(false);
    if (!failure) return onDone();
    setError(failureMessage(failure));
    look();
  };
  return (
    <div className="space-y-3 text-sm">
      <p>
        Your account keeps the project with all its versions. This Mac&apos;s copy goes, with {p.runs ? `the results of its ${p.runs} run${p.runs === 1 ? "" : "s"}` : "what was made from it here"}. Before anything is removed, Chip Lab sends what is waiting and checks that your account has the same files.
      </p>
      <p>Afterwards you need a connection to open it, until you copy it here again.</p>
      {error && <Alert variant="danger">{error}</Alert>}
      {!!only?.length && (
        <Alert variant="warning" data-testid="only-here">
          <p>Only this Mac has {only.join(", ")}. That can&apos;t be brought back.</p>
          <label className="mt-2 block">
            Type <strong>{p.name}</strong> to remove it anyway
            <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 w-full rounded-md border border-input bg-background px-3 py-1.5" data-testid="remove-copy-name" />
          </label>
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" variant="danger" disabled={busy || only === null || (only.length > 0 && typed.trim() !== p.name.trim())} onClick={() => void remove()} data-testid="remove-copy-confirm">
          {busy ? "Checking…" : "Remove from this Mac"}
        </Button>
      </div>
    </div>
  );
}
