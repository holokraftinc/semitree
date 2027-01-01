"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Dialog } from "../projects/Dialog";
import { usePlatform } from "../platform/platform";
import type { TrashRow } from "../platform/project-store";
import { listDetachedReports, type ReportListRow } from "./project-data";
import { fileBase } from "./exports";
import { ReportDownloads } from "./ResultsSection";
import { inputClass, when } from "./ui";

/**
 * The Chip Lab home page's trash: projects moved there can be restored or deleted forever (typing the name, with
 * the choice to keep their verification reports, which is the default). Reports kept from deleted projects are
 * listed below with their downloads.
 */
export function TrashSection({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const { db } = useAuth();
  const { store, cloud } = usePlatform();
  const [rows, setRows] = useState<TrashRow[]>([]);
  const [reports, setReports] = useState<ReportListRow[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [purging, setPurging] = useState<TrashRow | null>(null);
  const [confirm, setConfirm] = useState("");
  const [keepReports, setKeepReports] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!store) return;
    // Reports kept from deleted projects are an account feature.
    const [t, r] = await Promise.all([store.listTrash(), db ? listDetachedReports(db) : null]);
    setRows(t.data ?? []);
    setReports((r?.data ?? []) as ReportListRow[]);
  }, [store, db]);
  useEffect(() => void load(), [load, refreshKey]);

  if (!store || (rows.length === 0 && reports.length === 0 && !msg)) return null;
  return (
    <section aria-labelledby="trash-title" className="space-y-3" data-testid="trash">
      <h2 id="trash-title" className="text-xl font-bold tracking-tight">
        Trash
      </h2>
      {msg && (
        <Alert variant={msg.ok ? "success" : "danger"} data-testid="trash-message">
          {msg.text}
        </Alert>
      )}
      {rows.length > 0 ? (
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm" data-testid="trash-row" data-design-id={r.id}>
              <span>
                <span className="font-medium">{r.name}</span> <span className="text-muted-foreground">· moved to the trash {when(r.deleted_at)}</span>
              </span>
              <span className="flex gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  data-testid="trash-restore"
                  onClick={async () => {
                    const e = await store.trashDesign(r.id, false);
                    setMsg(e ? { ok: false, text: e } : { ok: true, text: `Restored "${r.name}".` });
                    await load();
                    onChanged();
                  }}
                >
                  Restore
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  data-testid="trash-purge"
                  onClick={() => {
                    setPurging(r);
                    setConfirm("");
                    setKeepReports(true);
                  }}
                >
                  Delete forever
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">The trash is empty.</p>
      )}
      {db && reports.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-3" data-testid="trash-reports">
          <p className="mb-1 text-sm font-medium">Verification reports kept from deleted projects</p>
          <ul className="divide-y divide-border text-sm">
            {reports.map((rep) => (
              <li key={rep.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5" data-testid="trash-report">
                <span>
                  {rep.title} <span className="text-muted-foreground">· {rep.project_name} · {when(rep.created_at)}</span>
                </span>
                <ReportDownloads db={db} id={rep.id} base={`${fileBase(rep.project_name)}-verification-${rep.created_at.slice(0, 10)}`} onError={(t) => setMsg({ ok: false, text: t })} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <Dialog open={!!purging} onClose={() => setPurging(null)} title="Delete this project forever?" testId="purge-dialog">
        {purging && (
          <form
            className="space-y-3 text-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              const r = await store.purgeDesign(purging.id, confirm, keepReports);
              setBusy(false);
              if ("error" in r) return setMsg({ ok: false, text: r.error });
              setPurging(null);
              setMsg({ ok: true, text: `Deleted "${purging.name}" forever.${r.reportsKept ? ` ${r.reportsKept} verification report${r.reportsKept === 1 ? " was" : "s were"} kept.` : ""}` });
              await load();
            }}
          >
            <p>
              &ldquo;{purging.name}&rdquo; and everything in it will be deleted: files, saved versions, {cloud && "specifications and their uploaded files, documents, "}recorded runs with their logs and waveforms{cloud && ", and its share links"}. This can&apos;t be undone.
            </p>
            <p className="text-muted-foreground">{cloud ? "A linked GitHub repository is not touched: only the link to it goes." : "If this project is a folder you opened from this Mac, the folder and its files stay where they are."}</p>
            {cloud && (
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={keepReports} onChange={(e) => setKeepReports(e.target.checked)} data-testid="purge-keep-reports" />
                <span>Keep its verification reports (recommended: they are the record of what was verified and how)</span>
              </label>
            )}
            <label className="block space-y-1">
              <span>
                Type <strong>{purging.name}</strong> to confirm
              </span>
              <input className={inputClass} value={confirm} onChange={(e) => setConfirm(e.target.value)} data-testid="purge-confirm" autoComplete="off" />
            </label>
            <Button type="submit" variant="danger" disabled={busy || confirm.trim() !== purging.name.trim()} data-testid="purge-submit">
              {busy ? "Deleting…" : "Delete forever"}
            </Button>
          </form>
        )}
      </Dialog>
    </section>
  );
}
