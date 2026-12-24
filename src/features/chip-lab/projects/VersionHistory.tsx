"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { editorLanguage, splitDesignFiles } from "@/components/chip-lab/editor/design-files";
import { EDITOR_FILE_KINDS, EDITOR_FILE_LABELS, type EditorFileKind } from "@/components/chip-lab/editor/editor-types";
import { cn } from "@/lib/utils/cn";
import { place } from "@/features/chip-lab/platform/words";
import { ReadOnlyCode } from "../sharing/ReadOnlyCode";
import { Dialog } from "./Dialog";
import { usePlatform } from "../platform/platform";
import { VERSION_REASON_TEXT, type VersionListRow, type VersionRow } from "./DesignRepository";
import { designZip, saveToDevice, zipBaseName } from "./DesignStorage";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/**
 * The design's version history (newest first, up to 30 kept). Pick a version to look at it read-only, download it,
 * or restore it. Restoring is done by the design page, which first keeps any unsaved editor work as a version.
 */
export function VersionHistory({
  open,
  onClose,
  designId,
  language,
  currentVersion,
  onRestore,
}: {
  open: boolean;
  onClose: () => void;
  designId: string;
  language: string;
  currentVersion: number;
  /** Restores the version; resolves an error message, or null on success (the page closes the dialog). */
  onRestore: (v: VersionListRow) => Promise<string | null>;
}) {
  const { store } = usePlatform();
  const [rows, setRows] = useState<VersionListRow[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [picked, setPicked] = useState<VersionRow | null>(null);
  const [tab, setTab] = useState<EditorFileKind>("design");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lang = editorLanguage(language);

  const load = useCallback(async () => {
    if (!store) return;
    const { data, error } = await store.listVersions(designId);
    setLoadError(!!error);
    setRows((data as VersionListRow[] | null) ?? []);
  }, [store, designId]);

  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setError(null);
    void load();
  }, [open, load]);

  const pick = async (v: VersionListRow) => {
    if (!store) return;
    setError(null);
    const { data } = await store.getVersion(v.id);
    setPicked(data ?? null);
    setTab("design");
  };

  const files = picked ? splitDesignFiles(picked.files, lang, picked.top_module ?? "design") : null;

  return (
    <Dialog open={open} onClose={onClose} title="Version history" wide testId="history-dialog">
      <p className="mb-3 text-sm text-muted-foreground">
        Each Save adds a version; autosave adds one at most every 10 minutes. The newest 30 are kept. Restoring brings back a version&apos;s files as a new version, so nothing is lost.
      </p>
      {loadError && <Alert variant="warning">The history couldn&apos;t be loaded. {place.check}</Alert>}
      {error && (
        <Alert variant="danger" className="mb-3">
          {error}
        </Alert>
      )}
      <div className="grid gap-4 md:grid-cols-[minmax(0,15rem)_1fr]">
        <ul className="max-h-[40dvh] divide-y divide-border overflow-y-auto rounded-lg border border-border md:max-h-[60dvh]" data-testid="history-list">
          {rows === null && <li className="p-3 text-sm text-muted-foreground">Loading…</li>}
          {rows?.map((v) => (
            <li key={v.id}>
              <button
                type="button"
                onClick={() => void pick(v)}
                data-testid="history-item"
                data-version={v.version_number}
                className={cn("w-full px-3 py-2 text-left text-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", picked?.id === v.id && "bg-muted")}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium">Version {v.version_number}</span>
                  {v.version_number === currentVersion && <Badge>Current</Badge>}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {v.label ?? VERSION_REASON_TEXT[v.reason] ?? v.reason} · {when(v.created_at)}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0">
          {!picked || !files ? (
            <p className="rounded-lg border border-dashed border-border p-6 text-sm text-muted-foreground">Pick a version to see its code.</p>
          ) : (
            <div className="space-y-3" data-testid="history-preview">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div role="tablist" aria-label="Files" className="flex gap-1">
                  {EDITOR_FILE_KINDS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      role="tab"
                      aria-selected={tab === k}
                      onClick={() => setTab(k)}
                      className={cn("-mb-px border-b-2 px-3 py-1.5 text-sm font-medium", tab === k ? "border-brand" : "border-transparent text-muted-foreground")}
                    >
                      {EDITOR_FILE_LABELS[k]}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => saveToDevice(`${zipBaseName(picked.name)}-v${picked.version_number}.zip`, designZip({ name: `${picked.name} (version ${picked.version_number})`, top: picked.top_module, language, files: picked.files as Record<string, string> }), "application/zip")}
                    data-testid="history-download"
                  >
                    Download ZIP
                  </Button>
                  <Button
                    size="sm"
                    disabled={busy || picked.version_number === currentVersion}
                    data-testid="history-restore"
                    onClick={async () => {
                      setBusy(true);
                      setError(null);
                      const r = rows?.find((x) => x.id === picked.id);
                      const err = r ? await onRestore(r) : "That version is gone.";
                      setBusy(false);
                      if (err) setError(err);
                    }}
                  >
                    {busy ? "Restoring…" : `Restore version ${picked.version_number}`}
                  </Button>
                </div>
              </div>
              <div className="h-[40dvh] overflow-hidden rounded-lg border border-border md:h-[50dvh]">
                <ReadOnlyCode key={`${picked.id}-${tab}`} text={files[tab].text} language={lang} label={`${EDITOR_FILE_LABELS[tab]} in version ${picked.version_number}`} />
              </div>
              <p className="text-xs text-muted-foreground">{files[tab].path}</p>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
