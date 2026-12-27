"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { ConfirmDialog } from "../projects/DesignDialogs";
import { Dialog } from "../projects/Dialog";
import { designHref } from "../projects/DesignList";
import { cloudStore } from "../platform/cloud-store";
import { getVersion } from "../projects/DesignRepository";
import { makeZip } from "../projects/zip";
import { LANGUAGE_LABEL, MAX_FILE_CHARS, MAX_PROJECT_BYTES, MAX_PROJECT_FILES, projectBytes, PROJECT_FILE, ROLE_LABEL, isHeader, configAfterDelete, languageOf, movedConfig, parseConfig, pathProblem, renamePath, roleOf, serializeConfig } from "../workspace/project-files";
import { deleteWarnings, includeDirsAfterMove } from "../workspace/project-build";
import { applyImport, planImport, readFiles, type ClashChoice, type ImportPlan } from "../workspace/project-import";
import { ARTIFACT_EXTENSIONS, HDL_UPLOAD_EXTENSIONS, checkUpload, cleanDocPath, docNameFor, sha256Hex } from "./file-types";
import { deleteArtifact, downloadDocument, registerArtifact, removeDocuments, renameArtifact, uploadDocument, type ArtifactRow, type ProjectData } from "./project-data";
import { fileBase, saveBytes } from "./exports";
import { loadWorkspaceDraft, sameFileMap, workspaceDraftKey } from "../workspace/workspace-storage";
import { Card, DiffView, Field, bytesLabel, inputClass, readFileBytes, when } from "./ui";

type Client = SupabaseClient<Database>;
type Msg = { ok: boolean; text: string } | null;

function kindLabel(path: string): string {
  if (path === PROJECT_FILE) return ROLE_LABEL.config;
  if (isHeader(path)) return `${LANGUAGE_LABEL[languageOf(path)]} header`;
  const role = roleOf(path);
  return `${LANGUAGE_LABEL[languageOf(path)]} · ${ROLE_LABEL[role]}`;
}

function filesOf(data: ProjectData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries((data.design.files as Record<string, unknown>) ?? {})) if (typeof v === "string") out[k] = v;
  return out;
}


export function FilesSection({ db, userId, data, readOnly, reload }: { db: Client; userId: string; data: ProjectData; readOnly: boolean; reload: () => Promise<void> }) {
  const files = useMemo(() => filesOf(data), [data]);
  const paths = useMemo(() => Object.keys(files).sort(), [files]);
  const cfg = useMemo(() => parseConfig(files[PROJECT_FILE]), [files]);
  const [msg, setMsg] = useState<Msg>(null);
  /** An upload with files whose names are already in the project, waiting for a decision. */
  const [clash, setClash] = useState<{ plan: ImportPlan; problems: string[] } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ path: string; text: string } | null>(null);
  const [renaming, setRenaming] = useState<{ path: string; to: string; artifact?: ArtifactRow } | null>(null);
  const [deleting, setDeleting] = useState<{ path: string; artifact?: ArtifactRow } | null>(null);
  const [busy, setBusy] = useState(false);
  const [docKind, setDocKind] = useState<"document" | "generated" | "other">("document");
  const [docFolder, setDocFolder] = useState("docs");
  // Unsaved changes the editor keeps in this browser for this project: say so, since edits here make a newer copy.
  const [editorDraftAt, setEditorDraftAt] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void loadWorkspaceDraft(workspaceDraftKey(userId, data.design.id))
      .then((d) => live && setEditorDraftAt(d && !sameFileMap(d.files, files) ? d.updatedAt : null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [userId, data.design.id, files]);

  /** Saves a new files map, only if nobody saved the project in the meantime. */
  const store = useMemo(() => cloudStore(db, userId), [db, userId]);
  const saveFiles = async (next: Record<string, string>, label: string, renamed?: { from: string; to: string }): Promise<boolean> => {
    if (Object.keys(next).length > MAX_PROJECT_FILES) return setMsg({ ok: false, text: `A project can have at most ${MAX_PROJECT_FILES} files.` }), false;
    if (projectBytes(next) > MAX_PROJECT_BYTES) return setMsg({ ok: false, text: `The project's files together would be over ${MAX_PROJECT_BYTES.toLocaleString("en-IN")} bytes (about 1 MB), the most a project can hold.` }), false;
    setBusy(true);
    if (renamed) store.noteRename?.(data.design.id, renamed.from, renamed.to);
    let r = await store.saveDesign(data.design.id, data.design.revision, "save", { files: next, label });
    if (r.status === "conflict") {
      // Changes to other files, made elsewhere since this page loaded, are kept next to this one.
      const c = await store.compare!(data.design.id, data.design.revision).catch(() => null);
      const both = c?.merge(next);
      if (c && both && !both.conflicts.length) r = await store.saveDesign(data.design.id, c.latest.revision, "save", { files: both.files, label });
    }
    setBusy(false);
    if (r.status === "conflict") {
      setMsg({ ok: false, text: "The project was saved somewhere else (another tab, the editor or another device) since this page loaded, and the same file was changed there. Nothing was overwritten. The page now shows the newer copy; make your change again." });
      await reload();
      return false;
    }
    if (r.status !== "saved") return setMsg({ ok: false, text: r.status === "error" ? r.message : "The project couldn't be saved." }), false;
    setMsg({ ok: true, text: `${label}. Saved as revision ${r.revision}${r.version_created ? ` (version ${r.version_number})` : ""}.` });
    await reload();
    return true;
  };

  const uploadHdl = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const plan = planImport(await readFiles(Array.from(list)), { existing: files, folders: cfg.folders, folder: null });
    const problems = plan.rows.filter((r) => r.status === "left-out").map((r) => `${r.source}: ${r.note}`);
    // A file that is already in the project is replaced only after asking.
    if (plan.rows.some((r) => r.status === "clash")) return setClash({ plan, problems });
    await addPlanned(plan, "skip", problems);
  };

  const addPlanned = async (plan: ImportPlan, choice: ClashChoice, problems: string[]) => {
    setClash(null);
    const r = applyImport(files, plan, choice);
    const names = [...r.added, ...r.replaced];
    if (r.problem) problems = [...problems, r.problem];
    const saved = !r.problem && names.length > 0 && (await saveFiles(r.files, `Uploaded ${names.join(", ")}`));
    // If the save itself failed, its own message stays.
    if (problems.length && (saved || r.problem || !names.length)) setMsg({ ok: false, text: [saved ? `Uploaded ${names.join(", ")}.` : "", ...problems].filter(Boolean).join(" ") });
  };

  const uploadDocs = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const problems: string[] = [];
    let n = 0;
    setBusy(true);
    for (const f of Array.from(list)) {
      const bytes = await readFileBytes(f);
      const c = checkUpload(f.name, bytes, ARTIFACT_EXTENSIONS);
      if (!c.ok) {
        problems.push(`${f.name}: ${c.message}`);
        continue;
      }
      const path = cleanDocPath(`${docFolder.trim() ? `${docFolder.trim().replace(/^\/+|\/+$/g, "")}/` : ""}${docNameFor(f.name)}`);
      if (!path) {
        problems.push(`${f.name}: the folder name isn't allowed (letters, digits, spaces and _ . ( ) - only).`);
        continue;
      }
      if (data.artifacts.some((a) => a.path.toLowerCase() === path.toLowerCase())) {
        problems.push(`${path} already exists. Rename or delete the old one first.`);
        continue;
      }
      const up = await uploadDocument(db, userId, data.design.id, bytes, c.mime);
      if ("error" in up) {
        problems.push(`${f.name}: ${up.error}`);
        continue;
      }
      const r = await registerArtifact(db, data.design.id, { path, kind: docKind, storage_path: up.path, mime: c.mime, sha256: await sha256Hex(bytes) });
      if (r.error) {
        await removeDocuments(db, [up.path]);
        problems.push(`${f.name}: ${r.error}`);
        continue;
      }
      n++;
    }
    setBusy(false);
    setMsg(problems.length ? { ok: false, text: `${n ? `Uploaded ${n}. ` : ""}${problems.join(" ")}` } : { ok: true, text: `Uploaded ${n} file${n === 1 ? "" : "s"}.` });
    await reload();
  };

  const folders = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of paths) {
      const i = p.lastIndexOf("/");
      const dir = i > 0 ? p.slice(0, i) : "";
      m.set(dir, [...(m.get(dir) ?? []), p]);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [paths]);

  return (
    <div className="space-y-4">
      {msg && (
        <Alert variant={msg.ok ? "success" : "danger"} data-testid="files-message">
          {msg.text}
        </Alert>
      )}
      {editorDraftAt && !readOnly && (
        <Alert variant="warning" data-testid="files-editor-draft">
          The editor in this browser has unsaved changes to this project from {new Date(editorDraftAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}. Changes saved here make a newer copy; when you next open the editor it will show its draft and warn that the project was saved since. Save or discard that draft in the editor first if you want to avoid choosing between them.
        </Alert>
      )}
      <Card
        title="Design files"
        testId="files-design"
        actions={
          <>
            <ButtonLink href={designHref(data.design.id)} variant="outline" size="sm" data-testid="files-open-editor">
              Open in the editor
            </ButtonLink>
            <Button
              size="sm"
              variant="outline"
              disabled={selected.size === 0}
              data-testid="files-download-selected"
              onClick={() => saveBytes(makeZip([...selected].filter((p) => p in files).map((p) => ({ name: p, text: files[p] }))), `${fileBase(data.design.name)}-files.zip`, "application/zip")}
            >
              Download selected ({selected.size})
            </Button>
            {!readOnly && (
              <label className="inline-flex cursor-pointer items-center rounded-md bg-brand px-3 py-1.5 text-sm font-medium text-white hover:opacity-90">
                Upload HDL files
                <input
                  type="file"
                  multiple
                  className="sr-only"
                  accept={HDL_UPLOAD_EXTENSIONS.map((e) => `.${e}`).join(",")}
                  data-testid="files-upload-hdl"
                  onChange={(e) => {
                    const l = e.target.files;
                    void uploadHdl(l).finally(() => (e.target.value = ""));
                  }}
                />
              </label>
            )}
          </>
        }
      >
        <p className="mb-3 text-xs text-muted-foreground">
          Verilog and SystemVerilog sources, headers, include files and testbenches. Up to {MAX_PROJECT_FILES} files, {MAX_FILE_CHARS.toLocaleString("en-IN")} characters each. Every save keeps the earlier copy in the version history.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="w-8 py-1">
                  <input
                    type="checkbox"
                    aria-label="Select all files"
                    checked={selected.size > 0 && selected.size === paths.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(paths) : new Set())}
                    data-testid="files-select-all"
                  />
                </th>
                <th className="py-1">File</th>
                <th className="py-1">Kind</th>
                <th className="py-1">Size</th>
                <th className="py-1 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {folders.map(([dir, list]) => (
                <FolderRows
                  key={dir}
                  dir={dir}
                  list={list}
                  files={files}
                  selected={selected}
                  readOnly={readOnly}
                  onSelect={(p, on) => {
                    const s = new Set(selected);
                    if (on) s.add(p);
                    else s.delete(p);
                    setSelected(s);
                  }}
                  onEdit={(p) => setEditing({ path: p, text: files[p] })}
                  onRename={(p) => setRenaming({ path: p, to: p })}
                  onDelete={(p) => setDeleting({ path: p })}
                />
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title="Documents and generated files" testId="files-docs">
        <p className="mb-3 text-xs text-muted-foreground">
          Design documents and outputs you want to keep with the project (PDF, Word, Markdown, text, CSV, JSON, PNG, JPEG, ZIP, gzip; up to 10 MB each). Stored privately; only you can download them. Run logs and waveforms stay with their runs under Results.
        </p>
        {!readOnly && (
          <div className="mb-3 flex flex-wrap items-end gap-2">
            <Field label="Folder">
              <input className={`${inputClass} w-40`} value={docFolder} onChange={(e) => setDocFolder(e.target.value)} data-testid="docs-folder" />
            </Field>
            <Field label="Kind">
              <select className={inputClass} value={docKind} onChange={(e) => setDocKind(e.target.value as typeof docKind)} data-testid="docs-kind">
                <option value="document">Design document</option>
                <option value="generated">Generated output</option>
                <option value="other">Other</option>
              </select>
            </Field>
            <label className="inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">
              {busy ? "Uploading…" : "Upload files"}
              <input
                type="file"
                multiple
                className="sr-only"
                data-testid="docs-upload"
                onChange={(e) => {
                  const l = e.target.files;
                  void uploadDocs(l).finally(() => (e.target.value = ""));
                }}
              />
            </label>
          </div>
        )}
        {data.artifacts.length === 0 ? (
          <p className="text-sm text-muted-foreground">No documents yet.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {data.artifacts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="doc-row" data-path={a.path}>
                <span className="min-w-0">
                  <span className="font-mono text-xs">{a.path}</span> <Badge>{a.kind === "generated" ? "generated" : a.kind}</Badge>
                  <span className="block text-xs text-muted-foreground">
                    {a.mime} · {bytesLabel(a.bytes)} · added {when(a.created_at)}
                    {a.sha256 ? ` · SHA-256 ${a.sha256.slice(0, 12)}` : ""}
                  </span>
                </span>
                <span className="flex gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    data-testid="doc-download"
                    onClick={async () => {
                      const b = await downloadDocument(db, a.storage_path);
                      if (!b) return setMsg({ ok: false, text: "The file couldn't be downloaded." });
                      saveBytes(new Uint8Array(await b.arrayBuffer()), a.path.split("/").pop() ?? "file", a.mime);
                    }}
                  >
                    Download
                  </Button>
                  {!readOnly && (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => setRenaming({ path: a.path, to: a.path, artifact: a })} data-testid="doc-rename">
                        Rename
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDeleting({ path: a.path, artifact: a })} data-testid="doc-delete">
                        Delete
                      </Button>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <CompareRevisions db={db} data={data} files={files} />

      <Dialog open={!!editing} onClose={() => setEditing(null)} title={`Edit ${editing?.path ?? ""}`} wide testId="file-edit-dialog">
        {editing && (
          <div className="space-y-3">
            <textarea
              className={`${inputClass} min-h-[24rem] font-mono text-xs`}
              spellCheck={false}
              value={editing.text}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
              data-testid="file-edit-text"
            />
            <p className="text-xs text-muted-foreground">A quick text edit. For syntax colouring, checks, compiling and simulation use the editor.</p>
            <div className="flex gap-2">
              <Button
                disabled={busy || editing.text === files[editing.path]}
                data-testid="file-edit-save"
                onClick={async () => {
                  if (editing.text.length > MAX_FILE_CHARS) return setMsg({ ok: false, text: "That file is too long." });
                  if (await saveFiles({ ...files, [editing.path]: editing.text }, `Edited ${editing.path}`)) setEditing(null);
                }}
              >
                {busy ? "Saving…" : "Save"}
              </Button>
              <Button variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <Dialog open={!!renaming} onClose={() => setRenaming(null)} title={renaming?.artifact ? "Rename or move document" : "Rename or move file"} testId="file-rename-dialog">
        {renaming && (
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const to = renaming.to.trim();
              if (to === renaming.path) return setRenaming(null);
              if (renaming.artifact) {
                const clean = cleanDocPath(to);
                if (!clean) return setMsg({ ok: false, text: "That name isn't allowed (letters, digits, spaces and _ . ( ) - only; folders with /)." });
                const er = await renameArtifact(db, renaming.artifact.id, clean);
                setRenaming(null);
                setMsg(er ? { ok: false, text: er.includes("duplicate") || er.includes("unique") ? "Another document already has that name." : er } : { ok: true, text: `Renamed to ${clean}.` });
                await reload();
                return;
              }
              const problem = pathProblem(to, paths.filter((p) => p !== renaming.path), cfg.folders, "file");
              if (problem) return setMsg({ ok: false, text: problem });
              const r = renamePath(files, cfg.folders, renaming.path, to, "file");
              if (typeof r === "string") return setMsg({ ok: false, text: r });
              const moved = { ...r.files };
              // Keep the project settings pointing at the file (testbench, folders).
              let nextCfg = movedConfig(cfg, renaming.path, to, "file", r.folders);
              const dirs = includeDirsAfterMove({ files, dirs: cfg.includeDirs }, { files: r.files, dirs: nextCfg.includeDirs });
              if (dirs.length) nextCfg = { ...nextCfg, includeDirs: [...nextCfg.includeDirs, ...dirs] };
              if (PROJECT_FILE in moved || dirs.length) moved[PROJECT_FILE] = serializeConfig(nextCfg);
              if (await saveFiles(moved, `Renamed ${renaming.path} to ${to}`, { from: renaming.path, to })) setRenaming(null);
            }}
          >
            <Field label="New path" hint="Folders are separated by /.">
              <input className={inputClass} value={renaming.to} onChange={(e) => setRenaming({ ...renaming, to: e.target.value })} data-testid="file-rename-input" autoFocus />
            </Field>
            {!renaming.artifact && <p className="text-xs text-muted-foreground">Links from specifications use the old path and will show as missing until you link the new one.</p>}
            <Button type="submit" disabled={busy} data-testid="file-rename-save">
              Rename
            </Button>
          </form>
        )}
      </Dialog>

      <Dialog open={!!clash} onClose={() => setClash(null)} title="These names are already in the project" testId="file-clash-dialog">
        {clash && (
          <div className="space-y-4 text-sm">
            <ul className="list-disc pl-5 font-mono text-xs">
              {clash.plan.rows
                .filter((r) => r.status === "clash")
                .map((r) => (
                  <li key={r.path}>{r.path}</li>
                ))}
            </ul>
            <p className="text-muted-foreground">Replacing saves a new version; the current text stays in the version history.</p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => void addPlanned(clash.plan, "skip", clash.problems)} data-testid="file-clash-skip">
                Skip these
              </Button>
              <Button variant="outline" onClick={() => void addPlanned(clash.plan, "replace", clash.problems)} data-testid="file-clash-replace">
                Replace
              </Button>
              <Button onClick={() => void addPlanned(clash.plan, "keep-both", clash.problems)} data-testid="file-clash-keep">
                Keep both
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        title={deleting?.artifact ? "Delete this document?" : "Remove this file from the project?"}
        body={
          deleting?.artifact ? (
            <>{deleting.path} will be deleted from your private storage. This can&apos;t be undone.</>
          ) : (
            <>{deleting?.path} will be removed from the current files. Earlier versions in the version history keep it, and recorded runs are not changed.
              {deleting && deleteWarnings({ files, config: cfg }, deleting.path, "file").map((w) => (
                <span key={w} className="mt-1 block text-warning" data-testid="file-delete-warning">
                  {w}
                </span>
              ))}
            </>
          )
        }
        confirmLabel="Delete"
        danger
        testId="file-delete-dialog"
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          if (deleting.artifact) {
            const er = await deleteArtifact(db, deleting.artifact);
            setDeleting(null);
            setMsg(er ? { ok: false, text: er } : { ok: true, text: `Deleted ${deleting.path}.` });
            await reload();
            return;
          }
          const next = { ...files };
          delete next[deleting.path];
          if (PROJECT_FILE in next && deleting.path !== PROJECT_FILE) next[PROJECT_FILE] = serializeConfig(configAfterDelete(cfg, deleting.path, "file"));
          setDeleting(null);
          await saveFiles(next, `Removed ${deleting.path}`);
        }}
      />
    </div>
  );
}

function FolderRows({
  dir,
  list,
  files,
  selected,
  readOnly,
  onSelect,
  onEdit,
  onRename,
  onDelete,
}: {
  dir: string;
  list: string[];
  files: Record<string, string>;
  selected: Set<string>;
  readOnly: boolean;
  onSelect: (p: string, on: boolean) => void;
  onEdit: (p: string) => void;
  onRename: (p: string) => void;
  onDelete: (p: string) => void;
}) {
  return (
    <>
      <tr>
        <td colSpan={5} className="pt-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {dir || "Project folder"}
        </td>
      </tr>
      {list.map((p) => (
        <tr key={p} className="border-t border-border" data-testid="file-row" data-path={p}>
          <td className="py-1.5">
            <input type="checkbox" aria-label={`Select ${p}`} checked={selected.has(p)} onChange={(e) => onSelect(p, e.target.checked)} data-testid="file-select" />
          </td>
          <td className="py-1.5 font-mono text-xs">{p.slice(dir ? dir.length + 1 : 0)}</td>
          <td className="py-1.5 text-xs text-muted-foreground">{kindLabel(p)}</td>
          <td className="py-1.5 text-xs text-muted-foreground">{files[p].length.toLocaleString("en-IN")} chars</td>
          <td className="py-1.5 text-right">
            <span className="inline-flex flex-wrap justify-end gap-1">
              <Button size="sm" variant="ghost" onClick={() => saveBytes(files[p], p.split("/").pop() ?? p, "text/plain")} data-testid="file-download">
                Download
              </Button>
              {!readOnly && p !== PROJECT_FILE && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => onEdit(p)} data-testid="file-edit">
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onRename(p)} data-testid="file-rename">
                    Rename
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onDelete(p)} data-testid="file-delete">
                    Delete
                  </Button>
                </>
              )}
            </span>
          </td>
        </tr>
      ))}
    </>
  );
}

/** Compares two saved versions (or a version and the current files), file by file. */
function CompareRevisions({ db, data, files }: { db: Client; data: ProjectData; files: Record<string, string> }) {
  const [a, setA] = useState<string>(data.versions[1]?.id ?? "");
  const [b, setB] = useState<string>("current");
  const [fa, setFa] = useState<Record<string, string> | null>(null);
  const [fb, setFb] = useState<Record<string, string> | null>(null);
  const [file, setFile] = useState<string>("");
  useEffect(() => {
    let live = true;
    const load = async (id: string) => {
      if (!id) return null;
      if (id === "current") return files;
      const { data: v } = await getVersion(db, id);
      const out: Record<string, string> = {};
      for (const [k, t] of Object.entries(((v?.files ?? {}) as Record<string, unknown>) ?? {})) if (typeof t === "string") out[k] = t;
      return v ? out : null;
    };
    void Promise.all([load(a), load(b)]).then(([x, y]) => {
      if (!live) return;
      setFa(x);
      setFb(y);
    });
    return () => {
      live = false;
    };
  }, [db, a, b, files]);
  const changes = useMemo(() => {
    if (!fa || !fb) return [];
    const all = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].sort();
    return all.flatMap((p) => (!(p in fa) ? [{ p, what: "added" }] : !(p in fb) ? [{ p, what: "removed" }] : fa[p] !== fb[p] ? [{ p, what: "changed" }] : []));
  }, [fa, fb]);
  const option = (v: (typeof data.versions)[number]) => (
    <option key={v.id} value={v.id}>
      Version {v.version_number} · revision {v.design_revision} · {when(v.created_at)}
      {v.label ? ` · ${v.label}` : ""}
    </option>
  );
  return (
    <Card title="Compare revisions" testId="files-compare">
      {data.versions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No saved versions yet.</p>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Older">
              <select className={inputClass} value={a} onChange={(e) => setA(e.target.value)} data-testid="compare-a">
                <option value="">Choose a version</option>
                {data.versions.map(option)}
              </select>
            </Field>
            <Field label="Newer">
              <select className={inputClass} value={b} onChange={(e) => setB(e.target.value)} data-testid="compare-b">
                <option value="current">Current files</option>
                {data.versions.map(option)}
              </select>
            </Field>
          </div>
          {fa && fb && (
            <>
              <ul className="text-sm" data-testid="compare-changes">
                {changes.length === 0 && <li className="text-muted-foreground">The files are the same.</li>}
                {changes.map((c) => (
                  <li key={c.p}>
                    <button type="button" className="font-mono text-xs hover:underline" onClick={() => setFile(c.p)} data-testid="compare-file" data-path={c.p}>
                      {c.p}
                    </button>{" "}
                    <Badge variant={c.what === "added" ? "success" : c.what === "removed" ? "danger" : "warning"}>{c.what}</Badge>
                  </li>
                ))}
              </ul>
              {file && <DiffView a={fa[file] ?? ""} b={fb[file] ?? ""} testId="compare-diff" />}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
