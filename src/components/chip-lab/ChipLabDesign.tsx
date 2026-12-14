"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { useQueryParam } from "@/components/auth/pages/shared";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ROUTES } from "@/lib/auth/routes";
import { HDL_LABEL, MAX_SOURCE_CHARS, moduleName, type Hdl } from "@/lib/chip-lab/designs";
import { COMPILER_NAME } from "@/features/chip-lab/compiler/compiler-types";
import {
  createDesign,
  deleteDesign,
  duplicateDesign,
  getDesign,
  listDesigns,
  renameDesign,
  restoreVersion,
  saveDesign,
  type DesignListRow,
  type DesignRow,
  type VersionListRow,
} from "@/features/chip-lab/projects/DesignRepository";
import {
  autosavePreference,
  designZip,
  downloadName,
  filesFingerprint,
  parseSimulationSummary,
  saveToDevice,
  setAutosavePreference,
  summarizeSimulation,
  zipBaseName,
  type SimulationSummary,
} from "@/features/chip-lab/projects/DesignStorage";
import { ConfirmDialog, RenameDialog, SaveAsDialog } from "@/features/chip-lab/projects/DesignDialogs";
import { DesignList, designHref } from "@/features/chip-lab/projects/DesignList";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { VersionHistory } from "@/features/chip-lab/projects/VersionHistory";
import { ShareDialog } from "@/features/chip-lab/sharing/ShareDialog";
import { getTemplate } from "@/features/chip-lab/templates/template-registry";
import { TemplateDetail } from "@/features/chip-lab/templates/TemplateDetail";
import type { SimulationResult } from "@/features/chip-lab/simulation/simulation-types";
import { ChipLabEditor } from "./editor/ChipLabEditor";
import { editorLanguage, mergeDesignFiles, splitDesignFiles } from "./editor/design-files";
import { draftKey } from "./editor/editor-storage";
import type { EditorController, EditorFiles, EditorSaveOutcome } from "./editor/editor-types";
import { ChipLabHeader } from "./ChipLabWorkspace";

type Msg = { ok: boolean; text: string } | null;
type Conflict = { revision: number; updated_at: string; version_number: number };

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/**
 * One saved design (/chip-lab/design/?id=…), edited in the Verilog editor (./editor, Chip Lab Phase 2), with
 * Chip Lab Phase 7's storage: Save (a new version), autosave with conflict checks, Save As, Open, Duplicate, Rename,
 * Delete, version history, export (.v and ZIP) and read-only share links.
 *
 * The id in the link is not a key: the database returns the design only to its owner, so another user's link
 * shows "not found". Every save names the revision it started from; if the design changed since (another tab or
 * device), the database refuses and the learner chooses what to keep.
 */
export function ChipLabDesign() {
  const { db, user } = useAuth();
  const router = useRouter();
  const id = useQueryParam("id");
  const [row, setRow] = useState<DesignRow | null | undefined>(undefined);
  const rowRef = useRef<DesignRow | null>(null);
  rowRef.current = row ?? null;
  /** The revision the editor's copy is based on: sent with every save. */
  const revisionRef = useRef(0);
  const controllerRef = useRef<EditorController | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [autosave, setAutosave] = useState(true);
  const [lastSave, setLastSave] = useState<{ auto: boolean; versionCreated: boolean } | null>(null);
  /** The latest simulation's summary, waiting to be saved with the design. */
  const [pendingSim, setPendingSim] = useState<SimulationSummary | null>(null);
  const pendingSimRef = useRef<SimulationSummary | null>(null);
  pendingSimRef.current = pendingSim;
  const [dialog, setDialog] = useState<null | "open" | "save-as" | "rename" | "history" | "share" | "delete" | "export" | "template" | "reset-template">(null);
  const [openRows, setOpenRows] = useState<DesignListRow[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setAutosave(autosavePreference()), []);

  useEffect(() => {
    if (!db || id === undefined) return;
    if (!id) return setRow(null);
    void getDesign(db, id).then(({ data }) => {
      setRow(data ?? null);
      if (data) revisionRef.current = data.revision;
    });
  }, [db, id]);

  const rowId = row?.id;
  const lang = editorLanguage(row?.language);
  const top = row?.top_module || moduleName(row?.name ?? "design");
  // The editor's baseline, worked out once per design: the editor keeps its own state after that.
  const savedFiles = useMemo(() => (row ? splitDesignFiles(row.files, lang, top) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowId]);

  const storedSim = parseSimulationSummary(row?.simulation_summary);

  /** Which simulation summary goes with these files: the new one if it ran on exactly this code, null to clear a stale one. */
  const summaryFor = useCallback(async (files: EditorFiles): Promise<SimulationSummary | null | undefined> => {
    const fp = await filesFingerprint(files);
    const pending = pendingSimRef.current;
    if (pending && pending.files_sha256 === fp) return pending;
    const stored = parseSimulationSummary(rowRef.current?.simulation_summary);
    if (stored && stored.files_sha256 !== fp) return null;
    return undefined;
  }, []);

  /** Save from the editor (Save, Ctrl+S or autosave): both files, with the revision the editor is based on. */
  const saveFromEditor = useCallback(
    async (files: EditorFiles, mode: "manual" | "auto"): Promise<EditorSaveOutcome> => {
      const current = rowRef.current;
      if (!db || !current) return "error";
      if (files.design.text.length > MAX_SOURCE_CHARS || files.testbench.text.length > MAX_SOURCE_CHARS) {
        setMsg({ ok: false, text: "A file is too long to save (200,000 characters at most)." });
        return "error";
      }
      if (mode === "manual") setMsg(null);
      const merged = mergeDesignFiles(current.files, files);
      const sim = await summaryFor(files);
      const res = await saveDesign(db, current.id, revisionRef.current, mode === "auto" ? "autosave" : "save", { files: merged, simulationSummary: sim });
      if (res.status === "saved") {
        revisionRef.current = res.revision;
        setRow({ ...current, files: merged, revision: res.revision, updated_at: res.updated_at, version_number: res.version_number, simulation_summary: sim === undefined ? current.simulation_summary : (sim as DesignRow["simulation_summary"]) });
        if (sim) setPendingSim(null);
        setLastSave({ auto: mode === "auto", versionCreated: res.version_created });
        if (mode === "manual") setMsg({ ok: true, text: `Saved to your account. This is version ${res.version_number}.` });
        return "saved";
      }
      if (res.status === "conflict") {
        setConflict({ revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
        return "conflict";
      }
      if (res.status === "not_found") {
        setMsg({ ok: false, text: "This design no longer exists in your account (it may have been deleted on another device). Your changes are kept as a draft in this browser; use Save as to keep them." });
        return "error";
      }
      if (mode === "manual") setMsg({ ok: false, text: "Couldn't save. Your changes are still kept as a draft in this browser. Check your connection and try again." });
      return "error";
    },
    [db, summaryFor],
  );

  const onSimulationResult = useCallback(async (r: SimulationResult, files: EditorFiles) => {
    const fp = await filesFingerprint(files);
    setPendingSim(summarizeSimulation(r, fp, `${COMPILER_NAME} (vvp)`));
  }, []);

  /** Re-reads the design and puts its saved files in the editor (undoable). */
  const reloadFromAccount = useCallback(
    async (message: string) => {
      if (!db || !rowRef.current) return false;
      const { data } = await getDesign(db, rowRef.current.id);
      if (!data) return false;
      revisionRef.current = data.revision;
      setRow(data);
      controllerRef.current?.loadSaved(splitDesignFiles(data.files, editorLanguage(data.language), data.top_module || moduleName(data.name)), message);
      return true;
    },
    [db],
  );

  if (row === undefined)
    return (
      <>
        <ChipLabHeader />
        <Container className="py-10 text-sm text-muted-foreground">Loading the design…</Container>
      </>
    );
  if (row === null)
    return (
      <>
        <ChipLabHeader />
        <Container className="py-10">
          <Alert variant="warning" data-testid="design-not-found">
            This design doesn&apos;t exist, or it isn&apos;t yours.
          </Alert>
          <ButtonLink href={ROUTES.chipLab} variant="outline" className="mt-4">
            Back to Chip Lab
          </ButtonLink>
        </Container>
      </>
    );

  const isCircuit = row.kind === "logic-circuit";
  /** The starter template this design was made from (Chip Lab Phase 8), for its guide and "Reset to template". */
  const template = isCircuit ? null : getTemplate(row.template_id);
  const simUnsaved = !!pendingSim && pendingSim.files_sha256 !== storedSim?.files_sha256;
  const savedText = lastSave?.auto && !lastSave.versionCreated ? `Autosaved · after version ${row.version_number}` : `Saved · version ${row.version_number}`;

  const keepMine = async () => {
    const files = controllerRef.current?.getFiles();
    if (!db || !files) return;
    setBusy(true);
    const merged = mergeDesignFiles(row.files, files);
    const res = await saveDesign(db, row.id, revisionRef.current, "overwrite", { files: merged, simulationSummary: await summaryFor(files), label: "Kept my version after a conflict" });
    setBusy(false);
    if (res.status !== "saved") return setMsg({ ok: false, text: "Couldn't save your version. Check your connection and try again." });
    revisionRef.current = res.revision;
    setRow({ ...row, files: merged, revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
    controllerRef.current?.markSaved(files);
    setConflict(null);
    setMsg({ ok: true, text: `Kept your version as version ${res.version_number}. The other copy is in the version history.` });
  };

  const takeTheirs = async () => {
    setBusy(true);
    const ok = await reloadFromAccount("Loaded the copy saved elsewhere. Undo in each tab brings your edits back.");
    setBusy(false);
    if (ok) {
      setConflict(null);
      setMsg(null);
    } else setMsg({ ok: false, text: "Couldn't load the saved copy. Check your connection and try again." });
  };

  const restore = async (v: VersionListRow): Promise<string | null> => {
    if (!db) return "Not signed in.";
    const ctl = controllerRef.current;
    // Unsaved editor work is kept as a version first, so a restore never loses it.
    if (ctl?.dirty) {
      const files = ctl.getFiles();
      if (files) {
        const res = await saveDesign(db, row.id, revisionRef.current, "save", { files: mergeDesignFiles(row.files, files), label: `Kept before restoring version ${v.version_number}` });
        if (res.status === "conflict") {
          setConflict({ revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
          return "This design changed on another device or tab. Choose what to keep first, then restore.";
        }
        if (res.status !== "saved") return "Couldn't keep your unsaved changes, so nothing was restored. Check your connection and try again.";
        revisionRef.current = res.revision;
        ctl.markSaved(files);
      }
    }
    const res = await restoreVersion(db, v.id, revisionRef.current);
    if (res.status === "conflict") {
      setConflict({ revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
      return "This design changed on another device or tab. Choose what to keep first, then restore.";
    }
    if (res.status !== "saved") return "Couldn't restore that version. Please try again.";
    await reloadFromAccount(`Restored version ${v.version_number} as version ${res.version_number}. Undo in each tab brings back what was there.`);
    setLastSave(null);
    setDialog(null);
    setMsg({ ok: true, text: `Restored version ${v.version_number}. It is now version ${res.version_number}; everything before it is still in the history.` });
    return null;
  };

  const saveAs = async (name: string, description: string): Promise<string | null> => {
    if (!db) return "Not signed in.";
    const files = controllerRef.current?.getFiles();
    const merged = files ? mergeDesignFiles(row.files, files) : (row.files as Record<string, string>);
    const sim = files ? await summaryFor(files) : undefined;
    const { data, error } = await createDesign(db, {
      name,
      description,
      language: (row.language as Hdl) ?? "verilog",
      files: merged,
      top: row.top_module ?? undefined,
      templateId: row.template_id,
      simulationSummary: sim === undefined ? parseSimulationSummary(row.simulation_summary) : sim,
    });
    if (error || !data) return error?.message?.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "The copy couldn't be saved. Please try again.";
    // The edits now live in the new design: forget this design's browser draft so it reopens as last saved.
    await controllerRef.current?.dropDraft();
    window.location.assign(designHref(data.id));
    return null;
  };

  const duplicate = async () => {
    if (!db) return;
    setBusy(true);
    const { data, error } = await duplicateDesign(db, row.id);
    setBusy(false);
    if (error || !data) return setMsg({ ok: false, text: error?.message?.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "The design couldn't be duplicated. Please try again." });
    window.location.assign(designHref(data as string));
  };

  const exportFile = (kind: "design" | "testbench" | "zip") => {
    const files = controllerRef.current?.getFiles() ?? savedFiles;
    if (!files) return;
    if (kind === "zip") {
      const all = mergeDesignFiles(row.files, files);
      saveToDevice(`${zipBaseName(row.name)}.zip`, designZip({ name: row.name, top: row.top_module, language: HDL_LABEL[row.language] ?? row.language, files: all }), "application/zip");
    } else saveToDevice(downloadName(files[kind].path, kind === "design" ? "design.v" : "testbench.v"), files[kind].text);
    setDialog(null);
  };

  const openList = async () => {
    setDialog("open");
    if (!db) return;
    const { data } = await listDesigns(db);
    setOpenRows((data as DesignListRow[] | null) ?? []);
  };

  const dirtyNow = () => !!controllerRef.current?.dirty;

  return (
    <>
      <ChipLabHeader />
      <Container className="space-y-4 py-6 sm:py-8">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl" data-testid="design-title">
            {row.name}
          </h1>
          {row.description && (
            <p className="max-w-3xl whitespace-pre-wrap text-sm text-muted-foreground" data-testid="design-description">
              {row.description}
            </p>
          )}
          <p className="text-xs text-muted-foreground" data-testid="design-meta">
            {HDL_LABEL[row.language] ?? row.language} · version {row.version_number} · saved {when(row.updated_at)}
            {row.origin === "browser-import" ? " · imported from work saved in this browser" : row.origin === "shared-copy" ? " · copied from a shared link" : ""}
            {storedSim ? ` · last saved simulation: ${storedSim.verdict}` : ""}
          </p>
        </div>

        <div role="toolbar" aria-label="Design" className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]" data-testid="design-actions">
          {!isCircuit && (
            <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("save-as")} data-testid="design-save-as">
              Save as…
            </Button>
          )}
          <Button size="sm" variant="outline" className="shrink-0" onClick={() => void openList()} data-testid="design-open-dialog">
            Open…
          </Button>
          <Button size="sm" variant="outline" className="shrink-0" disabled={busy} onClick={() => void duplicate()} data-testid="design-duplicate" title="Make a copy of this design as it was last saved">
            Duplicate
          </Button>
          <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("rename")} data-testid="design-rename">
            Rename
          </Button>
          {!isCircuit && (
            <>
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("history")} data-testid="design-history">
                History
              </Button>
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("export")} data-testid="design-export">
                Export
              </Button>
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("share")} data-testid="design-share">
                Share
              </Button>
            </>
          )}
          {template && (
            <>
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("template")} data-testid="design-template-guide">
                Template guide
              </Button>
              <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("reset-template")} data-testid="design-reset-template" title="Put the template's original design and testbench back in both tabs (Undo brings your code back)">
                Reset to template
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setDialog("delete")} data-testid="design-delete">
            Delete
          </Button>
          {!isCircuit && (
            <label className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap pl-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[rgb(var(--brand))]"
                checked={autosave}
                onChange={(e) => {
                  setAutosave(e.target.checked);
                  setAutosavePreference(e.target.checked);
                }}
                data-testid="design-autosave"
              />
              Autosave
            </label>
          )}
        </div>

        {conflict && (
          <Alert variant="warning" data-testid="design-conflict">
            <p className="font-medium">This design was changed somewhere else since you opened it.</p>
            <p className="mt-1">
              Another tab or device saved version {conflict.version_number} at {when(conflict.updated_at)}. Nothing was overwritten, and your edits are kept in this browser. Autosave is paused until you choose:
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" disabled={busy} onClick={() => void keepMine()} data-testid="conflict-keep-mine">
                Keep my version
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void takeTheirs()} data-testid="conflict-load-theirs">
                Load the other version
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog("save-as")} data-testid="conflict-save-as">
                Save mine as a new design
              </Button>
            </div>
            <p className="mt-2 text-xs">Whichever you choose, the copy you don&apos;t keep stays in the version history (or, for &ldquo;Load the other version&rdquo;, in each tab&apos;s Undo).</p>
          </Alert>
        )}
        {msg && (
          <Alert variant={msg.ok ? "success" : "danger"} data-testid="design-status">
            {msg.text}
          </Alert>
        )}
        {simUnsaved && !conflict && (
          <p className="text-xs text-muted-foreground" data-testid="design-sim-pending">
            New simulation result ({pendingSim!.verdict}). Save to keep it with the design.
          </p>
        )}

        {isCircuit ? (
          <Alert variant="info">This is a logic circuit from the circuit builder. It is kept safely in your account, but Chip Lab&apos;s Verilog editor can&apos;t open circuit-builder designs.</Alert>
        ) : (
          savedFiles &&
          user && (
            <ChipLabEditor
              storageKey={draftKey(user.id, row.id)}
              saved={savedFiles}
              savedAt={row.updated_at}
              language={lang}
              top={top}
              externalDirty={simUnsaved}
              onSave={saveFromEditor}
              autosave={autosave && !conflict}
              controllerRef={controllerRef}
              onSimulationResult={onSimulationResult}
              savedText={savedText}
            />
          )
        )}
      </Container>

      <RenameDialog
        open={dialog === "rename"}
        name={row.name}
        description={row.description}
        onClose={() => setDialog(null)}
        onRename={async (name, description) => {
          if (!db) return "Not signed in.";
          const res = await renameDesign(db, row.id, name, description);
          if (res.status !== "saved") return "The design couldn't be renamed. Please try again.";
          // A rename is a new revision too; the editor's files are unchanged, so carry on from it.
          if (revisionRef.current === res.revision - 1) revisionRef.current = res.revision;
          setRow({ ...row, name: res.name, description, revision: res.revision, updated_at: res.updated_at });
          setDialog(null);
          setMsg({ ok: true, text: `Renamed to "${res.name}".` });
          return null;
        }}
      />
      <SaveAsDialog open={dialog === "save-as"} name={`Copy of ${row.name}`.slice(0, 120)} description={row.description} onClose={() => setDialog(null)} onSaveAs={saveAs} />
      <Dialog open={dialog === "open"} onClose={() => setDialog(null)} title="Open a design" testId="open-dialog">
        {openRows === null ? <p className="text-sm text-muted-foreground">Loading your designs…</p> : <DesignList rows={openRows} compact currentId={row.id} onChanged={() => {}} />}
        <p className="mt-3 text-xs text-muted-foreground">{autosave ? "Autosave keeps your work in your account as you go." : "Unsaved changes stay as a draft in this browser when you open another design."}</p>
      </Dialog>
      <Dialog open={dialog === "export"} onClose={() => setDialog(null)} title="Export" testId="export-dialog">
        <p className="mb-3 text-sm text-muted-foreground">Downloads what is in the editor now, including changes you haven&apos;t saved.</p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button variant="outline" onClick={() => exportFile("design")} data-testid="export-design">
            Design (.{savedFiles?.design.path.split(".").pop() ?? "v"})
          </Button>
          <Button variant="outline" onClick={() => exportFile("testbench")} data-testid="export-testbench">
            Testbench (.{savedFiles?.testbench.path.split(".").pop() ?? "v"})
          </Button>
          <Button onClick={() => exportFile("zip")} data-testid="export-zip">
            Both as a ZIP
          </Button>
        </div>
      </Dialog>
      {!isCircuit && (
        <VersionHistory open={dialog === "history"} onClose={() => setDialog(null)} designId={row.id} language={row.language} currentVersion={row.version_number} onRestore={restore} />
      )}
      {!isCircuit && (
        <ShareDialog
          open={dialog === "share"}
          onClose={() => setDialog(null)}
          designId={row.id}
          hasUnsavedChanges={dialog === "share" && dirtyNow()}
          hasDescription={!!row.description.trim()}
          hasSimulation={!!storedSim}
          versionNumber={row.version_number}
        />
      )}
      {template && (
        <Dialog open={dialog === "template"} onClose={() => setDialog(null)} title={`Template: ${template.title}`} wide testId="template-guide-dialog">
          <TemplateDetail template={template} />
        </Dialog>
      )}
      {template && (
        <ConfirmDialog
          open={dialog === "reset-template"}
          title="Reset to the template?"
          body={
            <>
              Both tabs go back to the original &ldquo;{template.title}&rdquo; design and testbench. Your current code isn&apos;t lost: Undo in each tab brings it back, and saved versions stay in the history. Nothing is saved
              until you save.
            </>
          }
          confirmLabel="Reset both tabs"
          testId="reset-template-dialog"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            controllerRef.current?.loadFiles(
              { design: template.design, testbench: template.testbench },
              `Both tabs are back to the "${template.title}" template. Undo in each tab brings your code back.`,
            );
            setDialog(null);
          }}
        />
      )}
      <ConfirmDialog
        open={dialog === "delete"}
        title="Delete this design?"
        body={<>&ldquo;{row.name}&rdquo;, its version history and any share links for it will be deleted. Share links stop working at once. This can&apos;t be undone.</>}
        confirmLabel="Delete"
        danger
        testId="delete-dialog"
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          if (!db) return;
          const { error } = await deleteDesign(db, row.id);
          if (error) {
            setDialog(null);
            return setMsg({ ok: false, text: "The design couldn't be deleted. Please try again." });
          }
          await controllerRef.current?.dropDraft();
          router.replace(ROUTES.chipLab);
        }}
      />
    </>
  );
}
