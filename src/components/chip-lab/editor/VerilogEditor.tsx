"use client";

/**
 * The Chip Lab Verilog editor (CodeMirror 6).
 *
 * Load it through ChipLabEditor (next/dynamic), so CodeMirror downloads only on a design page.
 *
 * - Two tabs, Design and Testbench. Each keeps its own CodeMirror state, so switching keeps the text, the cursor
 *   and the undo history of both.
 * - Every edit is kept as a browser draft (IndexedDB, debounced, see editor-storage.ts) and restored after a
 *   refresh or an accidental close. Drafts never leave the browser. Save writes to the account and adds a version
 *   to the design's history. Autosave (Chip Lab Phase 7, optional, on by default) also writes to the account a few
 *   seconds after typing stops; if the design was saved elsewhere in the meantime it stops and reports a conflict.
 * - New, Open, Reset and Format are ordinary edits, so Undo takes each of them back. Format only re-indents, and
 *   shows what it will change before it changes anything.
 * - On phones: a symbol bar, 16px text, and a keyboard mode that pins the editor and the symbol bar to the visible
 *   area above the on-screen keyboard (window.visualViewport).
 */
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit } from "@codemirror/language";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from "@codemirror/view";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { onBeforeClose, onSaveNow, onWorkspaceCommand, saveBlob } from "@/features/chip-lab/platform/device";
import { place } from "@/features/chip-lab/platform/words";
import { sameFiles } from "./design-files";
import { draftBaseFields, isStaleDraft, staleDraftText, type DraftBase, type DraftBaseFields } from "./draft-base";
import { createDraftSaver, deleteDraft, loadDraft, writeDraft, type DraftSaver } from "./editor-storage";
import { chipLabEditorTheme } from "./editor-theme";
import {
  EDITOR_FILE_KINDS,
  EDITOR_FILE_LABELS,
  MAX_OPEN_FILE_CHARS,
  type EditorController,
  type EditorDraft,
  type EditorFileKind,
  type EditorSaveOutcome,
  type EditorFiles,
  type EditorLanguage,
  type SaveStatus,
} from "./editor-types";
import { EditorToolbar, type ToolbarAction } from "./EditorToolbar";
import { planFormat, type FormatPlan } from "./format";
import { MobileSymbolBar } from "./MobileSymbolBar";
import { blankFile, starterFile } from "./starter-templates";
import { keyboardLikelyOpen, useCoarsePointer, useVisualViewport } from "./useVisualViewport";
import { chipLabLanguage } from "./verilog-language";
import { CompilePanel } from "@/features/chip-lab/compiler/CompilePanel";
import { SynthesisPanel } from "@/features/chip-lab/synthesis/SynthesisPanel";
import type { TabFile, TabKind } from "@/features/chip-lab/compiler/compile-files";
import { compilerDiagnostics, revealLine, setFocusLine, setLineMarks, type LineMark } from "@/features/chip-lab/compiler/editor-diagnostics";
import { crossProbe, scrollToLine, setMappedLines, setProbeLines, type EditorProbe } from "@/features/chip-lab/diagram/editor-crossprobe";
import { SimulatePanel } from "@/features/chip-lab/simulation/SimulatePanel";
import { usePlatform } from "@/features/chip-lab/platform/platform";
import type { RunKeeper } from "@/features/chip-lab/platform/run-keeper";
import type { SimExample } from "@/features/chip-lab/simulation/examples";
import type { SimulationResult } from "@/features/chip-lab/simulation/simulation-types";
import { createAutosaver, type Autosaver, type SaveOutcome } from "@/features/chip-lab/projects/DesignStorage";

export interface VerilogEditorProps {
  /** IndexedDB key for this user's draft of this design (draftKey(userId, designId)). */
  storageKey: string;
  /** The files as saved in the account: the baseline for "saved" and for Discard draft. */
  saved: EditorFiles;
  /** The saved design's updated_at, to spot a newer save from another device. */
  savedAt: string | null;
  /** The saved copy the editor's text is based on (kept with each browser draft). */
  getBase: () => DraftBase;
  /** A restored draft was written from an older copy than the account's: the page asks what to keep. */
  onStaleDraft: (draft: DraftBaseFields) => void;
  language: EditorLanguage;
  /** Top module name, used by New and Reset. */
  top: string;
  /** Other unsaved changes on the page (such as the design name), so Save stays available. */
  externalDirty?: boolean;
  /**
   * Saves both files to the account. "manual" is the Save button or Ctrl+S; "auto" is autosave. Resolves "saved",
   * "conflict" (changed elsewhere; nothing written) or "error" (true/false also accepted). The page shows its own
   * messages.
   */
  onSave: (files: EditorFiles, mode: "manual" | "auto") => Promise<EditorSaveOutcome>;
  /** Autosave to the account a few seconds after typing stops (Chip Lab Phase 7). Off when omitted. */
  autosave?: boolean;
  /** Filled with a controller for the page (load another copy, read files, drop the draft). */
  controllerRef?: React.MutableRefObject<EditorController | null>;
  /** A simulation finished, with the files it ran on (for the design's optional simulation summary). */
  onSimulationResult?: (result: SimulationResult, files: EditorFiles) => void;
  /** Which design this is, for keeping what is run on it (where the store keeps it). */
  design?: { id: string; name: string };
  /** Words for the "saved" status, e.g. "Saved · version 4". */
  savedText?: string;
}

type Notice = { variant: "info" | "success" | "warning" | "danger"; text: string; discard?: boolean } | null;

const EXT_ACCEPT = ".v,.vh,.sv,.svh,.vhd,.vhdl,.txt,text/plain";

function baseExtensions(lang: EditorLanguage, narrow: boolean, extra: Extension): Extension {
  return [
    lineNumbers(),
    foldGutter({ openText: "▾", closedText: "▸" }),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    EditorState.allowMultipleSelections.of(false),
    indentOnInput(),
    indentUnit.of("    "),
    EditorState.tabSize.of(4),
    bracketMatching(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    chipLabLanguage(lang),
    chipLabEditorTheme,
    compilerDiagnostics,
    crossProbe,
    narrow ? EditorView.lineWrapping : [],
    EditorView.contentAttributes.of({ autocapitalize: "off", autocorrect: "off", spellcheck: "false", "aria-label": "Verilog source" }),
    extra,
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, { key: "Tab", run: indentMore }, { key: "Shift-Tab", run: indentLess }]),
  ];
}

const statusText = (s: SaveStatus, dirtyName: boolean, savedText?: string): string => {
  switch (s.kind) {
    case "loading":
      return "Loading…";
    case "saved":
      return dirtyName ? "Unsaved changes" : (savedText ?? (s.auto ? `Autosaved to ${place.home}` : `Saved to ${place.home}`));
    case "unsaved":
      return "Unsaved changes";
    case "draft":
      return `Unsaved · draft kept ${place.draftsIn}`;
    case "saving":
      return s.auto ? "Autosaving…" : `Saving to ${place.home}…`;
    case "conflict":
      return `Not saved · changed ${place.elsewhere}`;
    case "error":
      return `Unsaved · couldn't ${place.keepDraft}`;
  }
};

const timeText = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export default function VerilogEditor({ storageKey, saved, savedAt, getBase, onStaleDraft, language, top, externalDirty = false, onSave, autosave = false, controllerRef, onSimulationResult, design, savedText }: VerilogEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const statesRef = useRef<Record<EditorFileKind, EditorState> | null>(null);
  const activeRef = useRef<EditorFileKind>("design");
  const savedRef = useRef(saved);
  const pathsRef = useRef({ design: saved.design.path, testbench: saved.testbench.path });
  const saverRef = useRef<DraftSaver | null>(null);
  const getBaseRef = useRef(getBase);
  getBaseRef.current = getBase;
  const onStaleDraftRef = useRef(onStaleDraft);
  onStaleDraftRef.current = onStaleDraft;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<() => void>(() => {});
  /** Gate diagram: called with a Design-tab line when the learner clicks a line or moves to another line. */
  const probeListenerRef = useRef<((line: number) => void) | null>(null);

  const [active, setActive] = useState<EditorFileKind>("design");
  const [status, setStatus] = useState<SaveStatus>({ kind: "loading" });
  const [history_, setHistory] = useState({ undo: 0, redo: 0 });
  const [notice, setNotice] = useState<Notice>(null);
  const [formatPlan, setFormatPlan] = useState<FormatPlan | null>(null);
  const [focused, setFocused] = useState(false);
  const [ready, setReady] = useState(false);
  const statusRef = useRef(status);
  statusRef.current = status;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const autosaveOnRef = useRef(autosave);
  autosaveOnRef.current = autosave;
  const autosaverRef = useRef<Autosaver | null>(null);
  const savingRef = useRef(false);
  const manualQueuedRef = useRef(false);
  const persistRef = useRef<(mode: "manual" | "auto") => Promise<SaveOutcome | "skipped">>(async () => "skipped");
  const simFilesRef = useRef<EditorFiles | null>(null);
  const onSimRef = useRef(onSimulationResult);
  onSimRef.current = onSimulationResult;

  const coarse = useCoarsePointer();
  const vp = useVisualViewport();
  const keyboardMode = coarse && focused && keyboardLikelyOpen(vp);

  /** The current text of both tabs (the active one from the live view). */
  const currentFiles = useCallback((): EditorFiles | null => {
    const states = statesRef.current;
    const view = viewRef.current;
    if (!states || !view) return null;
    const text = (k: EditorFileKind) => (k === activeRef.current ? view.state : states[k]).doc.toString();
    return {
      design: { path: pathsRef.current.design, text: text("design") },
      testbench: { path: pathsRef.current.testbench, text: text("testbench") },
    };
  }, []);

  const refreshHistory = useCallback((state: EditorState) => setHistory({ undo: undoDepth(state), redo: redoDepth(state) }), []);

  /** After any edit: compare with the saved copy and schedule (or drop) the browser draft. */
  const afterEdit = useCallback(() => {
    const files = currentFiles();
    const saver = saverRef.current;
    if (!files || !saver) return;
    if (sameFiles(files, savedRef.current)) {
      saver.cancel();
      autosaverRef.current?.cancel();
      void deleteDraft(storageKey).catch(() => {});
      setStatus((s) => (s.kind === "saving" ? s : { kind: "saved", auto: s.kind === "saved" ? s.auto : false }));
      return;
    }
    // A conflict stays on screen until the learner chooses what to keep.
    setStatus((s) => (s.kind === "saving" || s.kind === "conflict" ? s : { kind: "unsaved" }));
    saver.schedule({ version: 1, key: storageKey, files, active: activeRef.current, updatedAt: Date.now(), ...draftBaseFields(getBaseRef.current()) });
    if (autosaveOnRef.current && statusRef.current.kind !== "conflict") autosaverRef.current?.touch();
  }, [currentFiles, storageKey]);

  const afterEditRef = useRef(afterEdit);
  afterEditRef.current = afterEdit;
  // The saved copy moved on under unsaved edits (a rename here): the stored draft follows.
  useEffect(() => {
    const files = currentFiles();
    if (files && !sameFiles(files, savedRef.current)) afterEditRef.current();
  }, [savedAt, currentFiles]);

  // Create the editor once, after reading any browser draft.
  useEffect(() => {
    let cancelled = false;
    const saver = createDraftSaver({
      write: writeDraft,
      onWritten: (d) => setStatus((s) => (s.kind === "unsaved" ? { kind: "draft", at: d.updatedAt } : s)),
      onError: () => setStatus({ kind: "error", message: `${place.draftStore} refused the draft.` }),
    });
    saverRef.current = saver;
    const autosaver = createAutosaver({ run: () => persistRef.current("auto") });
    autosaverRef.current = autosaver;

    const extra: Extension = [
      EditorView.updateListener.of((u: ViewUpdate) => {
        if (u.docChanged) afterEditRef.current();
        if (u.docChanged || u.transactions.length) setHistory({ undo: undoDepth(u.state), redo: redoDepth(u.state) });
        if (u.focusChanged) setFocused(u.view.hasFocus);
        // Keyboard moves to another line (pointer clicks are handled below, so a click on the same line counts too).
        if (u.selectionSet && activeRef.current === "design" && probeListenerRef.current && u.transactions.some((t) => t.isUserEvent("select") && !t.isUserEvent("select.pointer"))) {
          const before = u.startState.doc.lineAt(u.startState.selection.main.head).number;
          const after = u.state.doc.lineAt(u.state.selection.main.head).number;
          if (before !== after) probeListenerRef.current(after);
        }
      }),
      EditorView.domEventHandlers({
        click: (e, view) => {
          if (activeRef.current !== "design" || !probeListenerRef.current) return false;
          const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
          if (pos !== null) probeListenerRef.current(view.state.doc.lineAt(pos).number);
          return false;
        },
      }),
      keymap.of([
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            saveRef.current();
            return true;
          },
        },
      ]),
    ];
    const narrow = typeof window !== "undefined" && window.innerWidth < 640;
    const make = (doc: string) => EditorState.create({ doc, extensions: baseExtensions(language, narrow, extra) });

    void (async () => {
      let draft: EditorDraft | null = null;
      try {
        draft = await loadDraft(storageKey);
      } catch {
        if (!cancelled) setNotice({ variant: "warning", text: `${place.host} won't keep drafts (private browsing or storage turned off). Save to ${place.home} to keep your work.` });
      }
      if (cancelled || !hostRef.current) return;
      const base = savedRef.current;
      const useDraft = !!draft && !sameFiles(draft.files, base);
      const files = useDraft && draft ? draft.files : base;
      if (useDraft && draft) pathsRef.current = { design: draft.files.design.path, testbench: draft.files.testbench.path };
      statesRef.current = { design: make(files.design.text), testbench: make(files.testbench.text) };
      const first: EditorFileKind = useDraft && draft ? draft.active : "design";
      activeRef.current = first;
      setActive(first);
      viewRef.current = new EditorView({ state: statesRef.current[first], parent: hostRef.current });
      if (useDraft && draft) {
        if (isStaleDraft(draft, getBaseRef.current())) {
          onStaleDraftRef.current(draft);
          setStatus({ kind: "conflict" });
          setNotice({ variant: "warning", text: staleDraftText(timeText(draft.updatedAt)) });
        } else {
          setStatus({ kind: "draft", at: draft.updatedAt });
          setNotice({ variant: "info", text: `Restored your unsaved draft from ${timeText(draft.updatedAt)}.`, discard: true });
        }
      } else {
        if (draft) void deleteDraft(storageKey).catch(() => {});
        setStatus({ kind: "saved" });
      }
      setReady(true);
    })();

    // Leaving or hiding the page writes any pending draft at once.
    const flush = () => void saver.flush();
    const onHide = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      void saver.flush();
      autosaver.dispose();
      viewRef.current?.destroy();
      viewRef.current = null;
    };
    // The editor is created once per design; props that change later are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  // The Mac app's menu, and its wait for unsaved work before it closes a window.
  useEffect(
    () =>
      onWorkspaceCommand((c) => {
        if (c !== "save") return false;
        saveRef.current();
        return true;
      }),
    [],
  );
  useEffect(
    () =>
      onBeforeClose(async () => {
        await saverRef.current?.flush();
        if (autosaveOnRef.current && (statusRef.current.kind === "unsaved" || statusRef.current.kind === "draft")) await persistRef.current("auto");
      }),
    [],
  );

  useEffect(
    () =>
      onSaveNow(async () => {
        if (statusRef.current.kind === "unsaved" || statusRef.current.kind === "draft") await persistRef.current("auto");
        return statusRef.current.kind === "saved";
      }),
    [],
  );

  // Autosave switched off: drop a pending one. Switched on with unsaved work: schedule one.
  useEffect(() => {
    if (!autosave) autosaverRef.current?.cancel();
    else if (ready && (statusRef.current.kind === "unsaved" || statusRef.current.kind === "draft")) autosaverRef.current?.touch();
  }, [autosave, ready]);

  // Keep the active line clear of the keyboard and the symbol bar whenever the visible area changes.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !focused) return;
    view.requestMeasure();
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "nearest", yMargin: 48 }) });
  }, [vp?.height, vp?.offsetTop, keyboardMode, focused]);

  /** Replaces the whole active file as one undoable edit. */
  const replaceActive = useCallback((text: string, userEvent: string) => {
    const view = viewRef.current;
    if (!view) return;
    // isolateHistory: New, Open and Reset are each their own Undo step, never merged with typing before or after.
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, userEvent, scrollIntoView: true, annotations: isolateHistory.of("full") });
  }, []);

  const switchTab = (next: EditorFileKind) => {
    const view = viewRef.current;
    const states = statesRef.current;
    if (!view || !states || next === activeRef.current) return;
    states[activeRef.current] = view.state;
    activeRef.current = next;
    view.setState(states[next]);
    setActive(next);
    setFormatPlan(null);
    refreshHistory(states[next]);
    // Desktop: carry on typing. Phones: don't pop the keyboard just for switching tabs.
    if (!coarse) view.focus();
  };

  /** Writes both files to the account (manual Save or autosave), one save at a time. */
  const persist = useCallback(
    async (mode: "manual" | "auto"): Promise<SaveOutcome | "skipped"> => {
      const files = currentFiles();
      if (!files) return "skipped";
      if (savingRef.current) {
        // Save pressed while an autosave is on its way: run it right after.
        if (mode === "manual") manualQueuedRef.current = true;
        return "skipped";
      }
      if (mode === "auto" && (sameFiles(files, savedRef.current) || statusRef.current.kind === "conflict")) return "skipped";
      savingRef.current = true;
      await saverRef.current?.flush();
      setStatus({ kind: "saving", auto: mode === "auto" });
      const res = await onSaveRef.current(files, mode).catch((): EditorSaveOutcome => "error");
      savingRef.current = false;
      if (res === "rebased") return persistRef.current(mode);
      const outcome: SaveOutcome = res === true ? "saved" : res === false ? "error" : res;
      if (outcome === "saved") {
        savedRef.current = files;
        saverRef.current?.cancel();
        if (mode === "manual") autosaverRef.current?.cancel();
        await deleteDraft(storageKey).catch(() => {});
        // Edits made while the save was in flight are still unsaved.
        const now = currentFiles();
        if (now && !sameFiles(now, files)) {
          setStatus({ kind: "unsaved" });
          afterEditRef.current();
        } else setStatus({ kind: "saved", auto: mode === "auto" });
        if (mode === "manual") setNotice(null);
      } else if (outcome === "conflict") {
        autosaverRef.current?.cancel();
        setStatus({ kind: "conflict" });
        // Keep the work as a browser draft while the learner decides.
        const now = currentFiles();
        if (now) saverRef.current?.schedule({ version: 1, key: storageKey, files: now, active: activeRef.current, updatedAt: Date.now(), ...draftBaseFields(getBaseRef.current()) });
      } else {
        setStatus({ kind: "unsaved" });
        afterEditRef.current();
      }
      if (manualQueuedRef.current) {
        manualQueuedRef.current = false;
        void persistRef.current("manual");
      }
      return outcome;
    },
    [currentFiles, storageKey],
  );
  persistRef.current = persist;
  const save = useCallback(async () => {
    await persist("manual");
  }, [persist]);
  saveRef.current = () => void save();

  const download = () => {
    const files = currentFiles();
    if (!files) return;
    const f = files[activeRef.current];
    saveBlob(f.path.split("/").pop() || "design.v", new Blob([f.text], { type: "text/plain" }));
  };

  const onOpenFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text().catch(() => null);
    if (text === null) return setNotice({ variant: "danger", text: "Couldn't read that file." });
    if (text.length > MAX_OPEN_FILE_CHARS) return setNotice({ variant: "danger", text: "That file is too long for the editor (200,000 characters at most)." });
    if (text.includes("\u0000")) return setNotice({ variant: "danger", text: "That doesn't look like a text file." });
    replaceActive(text, "input.open");
    setNotice({ variant: "info", text: `Opened ${file.name} into ${EDITOR_FILE_LABELS[activeRef.current]}. Undo brings back what was there.` });
  };

  const onAction = (a: ToolbarAction) => {
    const view = viewRef.current;
    if (!view) return;
    const label = EDITOR_FILE_LABELS[activeRef.current];
    switch (a) {
      case "new":
        replaceActive(blankFile(activeRef.current, language, top), "input.new");
        setNotice({ variant: "info", text: `${label} now holds an empty module. Undo brings your code back.` });
        break;
      case "reset":
        replaceActive(starterFile(activeRef.current, language, top), "input.reset");
        setNotice({ variant: "info", text: `${label} is back to the starter file. Undo brings your code back.` });
        break;
      case "open":
        fileInputRef.current?.click();
        break;
      case "save":
        void save();
        break;
      case "undo":
        undo(view);
        break;
      case "redo":
        redo(view);
        break;
      case "find":
        openSearchPanel(view);
        break;
      case "download":
        download();
        break;
      case "format": {
        const plan = planFormat(view.state);
        if (plan === "tidy") setNotice({ variant: "success", text: "The indentation is already tidy. Nothing to change." });
        else if (plan === "unsafe") setNotice({ variant: "warning", text: "Format couldn't tidy this file without touching code, so it changed nothing." });
        else {
          setNotice(null);
          setFormatPlan(plan);
        }
        break;
      }
    }
  };

  const applyFormat = () => {
    const view = viewRef.current;
    if (!view || !formatPlan) return;
    // The plan is for the document it was made from; re-plan if the text changed since.
    const fresh = planFormat(view.state);
    setFormatPlan(null);
    if (typeof fresh === "string") return;
    view.dispatch({ changes: fresh.changes, userEvent: "input.format", scrollIntoView: true, annotations: isolateHistory.of("full") });
    setNotice({ variant: "success", text: "Indentation tidied. Undo puts it back." });
  };

  const discardDraft = () => {
    const view = viewRef.current;
    const states = statesRef.current;
    if (!view || !states) return;
    const base = savedRef.current;
    pathsRef.current = { design: base.design.path, testbench: base.testbench.path };
    // As undoable edits in each tab, in case Discard was a mistake.
    for (const k of EDITOR_FILE_KINDS) {
      const st = k === activeRef.current ? view.state : states[k];
      const tr = st.update({ changes: { from: 0, to: st.doc.length, insert: base[k].text }, userEvent: "input.discard", annotations: isolateHistory.of("full") });
      if (k === activeRef.current) view.dispatch(tr);
      else states[k] = tr.state;
    }
    afterEditRef.current();
    setNotice({ variant: "info", text: `Draft discarded: showing the copy saved ${place.inHome}. Undo brings the draft back in each tab.` });
  };

  const insert = (text: string) => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: "input.type" });
    view.focus();
  };
  const tab = () => {
    const view = viewRef.current;
    if (!view) return;
    const sel = view.state.selection.main;
    if (sel.empty) view.dispatch(view.state.replaceSelection("    "), { scrollIntoView: true, userEvent: "input.type" });
    else indentMore(view);
    view.focus();
  };

  /** Compile panel: the current text of both tabs. */
  const compileFiles = useCallback((): TabFile[] | null => {
    const files = currentFiles();
    if (!files) return null;
    return EDITOR_FILE_KINDS.map((k) => ({ kind: k, path: files[k].path, text: files[k].text }));
  }, [currentFiles]);

  /** Compile panel: show a message's line, switching tab if needed. */
  const jumpTo = useCallback(
    (kind: TabKind, line: number) => {
      if (kind !== activeRef.current) switchTab(kind);
      const view = viewRef.current;
      if (!view) return;
      // Phones: don't pop the keyboard just to show a line.
      revealLine(view, line, !coarse);
    },
    // switchTab reads refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [coarse],
  );

  /** Simulate panel: put an example in both tabs, as undoable edits (Undo in each tab brings the old code back). */
  const loadExample = useCallback((ex: SimExample) => {
    const view = viewRef.current;
    const states = statesRef.current;
    if (!view || !states) return;
    const text: Record<EditorFileKind, string> = { design: ex.design, testbench: ex.testbench };
    for (const k of EDITOR_FILE_KINDS) {
      const st = k === activeRef.current ? view.state : states[k];
      const tr = st.update({ changes: { from: 0, to: st.doc.length, insert: text[k] }, userEvent: "input.example", annotations: isolateHistory.of("full") });
      if (k === activeRef.current) view.dispatch(tr);
      else states[k] = tr.state;
    }
    afterEditRef.current();
    setNotice({ variant: "info", text: `Loaded the example "${ex.title}" into both tabs. Undo in each tab brings your code back; nothing is saved until you press Save.` });
  }, []);

  /** Compile panel: replace the error/warning marks in both tabs. */
  const showMarks = useCallback((marks: Record<TabKind, LineMark[]>) => {
    const view = viewRef.current;
    const states = statesRef.current;
    if (!view || !states) return;
    for (const k of EDITOR_FILE_KINDS) {
      const effects = [setLineMarks.of(marks[k]), setFocusLine.of(null)];
      if (k === activeRef.current) view.dispatch({ effects });
      else states[k] = states[k].update({ effects }).state;
    }
  }, []);

  /** Gate diagram: highlight lines of the Design tab, mark lines that have gates, report clicked lines. */
  const probe = useMemo<EditorProbe>(
    () => ({
      show: (p, reveal) => {
        const view = viewRef.current;
        const states = statesRef.current;
        if (!view || !states) return;
        if (reveal && activeRef.current !== "design") switchTab("design");
        const effects = [setProbeLines.of(p)];
        if (activeRef.current === "design") {
          view.dispatch({ effects });
          if (reveal && p?.lines.length) scrollToLine(view, p.lines[0]);
        } else states.design = states.design.update({ effects }).state;
      },
      mark: (lines) => {
        const view = viewRef.current;
        const states = statesRef.current;
        if (!view || !states) return;
        const effects = [setMappedLines.of(lines)];
        if (activeRef.current === "design") view.dispatch({ effects });
        else states.design = states.design.update({ effects }).state;
      },
      listen: (cb) => {
        probeListenerRef.current = cb;
      },
      designText: () => currentFiles()?.design.text ?? null,
    }),
    // switchTab and currentFiles read refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** Replace both tabs with these files as undoable edits (the inactive tab first, then the visible one). */
  const replaceBoth = useCallback((files: EditorFiles, userEvent: string) => {
    const view = viewRef.current;
    const states = statesRef.current;
    if (!view || !states) return;
    pathsRef.current = { design: files.design.path, testbench: files.testbench.path };
    const order = EDITOR_FILE_KINDS.filter((k) => k !== activeRef.current).concat(activeRef.current);
    for (const k of order) {
      const st = k === activeRef.current ? view.state : states[k];
      const tr = st.update({ changes: { from: 0, to: st.doc.length, insert: files[k].text }, userEvent, annotations: isolateHistory.of("full") });
      if (k === activeRef.current) view.dispatch(tr);
      else states[k] = tr.state;
    }
    afterEditRef.current();
  }, []);

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = {
      getFiles: () => currentFiles(),
      loadSaved: (files, message) => {
        savedRef.current = files;
        replaceBoth(files, "input.load");
        setStatus({ kind: "saved" });
        if (message) setNotice({ variant: "info", text: message });
      },
      loadFiles: (text, message) => {
        const now = currentFiles();
        if (!now) return;
        replaceBoth({ design: { ...now.design, text: text.design }, testbench: { ...now.testbench, text: text.testbench } }, "input.template");
        if (message) setNotice({ variant: "info", text: message });
      },
      markSaved: (files) => {
        savedRef.current = files;
        const now = currentFiles();
        if (now && sameFiles(now, files)) {
          saverRef.current?.cancel();
          autosaverRef.current?.cancel();
          void deleteDraft(storageKey).catch(() => {});
          setStatus({ kind: "saved" });
        } else {
          setStatus({ kind: "unsaved" });
          afterEditRef.current();
        }
      },
      dropDraft: async () => {
        autosaverRef.current?.cancel();
        saverRef.current?.cancel();
        await deleteDraft(storageKey).catch(() => {});
      },
      get dirty() {
        const f = currentFiles();
        return !!f && !sameFiles(f, savedRef.current);
      },
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, currentFiles, replaceBoth, storageKey]);

  /** Simulate panel: remember the files a run starts from, so its result can be matched to the code. */
  const simulateFiles = useCallback((): TabFile[] | null => {
    simFilesRef.current = currentFiles();
    return compileFiles();
  }, [currentFiles, compileFiles]);
  const simulationDone = useCallback((r: SimulationResult) => {
    if (simFilesRef.current) onSimRef.current?.(r, simFilesRef.current);
  }, []);

  const { store } = usePlatform();
  const [designId, designName] = [design?.id, design?.name];
  const keep = useMemo<RunKeeper | null>(() => {
    // The website keeps none of this, and doesn't load the code for it.
    if (!store?.synthesis || !designId) return null;
    // There at once, so that a run started before the code has loaded is kept too.
    let loading: Promise<RunKeeper> | null = null;
    const keeper = () =>
      (loading ??= import("@/features/chip-lab/platform/run-keeper").then(
        (m) => m.runKeeper(store, { id: designId, name: designName ?? "", revision: () => getBaseRef.current().revision ?? 0 }, (text) => setNotice({ variant: "warning", text }))!,
      ));
    return {
      compile: async (...a) => (await keeper()).compile(...a),
      simulate: async (...a) => (await keeper()).simulate(...a),
      synthesis: async (...a) => (await keeper()).synthesis(...a),
      listSynthesis: async () => (await keeper()).listSynthesis(),
      openSynthesis: async (run) => (await keeper()).openSynthesis(run),
      remove: async (run) => (await keeper()).remove(run),
    };
  }, [store, designId, designName]);

  const dirty = status.kind === "unsaved" || status.kind === "draft" || status.kind === "error" || status.kind === "conflict";
  const shownStatus = statusText(status, externalDirty, savedText);
  const statusTone = status.kind === "saved" && !externalDirty ? "text-success" : status.kind === "error" || status.kind === "conflict" ? "text-danger" : "text-muted-foreground";

  // Keyboard mode: pin the whole editor to the visible area above the keyboard.
  const pinned = useMemo<React.CSSProperties | undefined>(
    () => (keyboardMode && vp ? { position: "fixed", top: vp.offsetTop, left: vp.offsetLeft, width: vp.width, height: vp.height, zIndex: 60, margin: 0 } : undefined),
    [keyboardMode, vp],
  );

  return (
    <div
      className={cn("flex flex-col overflow-hidden border border-border bg-card", keyboardMode ? "rounded-none" : "rounded-xl shadow-card")}
      style={{ ...pinned, ["--chip-editor-font" as string]: coarse ? "16px" : "14px" }}
      data-testid="verilog-editor"
      data-keyboard-mode={keyboardMode ? "true" : "false"}
      data-ready={ready ? "true" : "false"}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3">
        <div role="tablist" aria-label="Files" className="flex gap-1">
          {EDITOR_FILE_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={active === k}
              data-testid={`editor-tab-${k}`}
              onMouseDown={(e) => !coarse && e.preventDefault()}
              onClick={() => switchTab(k)}
              className={cn(
                "-mb-px border-b-2 px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active === k ? "border-brand text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {EDITOR_FILE_LABELS[k]}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className={cn("text-xs", statusTone)} role="status" aria-live="polite" data-testid="editor-status" data-status={status.kind}>
            {shownStatus}
          </span>
          {keyboardMode && (
            <Button size="sm" variant="ghost" onClick={() => viewRef.current?.contentDOM.blur()} data-testid="editor-done">
              Done
            </Button>
          )}
        </div>
      </div>

      {!keyboardMode && (
        <div className="border-b border-border px-3 py-2">
          <EditorToolbar onAction={onAction} canUndo={history_.undo > 0} canRedo={history_.redo > 0} canSave={ready && (dirty || externalDirty)} saving={status.kind === "saving"} />
        </div>
      )}

      {!keyboardMode && formatPlan && (
        <div className="border-b border-border px-3 py-2" data-testid="format-preview">
          <Alert variant="info">
            <p>
              Format will re-indent {formatPlan.reindented} line{formatPlan.reindented === 1 ? "" : "s"}
              {formatPlan.trimmed ? ` and remove trailing spaces on ${formatPlan.trimmed} line${formatPlan.trimmed === 1 ? "" : "s"}` : ""}. Only spacing changes; your code stays the same,
              and Undo puts it back.
            </p>
            <div className="mt-2 flex gap-2">
              <Button size="sm" onClick={applyFormat} data-testid="format-apply">
                Apply
              </Button>
              <Button size="sm" variant="outline" onClick={() => setFormatPlan(null)} data-testid="format-cancel">
                Cancel
              </Button>
            </div>
          </Alert>
        </div>
      )}

      {!keyboardMode && notice && (
        <div className="border-b border-border px-3 py-2" data-testid="editor-notice">
          <Alert variant={notice.variant}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{notice.text}</span>
              <span className="flex gap-2">
                {notice.discard && (
                  <Button size="sm" variant="outline" onClick={discardDraft} data-testid="editor-discard-draft">
                    Discard draft
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => setNotice(null)} aria-label="Dismiss">
                  Dismiss
                </Button>
              </span>
            </div>
          </Alert>
        </div>
      )}

      <div
        ref={hostRef}
        className={cn("min-h-0 overflow-hidden", keyboardMode ? "flex-1" : "h-[60vh] min-h-[18rem] md:h-[65vh]")}
        data-testid="editor-host"
      />

      {coarse && <MobileSymbolBar onInsert={insert} onTab={tab} />}

      {/* Kept mounted in keyboard mode (hidden) so a running compile and its result survive typing on a phone. */}
      <div className={keyboardMode ? "hidden" : undefined}>
        <CompilePanel getFiles={compileFiles} top={top} language={language} onJump={jumpTo} onMarks={showMarks} keep={keep} />
        <SimulatePanel getFiles={simulateFiles} top={top} language={language} onJump={jumpTo} onLoadExample={loadExample} onResult={simulationDone} keep={keep} />
        {/* Synthesis (Yosys) is separate from compiling and from simulation: it reads the Design tab only. */}
        <SynthesisPanel getFiles={compileFiles} top={top} language={language} onJump={jumpTo} probe={probe} keep={keep} />
      </div>

      {!keyboardMode && (
        <p className="hidden border-t border-border px-3 py-1.5 text-xs text-muted-foreground md:block">
          Ctrl/⌘+F find and replace · Ctrl/⌘+Z undo · Ctrl/⌘+Shift+Z redo · Ctrl/⌘+S save a version · {autosave ? "autosave is on" : `drafts are kept ${place.draftsIn} until you save`}
        </p>
      )}

      <input ref={fileInputRef} type="file" accept={EXT_ACCEPT} className="hidden" onChange={(e) => void onOpenFile(e)} data-testid="editor-file-input" />
    </div>
  );
}
