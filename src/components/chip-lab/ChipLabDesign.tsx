"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryParam } from "@/components/auth/pages/shared";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { Container } from "@/components/ui/Container";
import { ROUTES } from "@/lib/auth/routes";
import { HDL_LABEL, MAX_SOURCE_CHARS, moduleName, type Hdl } from "@/lib/chip-lab/designs";
import { PRODUCT } from "@/features/chip-lab/branding";
import {
  type DesignListRow,
  type DesignRow,
  type SaveResult,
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
import { place } from "@/features/chip-lab/platform/words";
import { ChipLabEditor } from "./editor/ChipLabEditor";
import { editorLanguage, mergeDesignFiles, splitDesignFiles } from "./editor/design-files";
import { draftKey } from "./editor/editor-storage";
import type { DraftBase, DraftBaseFields } from "./editor/draft-base";
import type { EditorController, EditorFiles, EditorSaveOutcome } from "./editor/editor-types";
import { ChipLabHeader } from "./ChipLabWorkspace";
import type { MergeConflict } from "@/features/chip-lab/sync/merge";
import { WorkspaceLoader } from "@/features/chip-lab/workspace/WorkspaceLoader";
import { onWorkspaceCommand } from "@/features/chip-lab/platform/device";
import { usePlatform } from "@/features/chip-lab/platform/platform";
import { projectFingerprint, sameFileMap, workspaceDraftKey } from "@/features/chip-lab/workspace/workspace-storage";
import { parseConfig, PROJECT_FILE } from "@/features/chip-lab/workspace/project-files";
import type { WorkspaceController } from "@/features/chip-lab/workspace/workspace-types";

type View = "workspace" | "classic";
/** Which editor a design opens in on this device: the HDL workspace (default) or the simple two-tab view. */
export const VIEW_PREF = "semitree.chip-lab.view";
function viewPreference(): View {
  try {
    return localStorage.getItem(VIEW_PREF) === "classic" ? "classic" : "workspace";
  } catch {
    return "workspace";
  }
}
function setViewPreference(v: View) {
  try {
    localStorage.setItem(VIEW_PREF, v);
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

type Msg = { ok: boolean; text: string } | null;
type Conflict = { revision: number; updated_at: string; version_number: number; files?: MergeConflict[] };

/** What happened to a file on both sides, in words. */
const CONFLICT_TEXT: Record<MergeConflict["kind"], string> = {
  "changed-both": "changed in both copies",
  "renamed-both": "renamed differently in each copy",
  "deleted-there": "changed here, deleted in the other copy",
  "deleted-here": "deleted here, changed in the other copy",
  "same-name": "two different files with this name",
};
const listed = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", "));

const isEditorFiles = (f: EditorFiles | Record<string, string>): f is EditorFiles =>
  typeof (f as EditorFiles).design === "object" && typeof (f as EditorFiles).testbench === "object";
/** A saved design's files as a plain { path: text } map (anything that isn't text is dropped). */
const filesMap = (files: unknown): Record<string, string> => {
  const out: Record<string, string> = {};
  if (files && typeof files === "object") for (const [k, v] of Object.entries(files as Record<string, unknown>)) if (typeof v === "string") out[k] = v;
  return out;
};

/** "Verilog", "SystemVerilog" or "Verilog and SystemVerilog", from the project's file names. */
function projectLanguages(files: unknown): string {
  const names = Object.keys(filesMap(files));
  const v = names.some((n) => /\.(v|vh)$/i.test(n));
  const sv = names.some((n) => /\.(sv|svh)$/i.test(n));
  return v && sv ? "Verilog and SystemVerilog" : sv ? "SystemVerilog" : v ? "Verilog" : "";
}

/** How long to wait for a save's answer before calling it failed (it is tried again). */
const SAVE_TIMEOUT_MS = 30_000;
const withTimeout = (p: Promise<SaveResult>, ms: number): Promise<SaveResult> => {
  let t: ReturnType<typeof setTimeout>;
  const late = new Promise<SaveResult>((res) => {
    t = setTimeout(() => res({ status: "error", message: "No answer from the account in time." }), ms);
  });
  return Promise.race([p.catch((e): SaveResult => ({ status: "error", message: String(e) })), late]).finally(() => clearTimeout(t));
};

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
  const { store, userId, owner, cloud, Header, onProject, exportProject } = usePlatform();
  const router = useRouter();
  const id = useQueryParam("id");
  const [row, setRow] = useState<DesignRow | null | undefined>(undefined);
  const rowRef = useRef<DesignRow | null>(null);
  rowRef.current = row ?? null;
  /**
   * The saved copy the editor's text is based on. Its revision goes with every save, and browser drafts keep it, so
   * a draft restored later is still checked against the copy it was written from.
   */
  const baseRef = useRef<DraftBase>({ revision: 0, updatedAt: null });
  const setBase = (saved: { revision: number; updated_at: string }) => {
    baseRef.current = { revision: saved.revision, updatedAt: saved.updated_at };
  };
  const controllerRef = useRef<EditorController | null>(null);
  /** The HDL workspace's controller (when the workspace view is showing). */
  const wsRef = useRef<WorkspaceController | null>(null);
  /** null until this device's preference is read (so the wrong editor never flashes up first). */
  const [view, setView] = useState<View | null>(null);
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;
  const [msg, setMsg] = useState<Msg>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const conflictRef = useRef<Conflict | null>(null);
  conflictRef.current = conflict;
  const [autosave, setAutosave] = useState(true);
  const [lastSave, setLastSave] = useState<{ auto: boolean; versionCreated: boolean } | null>(null);
  /** The latest simulation's summary, waiting to be saved with the design. */
  const [pendingSim, setPendingSim] = useState<SimulationSummary | null>(null);
  const pendingSimRef = useRef<SimulationSummary | null>(null);
  pendingSimRef.current = pendingSim;
  const [dialog, setDialog] = useState<null | "open" | "save-as" | "rename" | "history" | "share" | "delete" | "export" | "template" | "reset-template">(null);
  const [openRows, setOpenRows] = useState<DesignListRow[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAutosave(autosavePreference());
    // A link to a studio (?studio=, ?show=) is a link to the workspace, whichever view this device prefers.
    const q = new URLSearchParams(window.location.search);
    setView(q.has("studio") || q.has("show") ? "workspace" : viewPreference());
  }, []);

  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (!store || id === undefined) return;
    if (!id) return setRow(null);
    void store.getDesign(id).then(({ data, error }) => {
      setLoadError(error?.message ?? null);
      setRow(data ?? null);
      if (data) setBase(data);
    });
  }, [store, id]);

  const openName = row?.name ?? null;
  useEffect(() => {
    if (id && openName) onProject?.({ id, name: openName });
  }, [onProject, id, openName]);
  const openExport = () => (exportProject && id ? exportProject(id) : setDialog("export"));
  const openExportRef = useRef(openExport);
  openExportRef.current = openExport;
  const refreshRef = useRef<() => Promise<unknown>>(async () => {});
  // The application menu's commands that belong to the page around the editor.
  useEffect(
    () =>
      onWorkspaceCommand((c) => {
        // Another program changed the files: said only when there is something new to load, or a conflict.
        if (c === "changed-outside" && rowRef.current) return void refreshRef.current(), true;
        // The workspace view answers this itself.
        if (c === "reload" && rowRef.current && viewRef.current === "classic") return void refreshRef.current(), true;
        if (c !== "export" || !rowRef.current || rowRef.current.kind === "logic-circuit") return false;
        openExportRef.current();
        return true;
      }),
    [],
  );

  const rowId = row?.id;
  const lang = editorLanguage(row?.language);
  const top = row?.top_module || moduleName(row?.name ?? "design");
  // The editor's baseline, worked out once per design: the editor keeps its own state after that.
  const savedFiles = useMemo(() => (row ? splitDesignFiles(row.files, lang, top) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowId, view]);

  // The workspace's baseline, also once per design (it keeps its own state after that).
  const workspaceSaved = useMemo(() => (row ? filesMap(row.files) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rowId, view]);

  const storedSim = parseSimulationSummary(row?.simulation_summary);

  /** Which simulation summary goes with these files: the new one if it ran on exactly this code, null to clear a stale one. */
  const summaryFor = useCallback(async (files: EditorFiles | Record<string, string>): Promise<SimulationSummary | null | undefined> => {
    const fp = isEditorFiles(files) ? await filesFingerprint(files) : await projectFingerprint(files);
    const pending = pendingSimRef.current;
    if (pending && pending.files_sha256 === fp) return pending;
    const stored = parseSimulationSummary(rowRef.current?.simulation_summary);
    if (stored && stored.files_sha256 !== fp) return null;
    return undefined;
  }, []);

  /**
   * The account has a newer copy than the one the editor started from: puts what changed there into the editor, next to the
   * edits here, and goes on from that copy. "conflict": a file changed on both sides, so nothing was touched and the page
   * asks. "none": the two can't be compared; the person chooses between whole copies. `prefer`: the person chose.
   */
  const rebase = useCallback(
    async (prefer?: "mine", stillWanted: () => boolean = () => true): Promise<"done" | "conflict" | "none"> => {
      const current = rowRef.current;
      if (!store?.compare || !current) return "none";
      const base = baseRef.current.revision;
      const c = await store.compare(current.id, base).catch(() => null);
      if (!c || base !== baseRef.current.revision || !stillWanted()) return "none";
      // From here on without a pause, so nothing typed in between can be lost.
      const inWorkspace = viewRef.current === "workspace";
      const shown = controllerRef.current?.getFiles();
      const map = inWorkspace ? wsRef.current?.getFiles() : shown && mergeDesignFiles(current.files, shown);
      if (!map) return "none";
      const { latest } = c;
      const { files, conflicts, moved } = c.merge(map, prefer);
      if (conflicts.length && !prefer) {
        setConflict({ revision: latest.revision, updated_at: latest.updated_at, version_number: latest.version_number, files: conflicts });
        return "conflict";
      }
      const saved = filesMap(latest.files);
      const taken = [...new Set([...Object.keys(files), ...Object.keys(map)])].filter((p) => files[p] !== map[p] && !(p in moved)).sort();
      const text = taken.length ? `Also changed ${place.elsewhere}, and put in here: ${listed(taken)}. Your edits are kept.` : undefined;
      setBase(latest);
      // The next save reads this before the page is drawn again. The settings of a classic view's other files go with it.
      rowRef.current = inWorkspace ? latest : { ...latest, files: files as DesignRow["files"] };
      setRow(rowRef.current);
      // With "keep mine" the question stays until that is saved (keepMine), which also holds autosave back.
      if (!prefer) setConflict(null);
      if (inWorkspace) wsRef.current?.rebase(files, saved, moved, text);
      else {
        const split = (m: Record<string, string>) => splitDesignFiles(m, editorLanguage(latest.language), latest.top_module || moduleName(latest.name));
        const [theirs, both] = [split(saved), split(files)];
        controllerRef.current?.loadSaved({ design: { ...theirs.design, path: both.design.path }, testbench: { ...theirs.testbench, path: both.testbench.path } });
        controllerRef.current?.loadFiles({ design: both.design.text, testbench: both.testbench.text }, text);
      }
      return "done";
    },
    [store],
  );

  /** Save from the editor (Save, Ctrl+S or autosave): both files, with the revision the editor is based on. */
  const saveFromEditor = useCallback(
    async (files: EditorFiles, mode: "manual" | "auto"): Promise<EditorSaveOutcome> => {
      const current = rowRef.current;
      if (!store || !current) return "error";
      if (files.design.text.length > MAX_SOURCE_CHARS || files.testbench.text.length > MAX_SOURCE_CHARS) {
        setMsg({ ok: false, text: "A file is too long to save (200,000 characters at most)." });
        return "error";
      }
      if (mode === "manual") setMsg(null);
      const merged = mergeDesignFiles(current.files, files);
      const sim = await summaryFor(files);
      const res = await store.saveDesign(current.id, baseRef.current.revision, mode === "auto" ? "autosave" : "save", { files: merged, simulationSummary: sim });
      if (res.status === "saved") {
        setBase(res);
        setRow({ ...current, files: merged, revision: res.revision, updated_at: res.updated_at, version_number: res.version_number, simulation_summary: sim === undefined ? current.simulation_summary : (sim as DesignRow["simulation_summary"]) });
        if (sim) setPendingSim(null);
        setLastSave({ auto: mode === "auto", versionCreated: res.version_created });
        if (mode === "manual") setMsg({ ok: true, text: `Saved to ${place.home}. This is version ${res.version_number}.` });
        return "saved";
      }
      if (res.status === "conflict") {
        const r = await rebase();
        if (r === "done") return "rebased";
        if (r === "none") setConflict({ revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
        return "conflict";
      }
      if (res.status === "not_found") {
        setMsg({ ok: false, text: `This design no longer exists ${place.inHome} (it may have been deleted ${place.elsewhereShort}). Your changes are kept as a draft ${place.draftsIn}; use Save as to keep them.` });
        return "error";
      }
      if (mode === "manual") setMsg({ ok: false, text: `Couldn't save. Your changes are still kept as a draft ${place.draftsIn}. ${place.check}` });
      return "error";
    },
    [store, summaryFor, rebase],
  );

  const onSimulationResult = useCallback(async (r: SimulationResult, files: EditorFiles) => {
    const fp = await filesFingerprint(files);
    setPendingSim(summarizeSimulation(r, fp, PRODUCT.simulator));
  }, []);

  /**
   * Projects sent to the account without an answer (the connection dropped, or it took too long). The save may have
   * landed all the same, and then the next one is refused as a conflict with the learner's own earlier copy.
   */
  const unansweredRef = useRef<Record<string, string>[]>([]);

  /** saveDesign for a whole project: gives up waiting after a while, and recognises its own unanswered saves. */
  const sendProject = useCallback(
    async (designId: string, mode: "autosave" | "save", files: Record<string, string>, sim: SimulationSummary | null | undefined) => {
      const send = () => withTimeout(store!.saveDesign(designId, baseRef.current.revision, mode, { files, simulationSummary: sim }), SAVE_TIMEOUT_MS);
      let res = await send();
      if (res.status === "conflict" && unansweredRef.current.length) {
        const { data } = await store!.getDesign(designId);
        if (data && unansweredRef.current.some((sent) => sameFileMap(sent, filesMap(data.files)))) {
          setBase(data);
          res = await send();
        }
      }
      if (res.status === "error") unansweredRef.current = [...unansweredRef.current.slice(-4), files];
      else unansweredRef.current = [];
      return res;
    },
    [store],
  );

  /** Save from the HDL workspace: the whole project replaces the saved files (so deleted files stay deleted). */
  const saveProject = useCallback(
    async (files: Record<string, string>, mode: "manual" | "auto"): Promise<EditorSaveOutcome> => {
      const current = rowRef.current;
      if (!store || !current) return "error";
      if (mode === "manual") setMsg(null);
      const sim = await summaryFor(files);
      const res = await sendProject(current.id, mode === "auto" ? "autosave" : "save", files, sim);
      if (res.status === "saved") {
        setBase(res);
        setRow({ ...current, files, revision: res.revision, updated_at: res.updated_at, version_number: res.version_number, simulation_summary: sim === undefined ? current.simulation_summary : (sim as DesignRow["simulation_summary"]) });
        if (sim) setPendingSim(null);
        setLastSave({ auto: mode === "auto", versionCreated: res.version_created });
        if (mode === "manual") setMsg({ ok: true, text: `Saved to ${place.home}. This is version ${res.version_number}.` });
        return "saved";
      }
      if (res.status === "conflict") {
        const r = await rebase();
        if (r === "done") return "rebased";
        if (r === "none") setConflict({ revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
        return "conflict";
      }
      if (res.status === "not_found") {
        setMsg({ ok: false, text: `This design no longer exists ${place.inHome} (it may have been deleted ${place.elsewhereShort}). Your changes are kept as a draft ${place.draftsIn}; use Save as to keep them.` });
        return "error";
      }
      if (mode === "manual")
        setMsg({ ok: false, text: res.status === "error" && /64 text files|files can.t be saved|check/i.test(res.message) ? `Couldn't save: ${res.message}` : `Couldn't save. Your changes are still kept as a draft ${place.draftsIn}. ${place.check}` });
      return "error";
    },
    [store, summaryFor, sendProject, rebase],
  );

  /**
   * An editor restored a browser draft written from an older copy than the one in the account. That is a conflict
   * like any other: saves carry the draft's own revision, so the database refuses them until the learner chooses.
   */
  const onStaleDraft = useCallback((draft: DraftBaseFields) => {
    const current = rowRef.current;
    if (!current) return;
    // Drafts from before revisions were kept in them: any revision but the current one is refused.
    baseRef.current = { revision: draft.baseRevision ?? current.revision - 1, updatedAt: draft.baseUpdatedAt };
    setConflict({ revision: current.revision, updated_at: current.updated_at, version_number: current.version_number });
    // If the two changed different files, there is nothing to choose.
    if (draft.baseRevision !== undefined) void rebase();
  }, [rebase]);

  const onProjectSimulation = useCallback(async (r: SimulationResult, files: Record<string, string>) => {
    setPendingSim(summarizeSimulation(r, await projectFingerprint(files), PRODUCT.simulator));
  }, []);

  /** Re-reads the design and puts its saved files in the editor (undoable). */
  const reloadFromAccount = useCallback(
    async (message: string, fresh?: DesignRow) => {
      if (!store || !rowRef.current) return false;
      const data = fresh ?? (await store.getDesign(rowRef.current.id)).data;
      if (!data) return false;
      setBase(data);
      setRow(data);
      setConflict(null);
      if (viewRef.current === "workspace") wsRef.current?.loadSaved(filesMap(data.files), message);
      else controllerRef.current?.loadSaved(splitDesignFiles(data.files, editorLanguage(data.language), data.top_module || moduleName(data.name)), message);
      return true;
    },
    [store],
  );

  /** The explorer's Refresh: loads a newer copy from the account, unless that would drop unsaved edits. */
  const refreshProject = useCallback(async (): Promise<"same" | "updated" | "conflict" | "error"> => {
    if (!store || !rowRef.current) return "error";
    // Only the revision first: this is asked every minute, and a project's files can be 1 MB.
    const latest = await store.latestRevision(rowRef.current.id);
    if (latest !== null && latest <= baseRef.current.revision) return "same";
    const { data } = await store.getDesign(rowRef.current.id);
    if (!data) return "error";
    // "<": this page saved while the answer was on its way. A save still under way will settle it with its own check.
    if (data.revision <= baseRef.current.revision || wsRef.current?.saving) return "same";
    if (viewRef.current === "workspace" ? wsRef.current?.dirty : controllerRef.current?.dirty) {
      const r = await rebase(undefined, () => !wsRef.current?.saving);
      if (r === "done") return "updated";
      if (r === "conflict") return "conflict";
      // Saved while it was compared: that save has settled it.
      if (data.revision <= baseRef.current.revision || wsRef.current?.saving) return "same";
      setConflict({ revision: data.revision, updated_at: data.updated_at, version_number: data.version_number });
      return "conflict";
    }
    // The copy just read, at once: a second read would leave time for an edit that loading it would drop.
    return (await reloadFromAccount(`Loaded the newer copy from ${place.home}.`, data)) ? "updated" : "error";
  }, [store, reloadFromAccount, rebase]);
  refreshRef.current = refreshProject;

  // Told that something changed elsewhere: looked up at once instead of at the next check.
  useEffect(() => {
    if (!store?.watch || !id) return;
    return store.watch((p) => {
      if (rowRef.current && !conflictRef.current && (!p || (p.id === id && p.revision > baseRef.current.revision))) void refreshRef.current();
    });
  }, [store, id]);

  if (row === undefined)
    return (
      <>
        {Header ? <Header /> : <ChipLabHeader />}
        <Container className="py-10 text-sm text-muted-foreground">Loading the design…</Container>
      </>
    );
  if (row === null)
    return (
      <>
        {Header ? <Header /> : <ChipLabHeader />}
        <Container className="py-10">
          <Alert variant="warning" data-testid="design-not-found">
            {!cloud && loadError ? loadError : <>This design doesn&apos;t exist, or it isn&apos;t yours.</>}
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

  const inWorkspace = view === "workspace";
  /** Every file as it is in the editor now (unsaved edits included), or null before the editor is ready. */
  const currentMap = (): Record<string, string> | null => {
    if (inWorkspace) return wsRef.current?.getFiles() ?? null;
    const files = controllerRef.current?.getFiles();
    return files ? mergeDesignFiles((rowRef.current ?? row).files, files) : null;
  };

  const switchView = async (next: View) => {
    if (next === view || !view) return;
    // Each view keeps its own browser draft, so unsaved work is saved first rather than left behind.
    const dirty = inWorkspace ? wsRef.current?.dirty : controllerRef.current?.dirty;
    if (dirty) {
      const map = currentMap();
      if (!store || !map) return;
      setBusy(true);
      const res = await store.saveDesign(row.id, baseRef.current.revision, "save", { files: map, label: "Saved before switching view" });
      setBusy(false);
      if (res.status !== "saved") return setMsg({ ok: false, text: "Couldn't save your changes, so the view wasn't switched. Save first, then try again." });
      setBase(res);
      setRow({ ...row, files: map, revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
      await (inWorkspace ? wsRef.current?.dropDraft() : controllerRef.current?.dropDraft());
    }
    setViewPreference(next);
    setView(next);
  };

  const keepMine = async () => {
    setBusy(true);
    // What changed only in the other copy is taken over; where both changed a file, the one here is kept.
    const merged3 = await rebase("mine");
    setBusy(false);
    const map = currentMap();
    const files = inWorkspace ? map : controllerRef.current?.getFiles();
    if (!store || !files || !map) return;
    setBusy(true);
    const merged = map;
    const res = await store.saveDesign(row.id, baseRef.current.revision, merged3 === "done" ? "save" : "overwrite", {
      files: merged,
      simulationSummary: await summaryFor(files),
      label: "Kept my version after a conflict",
      ...(merged3 === "done" ? { keepReplaced: true } : {}),
    });
    setBusy(false);
    // Saved elsewhere once more, just now.
    if (res.status === "conflict") return setConflict({ revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
    if (res.status !== "saved") return setMsg({ ok: false, text: `Couldn't save your version. ${place.check}` });
    setBase(res);
    setRow({ ...(rowRef.current ?? row), files: merged, revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
    if (inWorkspace) wsRef.current?.markSaved(merged);
    else if (isEditorFiles(files)) controllerRef.current?.markSaved(files);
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
    } else setMsg({ ok: false, text: `Couldn't load the saved copy. ${place.check}` });
  };

  const restore = async (v: VersionListRow): Promise<string | null> => {
    if (!store) return "Not signed in.";
    const ctl = inWorkspace ? wsRef.current : controllerRef.current;
    // Unsaved editor work is kept as a version first, so a restore never loses it.
    if (ctl?.dirty) {
      const files = currentMap();
      if (files) {
        const res = await store.saveDesign(row.id, baseRef.current.revision, "save", { files, label: `Kept before restoring version ${v.version_number}` });
        if (res.status === "conflict") {
          setConflict({ revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
          return `This design changed ${place.elsewhere}. Choose what to keep first, then restore.`;
        }
        if (res.status !== "saved") return `Couldn't keep your unsaved changes, so nothing was restored. ${place.check}`;
        setBase(res);
        if (inWorkspace) wsRef.current?.markSaved(files);
        else {
          const ef = controllerRef.current?.getFiles();
          if (ef) controllerRef.current?.markSaved(ef);
        }
      }
    }
    const res = await store.restoreVersion(v.id, baseRef.current.revision);
    if (res.status === "conflict") {
      setConflict({ revision: res.revision, updated_at: res.updated_at, version_number: res.version_number });
      return `This design changed ${place.elsewhere}. Choose what to keep first, then restore.`;
    }
    if (res.status !== "saved") return "Couldn't restore that version. Please try again.";
    await reloadFromAccount(`Restored version ${v.version_number} as version ${res.version_number}. Undo in each tab brings back what was there.`);
    setLastSave(null);
    setDialog(null);
    setMsg({ ok: true, text: `Restored version ${v.version_number}. It is now version ${res.version_number}; everything before it is still in the history.` });
    return null;
  };

  const saveAs = async (name: string, description: string): Promise<string | null> => {
    if (!store) return "Not signed in.";
    const files = inWorkspace ? wsRef.current?.getFiles() : controllerRef.current?.getFiles();
    const merged = currentMap() ?? (row.files as Record<string, string>);
    const sim = files ? await summaryFor(files) : undefined;
    const { data, error } = await store.createDesign({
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
    await wsRef.current?.dropDraft();
    window.location.assign(designHref(data.id));
    return null;
  };

  const duplicate = async () => {
    if (!store) return;
    setBusy(true);
    const { data, error } = await store.duplicateDesign(row.id);
    setBusy(false);
    if (error || !data) return setMsg({ ok: false, text: error?.message?.includes("200 designs") ? "You can keep up to 200 designs. Delete one first." : "The design couldn't be duplicated. Please try again." });
    window.location.assign(designHref(data as string));
  };

  const exportFile = (kind: "design" | "testbench" | "zip") => {
    const map = currentMap();
    const files = inWorkspace && map ? splitDesignFiles(map, lang, top) : (controllerRef.current?.getFiles() ?? savedFiles);
    if (!files) return;
    if (kind === "zip") {
      const all = map ?? mergeDesignFiles(row.files, files);
      saveToDevice(`${zipBaseName(row.name)}.zip`, designZip({ name: row.name, top: (map && parseConfig(map[PROJECT_FILE]).top) || row.top_module, language: HDL_LABEL[row.language] ?? row.language, files: all }), "application/zip");
    } else saveToDevice(downloadName(files[kind].path, kind === "design" ? "design.v" : "testbench.v"), files[kind].text);
    setDialog(null);
  };

  const openList = async () => {
    setDialog("open");
    if (!store) return;
    const { data } = await store.listDesigns();
    setOpenRows((data as DesignListRow[] | null) ?? []);
  };

  const dirtyNow = () => !!(inWorkspace ? wsRef.current?.dirty : controllerRef.current?.dirty);

  return (
    <>
      {Header ? <Header /> : <ChipLabHeader />}
      {/* The workspace has side panels: it may use a wide screen. */}
      <Container className={cn(Header ? "space-y-3 py-4" : "space-y-4 py-6 sm:py-8", inWorkspace && "!max-w-[120rem]")}>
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
            {inWorkspace ? projectLanguages(row.files) || (HDL_LABEL[row.language] ?? row.language) : (HDL_LABEL[row.language] ?? row.language)} · version {row.version_number} · saved {when(row.updated_at)}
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
              <Button size="sm" variant="outline" className="shrink-0" onClick={openExport} data-testid="design-export">
                Export
              </Button>
              {cloud && (
                <Button size="sm" variant="outline" className="shrink-0" onClick={() => setDialog("share")} data-testid="design-share">
                  Share
                </Button>
              )}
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
          {!isCircuit && (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              disabled={busy}
              onClick={() => void switchView(inWorkspace ? "classic" : "workspace")}
              data-testid="design-view-toggle"
              data-view={view}
              title={inWorkspace ? "Switch to the simple two-tab editor (design and testbench, with synthesis and the gate diagram)" : "Switch to the multi-file workspace"}
            >
              {inWorkspace ? "Simple view" : "Workspace view"}
            </Button>
          )}
          {!isCircuit && cloud && (
            <ButtonLink href={`${ROUTES.chipLabProject}?id=${row.id}`} size="sm" variant="outline" className="shrink-0" data-testid="design-project-page" title="Specifications, design files, results, traceability and exports">
              Project page
            </ButtonLink>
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
            <p className="font-medium">This design was changed somewhere else since you started these edits.</p>
            <p className="mt-1">
              {place.elsewhereStart} saved version {conflict.version_number} at {when(conflict.updated_at)}. Nothing was overwritten, and your edits are kept {place.draftsIn}. Autosave is paused until you choose:
            </p>
            {!!conflict.files?.length && (
              <ul className="mt-1 list-disc pl-5" data-testid="conflict-files">
                {conflict.files.map((f) => (
                  <li key={f.path + f.kind}>
                    <span className="font-mono text-xs">{f.path}</span>: {CONFLICT_TEXT[f.kind]}
                  </li>
                ))}
              </ul>
            )}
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
        {row.deleted_at && (
          <Alert variant="warning" data-testid="design-trashed">
            This design is in the trash. Restore it from {cloud && <>its <a className="underline" href={`${ROUTES.chipLabProject}?id=${row.id}`}>project page</a> or </>}the {cloud ? "Chip Lab home page" : "Projects page"} before you work on it; changes made here may be lost when it is deleted forever.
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
          <Alert variant="info">This is a logic circuit from the circuit builder. It is kept safely {place.inHome}, but Chip Lab&apos;s Verilog editor can&apos;t open circuit-builder designs.</Alert>
        ) : (
          userId &&
          inWorkspace && (
            <WorkspaceLoader
              key={row.id}
              store={store!}
              userId={userId}
              designId={row.id}
              projectName={row.name}
              description={row.description}
              language={row.language}
              rowTop={row.top_module}
              versionNumber={row.version_number}
              storageKey={workspaceDraftKey(userId, row.id)}
              saved={workspaceSaved!}
              savedAt={row.updated_at}
              getBase={() => baseRef.current}
              onStaleDraft={onStaleDraft}
              createdAt={row.created_at}
              owner={owner}
              onRefresh={refreshProject}
              getRevision={() => baseRef.current.revision}
              onSave={saveProject}
              autosave={autosave && !conflict}
              controllerRef={wsRef}
              onSimulationResult={onProjectSimulation}
              externalDirty={simUnsaved}
              savedText={savedText}
            />
          )
        )}
        {!isCircuit && view === "classic" && (
          savedFiles &&
          userId && (
            <ChipLabEditor
              design={row}
              storageKey={draftKey(userId, row.id)}
              saved={savedFiles}
              savedAt={row.updated_at}
              getBase={() => baseRef.current}
              onStaleDraft={onStaleDraft}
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
          if (!store) return "Not signed in.";
          const res = await store.renameDesign(row.id, name, description, row.name);
          if (res.status !== "saved") return res.status === "error" && /^It was renamed/.test(res.message) ? res.message : "The design couldn't be renamed. Please try again.";
          // A rename is a new revision too; the editor's files are unchanged, so carry on from it.
          if (baseRef.current.revision === res.revision - 1) setBase(res);
          setRow({ ...row, name: res.name, description, revision: res.revision, updated_at: res.updated_at });
          setDialog(null);
          setMsg({ ok: true, text: `Renamed to "${res.name}".` });
          return null;
        }}
      />
      <SaveAsDialog open={dialog === "save-as"} name={`Copy of ${row.name}`.slice(0, 120)} description={row.description} onClose={() => setDialog(null)} onSaveAs={saveAs} />
      <Dialog open={dialog === "open"} onClose={() => setDialog(null)} title="Open a design" testId="open-dialog">
        {openRows === null ? <p className="text-sm text-muted-foreground">Loading your designs…</p> : <DesignList rows={openRows} compact currentId={row.id} onChanged={() => {}} />}
        <p className="mt-3 text-xs text-muted-foreground">{autosave ? `Autosave keeps your work ${place.inHome} as you go.` : `Unsaved changes stay as a draft ${place.draftsIn} when you open another design.`}</p>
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
            {inWorkspace ? "Whole project as a ZIP" : "Both as a ZIP"}
          </Button>
        </div>
      </Dialog>
      {!isCircuit && (
        <VersionHistory open={dialog === "history"} onClose={() => setDialog(null)} designId={row.id} language={row.language} currentVersion={row.version_number} onRestore={restore} />
      )}
      {!isCircuit && cloud && (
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
            if (inWorkspace) {
              const map = currentMap() ?? filesMap(row.files);
              const parts = splitDesignFiles(map, lang, top);
              wsRef.current?.loadFiles(
                { ...map, [parts.design.path]: template.design, [parts.testbench.path]: template.testbench },
                `The design and testbench files are back to the "${template.title}" template. Nothing is saved until you save; earlier versions stay in the history.`,
              );
              setDialog(null);
              return;
            }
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
        title="Move this design to the trash?"
        body={<>&ldquo;{row.name}&rdquo; goes to the trash with everything in it. Its share links stop working while it is there. You can restore it, or delete it forever, from the trash on the Chip Lab home page.</>}
        confirmLabel="Move to trash"
        danger
        testId="delete-dialog"
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          if (!store) return;
          const error = await store.trashDesign(row.id, true);
          if (error) {
            setDialog(null);
            return setMsg({ ok: false, text: "The design couldn't be moved to the trash. Please try again." });
          }
          await controllerRef.current?.dropDraft();
          await wsRef.current?.dropDraft();
          router.replace(ROUTES.chipLab);
        }}
      />
    </>
  );
}
