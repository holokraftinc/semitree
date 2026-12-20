"use client";

import { useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "../projects/DesignDialogs";
import { isHdl, isHeader, roleOf } from "../workspace/project-files";
import { extractSpecText } from "./extract-text";
import { checkUpload, sha256Hex, SPEC_EXTENSIONS, SPEC_MIME_BY_EXT } from "./file-types";
import {
  addSpecVersion,
  createSpec,
  deleteSpec,
  downloadDocument,
  linkSpec,
  readSpecVersion,
  removeDocuments,
  updateSpec,
  uploadDocument,
  type NewSpecVersion,
  type ProjectData,
  type SpecRow,
  type SpecVersionRow,
} from "./project-data";
import { saveBytes } from "./exports";
import { Card, DiffView, Field, TextBlock, bytesLabel, inputClass, readFileBytes, when } from "./ui";

type Client = SupabaseClient<Database>;
type Msg = { ok: boolean; text: string } | null;

const STATUS_LABEL: Record<string, string> = { draft: "Draft", "in-review": "In review", approved: "Approved", obsolete: "Obsolete" };
const ACCEPT = Object.keys(SPEC_EXTENSIONS).map((e) => `.${e}`).join(",");

/** Reads, checks, uploads and extracts one specification file; returns the version to record. */
async function prepareUpload(db: Client, userId: string, designId: string, file: File): Promise<{ version: NewSpecVersion } | { error: string }> {
  const bytes = await readFileBytes(file);
  const c = checkUpload(file.name, bytes, SPEC_MIME_BY_EXT);
  if (!c.ok) return { error: c.message };
  const ex = await extractSpecText(bytes, c.mime);
  const up = await uploadDocument(db, userId, designId, bytes, c.mime);
  if ("error" in up) return { error: up.error };
  return {
    version: {
      source: "upload",
      body: ex.text,
      body_format: c.mime === "text/markdown" ? "markdown" : "text",
      extraction: ex.extraction,
      extraction_note: ex.note,
      file_name: file.name.slice(0, 200),
      file_path: up.path,
      file_mime: c.mime,
      file_bytes: bytes.length,
      file_sha256: await sha256Hex(bytes),
    },
  };
}

function NewSpecForm({ db, userId, data, onDone }: { db: Client; userId: string; data: ProjectData; onDone: (id: string | null, msg: Msg) => void }) {
  const [title, setTitle] = useState("");
  const [folder, setFolder] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<"write" | "upload">("write");
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    setErr(null);
    if (!title.trim()) return setErr("Give the specification a title.");
    setBusy(true);
    let v: NewSpecVersion;
    if (mode === "upload") {
      if (!file) {
        setBusy(false);
        return setErr("Choose a PDF, Markdown, TXT or DOCX file.");
      }
      const r = await prepareUpload(db, userId, data.design.id, file);
      if ("error" in r) {
        setBusy(false);
        return setErr(r.error);
      }
      v = r.version;
    } else {
      if (!body.trim()) {
        setBusy(false);
        return setErr("Write the specification text, or upload a file.");
      }
      v = { source: "written", body, body_format: "markdown" };
    }
    const res = await createSpec(db, data.design.id, title, description, folder.trim().replace(/^\/+|\/+$/g, ""), v);
    setBusy(false);
    if (res.error || !res.data) {
      if (v.file_path) await removeDocuments(db, [v.file_path]);
      return setErr(res.error ?? "The specification couldn't be created.");
    }
    onDone(res.data.spec_id, { ok: true, text: `Created "${title.trim()}"${v.source === "upload" && !v.body ? " (no text could be taken from the file; it is kept as uploaded)" : ""}.` });
  };
  return (
    <Card title="New specification" testId="spec-new">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title">
            <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} data-testid="spec-new-title" />
          </Field>
          <Field label="Folder" hint="Optional, like interfaces/bus">
            <input className={inputClass} value={folder} onChange={(e) => setFolder(e.target.value)} maxLength={100} data-testid="spec-new-folder" />
          </Field>
        </div>
        <Field label="Description">
          <input className={inputClass} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} data-testid="spec-new-description" />
        </Field>
        <div className="flex gap-3 text-sm" role="radiogroup" aria-label="How to add the text">
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={mode === "write"} onChange={() => setMode("write")} data-testid="spec-new-mode-write" /> Write it here
          </label>
          <label className="flex items-center gap-1.5">
            <input type="radio" checked={mode === "upload"} onChange={() => setMode("upload")} data-testid="spec-new-mode-upload" /> Upload a file
          </label>
        </div>
        {mode === "write" ? (
          <Field label="Text (Markdown or plain text)">
            <textarea className={`${inputClass} min-h-40 font-mono text-xs`} value={body} onChange={(e) => setBody(e.target.value)} data-testid="spec-new-body" />
          </Field>
        ) : (
          <Field label="File" hint="PDF, Markdown, TXT or DOCX, up to 10 MB. Only the text is taken out; nothing in the file is run. The original file is kept privately.">
            <input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="spec-new-file" className="text-sm" />
          </Field>
        )}
        {err && (
          <Alert variant="danger" data-testid="spec-new-error">
            {err}
          </Alert>
        )}
        <div className="flex gap-2">
          <Button onClick={() => void submit()} disabled={busy} data-testid="spec-new-create">
            {busy ? (mode === "upload" ? "Reading the file…" : "Creating…") : "Create specification"}
          </Button>
          <Button variant="ghost" onClick={() => onDone(null, null)}>
            Cancel
          </Button>
        </div>
      </div>
    </Card>
  );
}

function SpecDetail({ db, userId, data, spec, readOnly, onChanged }: { db: Client; userId: string; data: ProjectData; spec: SpecRow; readOnly: boolean; onChanged: (msg: Msg, gone?: boolean) => void }) {
  const versions = useMemo(() => data.specVersions.filter((v) => v.spec_id === spec.id).sort((a, b) => b.version_number - a.version_number), [data.specVersions, spec.id]);
  const [shownId, setShownId] = useState<string | null>(null);
  const [shown, setShown] = useState<SpecVersionRow | null>(null);
  const [compareId, setCompareId] = useState<string>("");
  const [compare, setCompare] = useState<SpecVersionRow | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [details, setDetails] = useState({ title: spec.title, description: spec.description, folder: spec.folder, status: spec.status });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const current = versions[0];
  const viewId = shownId ?? current?.id ?? null;

  useEffect(() => {
    setDetails({ title: spec.title, description: spec.description, folder: spec.folder, status: spec.status });
  }, [spec]);
  useEffect(() => {
    let live = true;
    if (!viewId) return;
    void readSpecVersion(db, viewId).then(({ data: v }) => live && setShown(v ?? null));
    return () => {
      live = false;
    };
  }, [db, viewId]);
  useEffect(() => {
    let live = true;
    if (!compareId) return setCompare(null);
    void readSpecVersion(db, compareId).then(({ data: v }) => live && setCompare(v ?? null));
    return () => {
      live = false;
    };
  }, [db, compareId]);

  const files = Object.keys(filesOfData(data)).sort();
  const designFiles = files.filter((p) => (isHdl(p) || isHeader(p)) && roleOf(p) !== "testbench");
  const testbenches = files.filter((p) => roleOf(p) === "testbench");
  const linked = (kind: string, target: string) => data.links.some((l) => l.spec_id === spec.id && l.kind === kind && l.target === target);

  const saveText = async (v: NewSpecVersion) => {
    setBusy(true);
    setErr(null);
    const r = await addSpecVersion(db, spec.id, spec.current_version, v);
    setBusy(false);
    if (r.error || !r.data) {
      if (v.file_path) await removeDocuments(db, [v.file_path]);
      return setErr(r.error ?? "The new version couldn't be saved.");
    }
    if (r.data.status === "conflict") {
      if (v.file_path) await removeDocuments(db, [v.file_path]);
      return setErr(`Someone (or another tab) saved version ${r.data.current_version} in the meantime. Your text was not saved over it: reload, then apply your change again.`);
    }
    setEditing(false);
    setShownId(null);
    onChanged({ ok: true, text: `Saved version ${r.data.version_number} of "${spec.title}".` });
  };

  return (
    <div className="space-y-4" data-testid="spec-detail" data-spec-id={spec.id}>
      <Card
        title={spec.title}
        actions={
          !readOnly && (
            <Button variant="ghost" size="sm" onClick={() => setDeleting(true)} data-testid="spec-delete">
              Delete
            </Button>
          )
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Title">
            <input className={inputClass} disabled={readOnly} value={details.title} onChange={(e) => setDetails({ ...details, title: e.target.value })} data-testid="spec-title" />
          </Field>
          <Field label="Folder">
            <input className={inputClass} disabled={readOnly} value={details.folder} onChange={(e) => setDetails({ ...details, folder: e.target.value })} data-testid="spec-folder" />
          </Field>
          <Field label="Description">
            <input className={inputClass} disabled={readOnly} value={details.description} onChange={(e) => setDetails({ ...details, description: e.target.value })} data-testid="spec-description" />
          </Field>
          <Field label="Status" hint="The document's own status. It doesn't say anything about verification.">
            <select className={inputClass} disabled={readOnly} value={details.status} onChange={(e) => setDetails({ ...details, status: e.target.value })} data-testid="spec-status">
              {Object.entries(STATUS_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {!readOnly && (
          <Button
            className="mt-3"
            size="sm"
            variant="outline"
            disabled={busy}
            data-testid="spec-save-details"
            onClick={async () => {
              setBusy(true);
              const e = await updateSpec(db, spec.id, { ...details, folder: details.folder.trim().replace(/^\/+|\/+$/g, "") });
              setBusy(false);
              if (e) setErr(e);
              else onChanged({ ok: true, text: "Details saved." });
            }}
          >
            Save details
          </Button>
        )}
      </Card>

      <Card title={shown ? `Version ${shown.version_number}${shown.id === current?.id ? " (current)" : ""}` : "Text"} testId="spec-text">
        {shown && (
          <p className="mb-2 text-xs text-muted-foreground" data-testid="spec-version-meta">
            {shown.source === "upload" ? `Uploaded ${shown.file_name} (${bytesLabel(shown.file_bytes)})` : "Written in Chip Lab"} · {when(shown.created_at)}
            {shown.note ? ` · ${shown.note}` : ""} · text SHA-256 {shown.body_sha256.slice(0, 12)}
            {shown.extraction_note ? <span className="block">{shown.extraction_note}</span> : null}
          </p>
        )}
        {editing ? (
          <div className="space-y-2">
            <textarea className={`${inputClass} min-h-60 font-mono text-xs`} value={draft} onChange={(e) => setDraft(e.target.value)} data-testid="spec-edit-body" />
            <input className={inputClass} placeholder="What changed (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} data-testid="spec-edit-note" />
            <div className="flex gap-2">
              <Button size="sm" disabled={busy || !draft.trim()} onClick={() => void saveText({ source: "written", body: draft, body_format: "markdown", note })} data-testid="spec-edit-save">
                {busy ? "Saving…" : "Save as a new version"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <TextBlock text={shown?.body ?? ""} testId="spec-body" />
        )}
        {!editing && (
          <div className="mt-3 flex flex-wrap gap-2">
            {!readOnly && (
              <Button
                size="sm"
                variant="outline"
                data-testid="spec-edit"
                onClick={() => {
                  setDraft(shown?.body ?? "");
                  setNote("");
                  setEditing(true);
                }}
              >
                Edit text
              </Button>
            )}
            {!readOnly && (
              <label className="inline-flex cursor-pointer items-center rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">
                Upload a new version
                <input
                  type="file"
                  className="sr-only"
                  accept={ACCEPT}
                  data-testid="spec-upload-version"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    setBusy(true);
                    const r = await prepareUpload(db, userId, data.design.id, f);
                    setBusy(false);
                    if ("error" in r) return setErr(r.error);
                    await saveText(r.version);
                  }}
                />
              </label>
            )}
            {shown?.file_path && (
              <Button
                size="sm"
                variant="ghost"
                data-testid="spec-download-original"
                onClick={async () => {
                  const b = await downloadDocument(db, shown.file_path!);
                  if (!b) return setErr("The original file couldn't be downloaded.");
                  saveBytes(new Uint8Array(await b.arrayBuffer()), shown.file_name ?? "specification", shown.file_mime ?? "application/octet-stream");
                }}
              >
                Download original
              </Button>
            )}
            {shown && (
              <Button size="sm" variant="ghost" data-testid="spec-download-text" onClick={() => saveBytes(shown.body, `${spec.title.replace(/[^A-Za-z0-9_-]+/g, "-")}-v${shown.version_number}.${shown.body_format === "markdown" ? "md" : "txt"}`, "text/plain")}>
                Download text
              </Button>
            )}
          </div>
        )}
        {err && (
          <Alert variant="danger" className="mt-3" data-testid="spec-error">
            {err}
          </Alert>
        )}
      </Card>

      <Card title="History" testId="spec-history">
        <ol className="divide-y divide-border text-sm">
          {versions.map((v) => (
            <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="spec-version-row">
              <span>
                <span className="font-medium">Version {v.version_number}</span> · {v.source === "upload" ? `uploaded ${v.file_name}` : "written"} · {when(v.created_at)}
                {v.note ? <span className="text-muted-foreground"> · {v.note}</span> : null}
              </span>
              <span className="flex gap-1">
                <Button size="sm" variant={viewId === v.id ? "secondary" : "ghost"} onClick={() => setShownId(v.id)} data-testid="spec-version-view">
                  View
                </Button>
              </span>
            </li>
          ))}
        </ol>
        {versions.length > 1 && shown && (
          <div className="mt-3 space-y-2">
            <Field label={`Compare version ${shown.version_number} with`}>
              <select className={inputClass} value={compareId} onChange={(e) => setCompareId(e.target.value)} data-testid="spec-compare-select">
                <option value="">Choose a version</option>
                {versions
                  .filter((v) => v.id !== shown.id)
                  .map((v) => (
                    <option key={v.id} value={v.id}>
                      Version {v.version_number}
                    </option>
                  ))}
              </select>
            </Field>
            {compare && <DiffView a={compare.version_number < shown.version_number ? compare.body : shown.body} b={compare.version_number < shown.version_number ? shown.body : compare.body} testId="spec-diff" />}
          </div>
        )}
      </Card>

      <Card title="Linked design files and tests" testId="spec-links">
        <p className="mb-3 text-xs text-muted-foreground">Links say which files this specification describes and which testbenches check it. They feed the traceability view; linking a test doesn&apos;t mean the specification is verified.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {(
            [
              ["design-file", "Design files", designFiles],
              ["testbench", "Testbenches", testbenches],
            ] as const
          ).map(([kind, label, list]) => (
            <fieldset key={kind}>
              <legend className="mb-1 text-sm font-medium">{label}</legend>
              {list.length === 0 && <p className="text-xs text-muted-foreground">None in this project.</p>}
              {list.map((p) => (
                <label key={p} className="flex items-center gap-2 py-0.5 text-sm">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={linked(kind, p)}
                    data-testid={`spec-link-${kind}`}
                    data-path={p}
                    onChange={async (e) => {
                      const er = await linkSpec(db, spec.id, kind, p, e.target.checked);
                      if (er) setErr(er);
                      else onChanged(null);
                    }}
                  />
                  <span className="font-mono text-xs">{p}</span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>
      </Card>

      <ConfirmDialog
        open={deleting}
        title="Delete this specification?"
        body={<>&ldquo;{spec.title}&rdquo;, all {versions.length} of its versions, its uploaded files and its links will be deleted. Verification reports that cite it keep their own record of what they cited.</>}
        confirmLabel="Delete specification"
        danger
        testId="spec-delete-dialog"
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          const e = await deleteSpec(db, spec.id);
          setDeleting(false);
          if (e) setErr(e);
          else onChanged({ ok: true, text: `Deleted "${spec.title}".` }, true);
        }}
      />
    </div>
  );
}

function filesOfData(data: ProjectData): Record<string, string> {
  const f = data.design.files as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(f ?? {})) if (typeof v === "string") out[k] = v;
  return out;
}

export function SpecsSection({ db, userId, data, readOnly, reload }: { db: Client; userId: string; data: ProjectData; readOnly: boolean; reload: () => Promise<void> }) {
  const [selected, setSelected] = useState<string | null>(data.specs[0]?.id ?? null);
  const [creating, setCreating] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const folders = useMemo(() => {
    const m = new Map<string, SpecRow[]>();
    for (const s of data.specs) m.set(s.folder, [...(m.get(s.folder) ?? []), s]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [data.specs]);
  const spec = data.specs.find((s) => s.id === selected) ?? null;
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <div className="space-y-3">
        {!readOnly && (
          <Button className="w-full" onClick={() => setCreating(true)} data-testid="spec-new-open">
            New specification
          </Button>
        )}
        <Card testId="spec-list">
          {data.specs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No specifications yet. Write one here or upload a PDF, Markdown, TXT or DOCX file.</p>
          ) : (
            folders.map(([folder, specs]) => (
              <div key={folder} className="mb-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{folder || "Top level"}</p>
                <ul>
                  {specs.map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(s.id);
                          setCreating(false);
                        }}
                        className={`w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted ${s.id === selected && !creating ? "bg-muted font-medium" : ""}`}
                        data-testid="spec-list-item"
                        data-spec-id={s.id}
                      >
                        {s.title}
                        <span className="block text-xs text-muted-foreground">
                          v{s.current_version} · {STATUS_LABEL[s.status] ?? s.status} · {data.links.filter((l) => l.spec_id === s.id).length} links
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </Card>
      </div>
      <div className="space-y-3">
        {msg && (
          <Alert variant={msg.ok ? "success" : "danger"} data-testid="spec-message">
            {msg.text}
          </Alert>
        )}
        {creating ? (
          <NewSpecForm
            db={db}
            userId={userId}
            data={data}
            onDone={async (id, m) => {
              setCreating(false);
              setMsg(m);
              if (id) {
                await reload();
                setSelected(id);
              }
            }}
          />
        ) : spec ? (
          <SpecDetail
            key={spec.id}
            db={db}
            userId={userId}
            data={data}
            spec={spec}
            readOnly={readOnly}
            onChanged={async (m, gone) => {
              if (m) setMsg(m);
              if (gone) setSelected(null);
              await reload();
            }}
          />
        ) : (
          data.specs.length > 0 && <p className="text-sm text-muted-foreground">Choose a specification.</p>
        )}
        {spec && !creating && <Badge variant="neutral">Specifications are private to you</Badge>}
      </div>
    </div>
  );
}
