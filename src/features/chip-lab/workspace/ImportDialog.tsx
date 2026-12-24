"use client";

/**
 * Upload files or a ZIP, with a preview of what each file will do before anything is added.
 * "into": adds to the open project (an unsaved change like any other edit). "new": makes a new project.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { nameError } from "@/lib/chip-lab/designs";
import { cn } from "@/lib/utils/cn";
import { Dialog } from "../projects/Dialog";
import { extensionOf } from "../project-workspace/file-types";
import { MAX_PROJECT_FILES, projectTypeOf, DEFAULT_CONFIG, type ProjectType } from "./project-files";
import { applyImport, IMPORT_LIMITS, isWrapperFolder, planImport, PROJECT_ACCEPT, PROJECT_EXTENSIONS, readFiles, readZip, ZipError, type AppliedImport, type Candidate, type ClashChoice, type ImportRow } from "./project-import";

export interface ImportDialogProps {
  open: boolean;
  onClose: () => void;
  mode: "into" | "new";
  existing: Record<string, string>;
  folders: string[];
  /** Folder chosen in the explorer when the dialog was opened ("" = none). */
  folder?: string;
  /** Files already chosen (dropped on the window, or picked from the Mac app's menu). */
  initial?: File[];
  /** Does the import. Returns why it failed, or null. */
  onImport: (result: AppliedImport, project: { name: string; type: ProjectType }) => Promise<string | null> | string | null;
}

const field = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
const STATUS: Record<ImportRow["status"], { text: string; variant: "success" | "warning" | "neutral" | "danger" }> = {
  add: { text: "Add", variant: "success" },
  settings: { text: "Settings", variant: "success" },
  clash: { text: "Name in use", variant: "warning" },
  same: { text: "Already there", variant: "neutral" },
  "left-out": { text: "Left out", variant: "danger" },
};
const AUTO = "\u0000auto";

export function ImportDialog(p: ImportDialogProps) {
  const title = p.mode === "new" ? "Import a project" : "Upload files or a ZIP";
  return (
    <Dialog open={p.open} onClose={p.onClose} title={title} wide testId="import-dialog">
      {/* Mounted only while open, so every import starts clean. */}
      <ImportForm {...p} />
    </Dialog>
  );
}

function ImportForm({ mode, existing, folders, folder = "", initial, onClose, onImport }: ImportDialogProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ candidates: Candidate[]; outer: string | null; zip: boolean; label: string } | null>(null);
  const [busy, setBusy] = useState<null | "reading" | "importing">(null);
  const [error, setError] = useState<string | null>(null);
  const [strip, setStrip] = useState(true);
  const [target, setTarget] = useState(folder || AUTO);
  const [clash, setClash] = useState<ClashChoice>("keep-both");
  const [name, setName] = useState("");

  const pick = async (list: ArrayLike<File> | null) => {
    if (!list?.length) return;
    const files = Array.from(list);
    setError(null);
    setPicked(null);
    setBusy("reading");
    try {
      const zips = files.filter((f) => extensionOf(f.name) === "zip");
      if (zips.length && files.length > 1) throw new ZipError("Pick one ZIP on its own, or several files without a ZIP.");
      if (zips.length) {
        if (zips[0].size > IMPORT_LIMITS.maxZipBytes) throw new ZipError(`This archive is too big (${IMPORT_LIMITS.maxZipBytes / 1024 / 1024} MB at most).`);
        const z = await readZip(new Uint8Array(await zips[0].arrayBuffer()));
        setPicked({ candidates: z.candidates, outer: z.outerFolder, zip: true, label: zips[0].name });
        setStrip(isWrapperFolder(z.outerFolder));
        setTarget(folder);
        setName((n) => n || zips[0].name.replace(/\.zip$/i, "").replace(/[_-]+/g, " ").slice(0, 120));
      } else {
        setPicked({ candidates: await readFiles(files), outer: null, zip: false, label: `${files.length} file${files.length === 1 ? "" : "s"}` });
        setTarget(folder || AUTO);
      }
    } catch (e) {
      setError(e instanceof ZipError ? e.message : "This file couldn't be read.");
    }
    setBusy(null);
    if (inputRef.current) inputRef.current.value = "";
  };
  const pickRef = useRef(pick);
  useEffect(() => void pickRef.current(initial ?? null), [initial]);

  const plan = useMemo(
    () => (picked ? planImport(picked.candidates, { existing, folders, folder: target === AUTO ? null : target, strip: strip ? picked.outer : null, takeSettings: mode === "new" }) : null),
    [picked, existing, folders, target, strip, mode],
  );
  const result = useMemo(() => (plan ? applyImport(existing, plan, clash) : null), [plan, existing, clash]);
  const clashes = plan?.rows.filter((r) => r.status === "clash").length ?? 0;
  const count = (result?.added.length ?? 0) + (result?.replaced.length ?? 0);

  const submit = async () => {
    if (!result || result.problem || !count) return;
    if (mode === "new") {
      const bad = nameError(name);
      if (bad) return setError(bad);
    }
    setBusy("importing");
    setError(null);
    const e = await onImport(result, { name: name.trim(), type: projectTypeOf(DEFAULT_CONFIG, Object.keys(result.files)) });
    setBusy(null);
    if (e) setError(e);
  };

  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted-foreground">
        Pick one ZIP (its folders are kept) or several files. Accepted: {PROJECT_EXTENSIONS.map((e) => `.${e}`).join(", ")}. Up to {IMPORT_LIMITS.maxFileChars.toLocaleString("en-IN")} characters a file, {MAX_PROJECT_FILES} files and about 1 MB of text a
        project, 10 MB a ZIP. Files are read as text only; nothing in them is run.
      </p>
      <label className="block">
        <span className="sr-only">Files or ZIP</span>
        <input ref={inputRef} type="file" multiple accept={`.zip,${PROJECT_ACCEPT}`} onChange={(e) => void pick(e.target.files)} disabled={busy !== null} className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-muted file:px-3 file:py-1.5 file:text-sm file:text-foreground" data-testid="import-input" />
      </label>
      {busy === "reading" && <p className="text-muted-foreground">Reading…</p>}
      {plan && result && picked && (
        <div className="space-y-3" data-testid="import-preview">
          {mode === "new" && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Project name</span>
              <input className={field} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="import-name" />
            </label>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {mode === "into" && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">Put them in</span>
                <select className={field} value={target} onChange={(e) => setTarget(e.target.value)} data-testid="import-folder">
                  {!picked.zip && <option value={AUTO}>A folder by file type (rtl, include, tb, docs, config)</option>}
                  <option value="">Project root</option>
                  {folders.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {clashes > 0 && (
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">
                  {clashes} file{clashes === 1 ? "" : "s"} with a name already in use
                </span>
                <select className={field} value={clash} onChange={(e) => setClash(e.target.value as ClashChoice)} data-testid="import-clash">
                  <option value="keep-both">Keep both (the new one gets another name)</option>
                  <option value="replace">Replace the project&apos;s file</option>
                  <option value="skip">Skip the new one</option>
                </select>
              </label>
            )}
          </div>
          {picked.outer && (
            <label className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={strip} onChange={(e) => setStrip(e.target.checked)} data-testid="import-strip" />
              <span>
                Leave out the outer folder <span className="font-mono">{picked.outer}/</span>
              </span>
            </label>
          )}
          <ul className="max-h-64 divide-y divide-border overflow-auto rounded-md border border-border" aria-label="What will be imported">
            {plan.rows.map((r, i) => (
              <li key={i} className="flex items-start gap-2 px-2 py-1.5 text-xs" data-testid="import-row" data-status={r.status} data-path={r.path}>
                <Badge variant={STATUS[r.status].variant} className="shrink-0">
                  {r.status === "clash" ? (clash === "replace" ? "Replace" : clash === "skip" ? "Skip" : "Keep both") : STATUS[r.status].text}
                </Badge>
                <span className="min-w-0 flex-1">
                  <span className={cn("block break-all font-mono", r.status === "left-out" && "text-muted-foreground")}>{r.path || r.source}</span>
                  {r.note && <span className="block text-muted-foreground">{r.note}</span>}
                </span>
                {r.status !== "left-out" && <span className="shrink-0 text-muted-foreground">{r.text.length.toLocaleString("en-IN")} chars</span>}
              </li>
            ))}
          </ul>
          <p data-testid="import-summary">
            {count === 0 ? "Nothing to import." : `${count} file${count === 1 ? "" : "s"}${picked.zip ? ` from ${picked.label}` : ` of the ${picked.label} picked`} will be ${mode === "new" ? "in the new project" : result.replaced.length ? `added or replaced (${result.replaced.length} replaced)` : "added"}.`}
          </p>
          {result.problem && <Alert variant="danger">{result.problem}</Alert>}
        </div>
      )}
      {error && (
        <Alert variant="danger" data-testid="import-error">
          {error}
        </Alert>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void submit()} disabled={busy !== null || !result || !!result.problem || count === 0} data-testid="import-ok">
          {busy === "importing" ? "Importing…" : mode === "new" ? "Create project" : count ? `Add ${count} file${count === 1 ? "" : "s"}` : "Add files"}
        </Button>
      </div>
      <p className="sr-only" aria-live="polite">
        {plan ? `${count} files ready to import.` : ""}
      </p>
    </div>
  );
}
