"use client";

/**
 * The Chip Lab HDL workspace: a desktop-style, four-panel environment for multi-file Verilog and SystemVerilog
 * projects, shown to learners as RTL Studio (../studio holds its parts; docs/CHIP_LAB_RTL_STUDIO.md describes it).
 *
 *   top     toolbar (project, save status, open file, language, top module, Compile, Run testbench, panels)
 *   left    project explorer (files and folders by role, generated results) and search across files
 *   centre  tabbed editor (one CodeMirror state per file: text, cursor, undo history and error marks are kept
 *           per file; .v/.vh use a Verilog-2005 mode, .sv/.svh a SystemVerilog mode)
 *   bottom  problems, compile output, simulation output, waveform, run history
 *   right   project and file details, compile and simulation settings; outline; editor preferences
 *
 * Compiling and simulating run in Web Workers (WebAssembly), never on a server and never through a shell, so the
 * page stays responsive and a run can be stopped at any point (the worker is terminated). Each run is recorded in
 * the account (chip_lab_runs, with its full log in private Storage), owned by the signed-in user through RLS.
 *
 * Load it through WorkspaceLoader (next/dynamic) so CodeMirror and this code download only on a design page.
 */
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, toggleComment } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from "@codemirror/language";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { snippet } from "@codemirror/autocomplete";
import { EditorState, Prec, type Extension, type Text } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, type ViewUpdate } from "@codemirror/view";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { chipLabEditorTheme } from "@/components/chip-lab/editor/editor-theme";
import type { EditorSaveOutcome, SaveStatus } from "@/components/chip-lab/editor/editor-types";
import { planFormat, type FormatPlan } from "@/components/chip-lab/editor/format";
import { chipLabLanguage, type ChipLabEditorMode } from "@/components/chip-lab/editor/verilog-language";
import { Dialog } from "../projects/Dialog";
import { ConfirmDialog } from "../projects/DesignDialogs";
import { createAutosaver, downloadName, saveToDevice, zipBaseName, type Autosaver, type SaveOutcome } from "../projects/DesignStorage";
import { makeZip } from "../projects/zip";
import { PRODUCT } from "../branding";
import { COMPILER_VERSION } from "../compiler/compiler-types";
import type { CompilerService } from "../compiler/compiler-service";
import { countBySeverity } from "../compiler/diagnostic-parser";
import { compilerDiagnostics, revealLine, setLineMarks, type LineMark } from "../compiler/editor-diagnostics";
import type { SimulationService } from "../simulation/simulation-service";
import type { SimulationResult, WaveData } from "../simulation/simulation-types";
import {
  allFolders,
  baseName,
  configAfterDelete,
  folderOf,
  freePath,
  isHdl,
  isUnder,
  languageOf,
  MAX_FILE_CHARS,
  MAX_PROJECT_BYTES,
  projectBytes,
  MAX_PROJECT_FILES,
  movedConfig,
  NEW_FILE_TYPES,
  newFileText,
  parseConfig,
  pathProblem,
  PROJECT_FILE,
  projectTypeOf,
  renamePath,
  roleOf,
  serializeConfig,
  simLimitSeconds,
  type ProjectConfig,
} from "./project-files";
import {
  allDeclarations,
  buildProjectRequest,
  classifyCompile,
  COMPILE_CLASS_TEXT,
  deleteWarnings,
  designTop,
  filesSha256,
  generationFor,
  hdlFiles,
  includeDirsAfterMove,
  projectChecks,
  projectDiagnostics,
  runLogText,
  selectedTestbench,
  simulationStatusText,
  sourceFiles,
  testbenchFiles,
  testbenchTop,
  type CompileClass,
  type ProjectDiagnostic,
  type ProjectView,
} from "./project-build";
import { checkProject, type SupportIssue } from "./sv-support";
import { assertionResults, instrumentAssertions, withAssertions, assertionLog, type AssertionResult } from "./assertions";
import { buildRunReport } from "./run-report";
import { testbenchText } from "./testbench-template";
import { deleteRun, listDesignCoverage, listRunAssertions, listRunCoverage, listRuns, readRunLog, readRunWave, recordRun, RUN_LIST_COLUMNS, type NewRun, type RunCoverageRow, type RunListRow } from "./run-history";
import { assertionCoverage, coverageFromRows, type CoverageResult } from "./coverage";
import { openWave, type OpenedWave, type WaveSource } from "./wave-client";
import { createWorkspaceDraftSaver, deleteWorkspaceDraft, loadWorkspaceDraft, sameFileMap, writeWorkspaceDraft, type WorkspaceDraft } from "./workspace-storage";
import { ImportDialog } from "./ImportDialog";
import type { AppliedImport } from "./project-import";
import type { HdlWorkspaceProps, WorkspaceController } from "./workspace-types";
import { fileBadge, ProjectExplorer } from "./ProjectExplorer";
import { CHIP_LAB_GIT_ENABLED } from "@/lib/features";
import { GitPanel } from "../git/GitPanel";
import { readLink, type GitLink } from "../git/git-client";
import { localChanges } from "../git/git-state";
import { WorkspaceInspector } from "./WorkspaceInspector";
import { hdlCompletions } from "../studio/completion";
import { MOD, prefsCompartment, prefsExtensions, studioExtensions } from "../studio/editor-setup";
import { snippetTemplate, type HdlSnippet } from "../studio/hdl-snippets";
import { definitionAt, hitAt, referencesAt, type Place, type Project, type SearchOptions } from "../studio/navigation";
import { OutlinePanel } from "../studio/OutlinePanel";
import { PreferencesPanel } from "../studio/PreferencesPanel";
import { SearchPanel, type PlaceList } from "../studio/SearchPanel";
import { Splitter } from "../studio/Splitter";
import { createCursorStore, CursorText, indentText, StudioToolbar } from "../studio/StudioBars";
import { QuickOpen, SnippetDialog, TemplateFilesDialog } from "../studio/StudioDialogs";
import { LIMITS, loadLayout, loadPrefs, loadTabs, saveLayout, savePrefs, saveTabs, type StudioLayout, type StudioPrefs } from "../studio/studio-prefs";
import { WorkspaceOutput, type CompileShown, type OutputTab, type SimShown } from "./WorkspaceOutput";

/** SHA-256 of every Verilog/SystemVerilog file in the project (to tell which runs used the code as it is now). */
const projectSha = (files: Record<string, string>) => filesSha256(hdlFiles(files).map((p) => ({ name: p, text: files[p] })));

// ---------------------------------------------------------------------------------------------- engines

let compilerP: Promise<CompilerService> | null = null;
let simulatorP: Promise<SimulationService> | null = null;
const getCompiler = () => (compilerP ??= import("../compiler/compiler-service").then((m) => new m.CompilerService()));
const getSimulator = () => (simulatorP ??= import("../simulation/simulation-service").then((m) => new m.SimulationService()));

const PHASE_TEXT: Record<string, string> = {
  loading: "Loading the engine…",
  preprocessing: "Preprocessing…",
  compiling: "Compiling…",
  simulating: "Simulating…",
  parsing: "Reading the waveform…",
};

/** The editor mode for a file: Verilog and SystemVerilog are separate modes, never one for both. */
export function editorModeFor(path: string): ChipLabEditorMode {
  const l = languageOf(path);
  if (l === "verilog") return "verilog-2005";
  if (l === "systemverilog") return "systemverilog";
  if (l === "vhdl") return "vhdl";
  if (l === "markdown") return "markdown";
  return "text";
}
const MODE_LABEL: Record<ChipLabEditorMode, string> = {
  "verilog-2005": "Verilog-2005",
  verilog: "Verilog",
  systemverilog: "SystemVerilog",
  vhdl: "VHDL",
  markdown: "Markdown",
  text: "Plain text",
};

const statusText = (s: SaveStatus, savedText?: string): string => {
  switch (s.kind) {
    case "loading":
      return "Loading…";
    case "saved":
      return savedText ?? (s.auto ? "Autosaved to your account" : "Saved to your account");
    case "unsaved":
      return "Unsaved changes";
    case "draft":
      return "Unsaved · draft kept in this browser";
    case "saving":
      return s.auto ? "Autosaving…" : "Saving to your account…";
    case "conflict":
      return "Not saved · changed on another device or tab";
    case "error":
      return "Unsaved · couldn't keep a browser draft";
  }
};

const timeText = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const NO_FILES: Record<string, string> = {};

/** A document's text, made once per version of the document (long files are read by several things after an edit). */
const docTexts = new WeakMap<Text, string>();
const docText = (doc: Text): string => {
  let t = docTexts.get(doc);
  if (t === undefined) docTexts.set(doc, (t = doc.toString()));
  return t;
};

/** After typing stops for this long: compare with the saved copy, write the draft, refresh outlines and checks. */
const SETTLE_MS = 250;
/** Look for a newer copy in the account when the page is looked at again, and every so often while it is. */
const NEWER_EVERY_MS = 60_000;
const NEWER_GAP_MS = 15_000;

type LeftTab = "files" | "search";
type RightTab = "project" | "outline" | "preferences";

type Notice = { variant: "info" | "success" | "warning" | "danger"; text: string; discard?: boolean } | null;
type FileDialog =
  | { kind: "move"; path: string; type: "file" | "folder" }
  | { kind: "template"; folder: string }
  | { kind: "snippets" }
  | { kind: "quick-open" }
  /** Closing a tab whose changes aren't saved. */
  | { kind: "close-tab"; path: string }
  | { kind: "upload"; folder: string; files: Record<string, string> }
  /** A link was followed with changes that couldn't be saved first. */
  | { kind: "leave"; link: HTMLAnchorElement }
  | { kind: "new-file"; folder: string } | { kind: "new-folder"; parent: string } | { kind: "rename"; path: string; type: "file" | "folder" } | { kind: "delete"; path: string; type: "file" | "folder" } | null;

export default function HdlWorkspace(props: HdlWorkspaceProps) {
  const { db, userId, designId, storageKey, saved, savedAt, autosave, controllerRef } = props;

  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const tabStripRef = useRef<HTMLDivElement>(null);
  /** Editor state per opened file. The active file's live state is the view's. */
  const statesRef = useRef(new Map<string, EditorState>());
  /** Text of every file; for the active file the view is authoritative (synced on tab switch). */
  const textsRef = useRef<Record<string, string>>({ ...saved });
  const savedRef = useRef<Record<string, string>>({ ...saved });
  const activeRef = useRef<string | null>(null);
  const tabsRef = useRef<string[]>([]);
  const marksRef = useRef<Record<string, LineMark[]>>({});
  const extraRef = useRef<Extension>([]);
  const emptyStateRef = useRef<EditorState | null>(null);

  const [paths, setPaths] = useState<string[]>(() => Object.keys(saved).sort());
  const [config, setConfigState] = useState<ProjectConfig>(() => parseConfig(saved[PROJECT_FILE]));
  const configRef = useRef(config);
  configRef.current = config;
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [dirtySet, setDirtySet] = useState<Set<string>>(new Set());
  const dirtyAllRef = useRef(false);
  const [status, setStatus] = useState<SaveStatus>({ kind: "loading" });
  const statusRef = useRef(status);
  statusRef.current = status;
  /** The last save didn't reach the account (cleared by the next one that does). */
  const [saveFailed, setSaveFailed] = useState(false);
  const saveFailedRef = useRef(saveFailed);
  saveFailedRef.current = saveFailed;
  const [notice, setNotice] = useState<Notice>(null);
  const [cursorStore] = useState(createCursorStore);
  /** Goes up once typing pauses: the outline, checks and searches read the files again then, not on every key. */
  const [editTick, setEditTick] = useState(0);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyNowRef = useRef(new Set<string>());

  // RTL Studio: preferences, layout, search and navigation.
  const [prefs, setPrefs] = useState<StudioPrefs>(loadPrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [layout, setLayoutState] = useState<StudioLayout>(() => loadLayout(window.innerWidth));
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const [coarse] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  const [full, setFull] = useState(false);
  const [leftTab, setLeftTab] = useState<LeftTab>("files");
  const [rightTab, setRightTab] = useState<RightTab>("project");
  const [findText, setFindText] = useState("");
  const [searchOptions, setSearchOptions] = useState<SearchOptions>({ matchCase: false, wholeWord: false });
  const [searchFocus, setSearchFocus] = useState(0);
  const [places, setPlaces] = useState<PlaceList | null>(null);
  /** A short answer from navigation ("No declaration of x was found"), shown in the status bar. */
  const [navNote, setNavNote] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [formatPlan, setFormatPlan] = useState<FormatPlan | null>(null);
  const [dialog, setDialog] = useState<FileDialog>(null);
  const [panel, setPanel] = useState<null | "files" | "settings">(null);

  const [phase, setPhase] = useState<string | null>(null);
  const runningRef = useRef<null | "compile" | "simulate">(null);
  const [compileShown, setCompileShown] = useState<CompileShown | null>(null);
  const [simShown, setSimShown] = useState<SimShown | null>(null);
  const [, setWave] = useState<WaveData | null>(null);
  // Phase 3: the waveform open in the Waveforms tab (kept in the waveform worker) and the coverage shown.
  const [waveSrc, setWaveSrc] = useState<WaveSource | null>(null);
  const [waveState, setWaveState] = useState<{ key: string | null; busy: boolean; error: string | null }>({ key: null, busy: false, error: null });
  const [coverage, setCoverage] = useState<{ runId: string; at: Date; results: CoverageResult[]; note: string | null } | null>(null);
  const [covHistory, setCovHistory] = useState<RunCoverageRow[] | null>(null);
  const [problems, setProblems] = useState<ProjectDiagnostic[]>([]);
  const [support, setSupport] = useState<SupportIssue[]>([]);
  const [outTab, setOutTab] = useState<OutputTab>("problems");
  const [lastStatus, setLastStatus] = useState<{ text: string; tone: "ok" | "bad" | "warn" | "info" } | null>(null);
  const [runs, setRuns] = useState<RunListRow[] | null>(null);
  const [openRun, setOpenRun] = useState<{ run: RunListRow; text: string | null | "loading"; assertions: AssertionResult[] | null } | null>(null);
  const [historyFilter, setHistoryFilter] = useState("");
  const [currentSha, setCurrentSha] = useState<string | null>(null);
  const [outNotice, setOutNotice] = useState<string | null>(null);
  // Source control (Phase 4): the design's repository link, and whether the panel is open.
  const [gitOpen, setGitOpen] = useState(() => CHIP_LAB_GIT_ENABLED && typeof window !== "undefined" && /(?:^#|&)git=/.test(window.location.hash));
  const [gitLink, setGitLink] = useState<GitLink | null>(null);
  const gitLinkRef = useRef<GitLink | null>(null);
  gitLinkRef.current = gitLink;
  const problemIdx = useRef(-1);
  /** The next new file is a testbench (fill it with a testbench for the design top). */
  const tbTemplateRef = useRef(false);

  const onSaveRef = useRef(props.onSave);
  onSaveRef.current = props.onSave;
  const propsRef = useRef(props);
  propsRef.current = props;
  const autosaveOnRef = useRef(autosave);
  autosaveOnRef.current = autosave;
  const saverRef = useRef<ReturnType<typeof createWorkspaceDraftSaver> | null>(null);
  const autosaverRef = useRef<Autosaver | null>(null);
  const savingRef = useRef(false);
  const manualQueuedRef = useRef(false);
  /** Set once leaving is settled: the learner chose to, or the page has put the unsaved work somewhere else. */
  const leavingRef = useRef(false);
  const actionsRef = useRef({ save: () => {}, compile: () => {}, simulate: () => {}, next: (() => {}) as (d: 1 | -1) => void, format: () => {}, follow: (() => false) as (pos: number) => boolean });

  // ------------------------------------------------------------------------------------------- files

  /** Every file as it is now. */
  const currentFiles = useCallback((): Record<string, string> => {
    const out = { ...textsRef.current };
    const a = activeRef.current;
    if (a && viewRef.current && a in out) out[a] = docText(viewRef.current.state.doc);
    return out;
  }, []);

  const [completions] = useState(() =>
    hdlCompletions(() => (activeRef.current ? { path: activeRef.current, project: { files: currentFiles(), includeDirs: configRef.current.includeDirs } } : null)),
  );

  const makeState = useCallback((path: string, doc: string) => {
    let st = EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        foldGutter({ openText: "▾", closedText: "▸" }),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        drawSelection(),
        indentOnInput(),
        bracketMatching(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        chipLabLanguage(editorModeFor(path)),
        chipLabEditorTheme,
        compilerDiagnostics,
        EditorView.contentAttributes.of({ autocapitalize: "off", autocorrect: "off", spellcheck: "false", "aria-label": `${path} source` }),
        extraRef.current,
        prefsCompartment.of(prefsExtensions(prefsRef.current, completions)),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, { key: "Tab", run: indentMore }, { key: "Shift-Tab", run: indentLess }]),
      ],
    });
    const marks = marksRef.current[path];
    if (marks?.length) st = st.update({ effects: setLineMarks.of(marks) }).state;
    return st;
  }, [completions]);

  /** Recomputes which files differ from the saved copy, schedules the browser draft and autosave. */
  const afterEdit = useCallback(() => {
    const files = currentFiles();
    const base = savedRef.current;
    const d = new Set<string>();
    for (const p of Object.keys(files)) if (base[p] !== files[p]) d.add(p);
    const removed = Object.keys(base).some((p) => !(p in files));
    dirtyNowRef.current = d;
    setDirtySet((prev) => (prev.size === d.size && [...d].every((p) => prev.has(p)) ? prev : d));
    const dirty = d.size > 0 || removed;
    dirtyAllRef.current = dirty;
    const saver = saverRef.current;
    if (!saver) return;
    if (!dirty) {
      saver.cancel();
      autosaverRef.current?.cancel();
      void deleteWorkspaceDraft(storageKey).catch(() => {});
      setStatus((s) => (s.kind === "saving" ? s : { kind: "saved", auto: s.kind === "saved" ? s.auto : false }));
      return;
    }
    setStatus((s) => (s.kind === "saving" || s.kind === "conflict" ? s : s.kind === "draft" ? s : { kind: "unsaved" }));
    saver.schedule({ version: 1, key: storageKey, files, open: tabsRef.current, active: activeRef.current, updatedAt: Date.now(), baseUpdatedAt: savedAt });
    if (autosaveOnRef.current && statusRef.current.kind !== "conflict") autosaverRef.current?.touch();
  }, [currentFiles, storageKey, savedAt]);
  const afterEditRef = useRef(afterEdit);
  afterEditRef.current = afterEdit;

  /** Does now what was waiting for typing to pause. */
  const settle = useCallback(() => {
    if (settleTimer.current === null) return;
    clearTimeout(settleTimer.current);
    settleTimer.current = null;
    afterEditRef.current();
    setEditTick((n) => n + 1);
  }, []);

  /** On every change of the open file. Kept small: everything that reads whole files waits for a pause (settle). */
  const onDocChange = useCallback(() => {
    const a = activeRef.current;
    dirtyAllRef.current = true;
    if (a && !dirtyNowRef.current.has(a)) {
      dirtyNowRef.current = new Set(dirtyNowRef.current).add(a);
      setDirtySet(dirtyNowRef.current);
    }
    setStatus((s) => (s.kind === "saving" || s.kind === "conflict" || s.kind === "draft" || s.kind === "unsaved" ? s : { kind: "unsaved" }));
    if (autosaveOnRef.current && statusRef.current.kind !== "conflict") autosaverRef.current?.touch();
    if (settleTimer.current !== null) clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(settle, SETTLE_MS);
  }, [settle]);

  const refreshCursor = useCallback(
    (st: EditorState) => {
      const main = st.selection.main;
      const line = st.doc.lineAt(main.head);
      cursorStore.set({ line: line.number, col: main.head - line.from + 1, lines: st.doc.lines, selected: main.to - main.from, cursors: st.selection.ranges.length });
    },
    [cursorStore],
  );

  /** Shows a file in the editor (the previous file's state is kept). */
  const switchTo = useCallback(
    (path: string | null) => {
      const view = viewRef.current;
      if (!view) return;
      const prev = activeRef.current;
      if (prev && prev in textsRef.current) {
        textsRef.current[prev] = docText(view.state.doc);
        statesRef.current.set(prev, view.state);
      }
      setNavNote(null);
      activeRef.current = path;
      setActive(path);
      setFormatPlan(null);
      if (!path) {
        view.setState(emptyStateRef.current!);
        return;
      }
      let st = statesRef.current.get(path);
      if (!st) {
        st = makeState(path, textsRef.current[path] ?? "");
        statesRef.current.set(path, st);
      }
      view.setState(st);
      refreshCursor(st);
    },
    [makeState, refreshCursor],
  );

  const setTabsBoth = (next: string[]) => {
    tabsRef.current = next;
    setTabs(next);
  };

  const openFile = useCallback(
    (path: string, focus = true) => {
      if (!(path in textsRef.current) || path === PROJECT_FILE) return;
      if (!tabsRef.current.includes(path)) setTabsBoth([...tabsRef.current, path]);
      if (activeRef.current !== path) switchTo(path);
      setPanel((p) => (p === "files" ? null : p));
      if (focus) viewRef.current?.focus();
    },
    [switchTo],
  );

  /** Closes a tab. Unsaved changes are saved first (autosave on), or asked about. */
  const requestClose = async (path: string) => {
    settle();
    if (!dirtyNowRef.current.has(path)) return closeTab(path);
    if (autosaveOnRef.current && statusRef.current.kind !== "conflict" && !savingRef.current && (await persistRef.current("auto")) === "saved" && !dirtyNowRef.current.has(path)) return closeTab(path);
    setDialog({ kind: "close-tab", path });
  };

  /** Puts one file back to the copy saved in the account (an ordinary edit: Undo brings the changes back). */
  const revertFile = (path: string) => {
    const text = savedRef.current[path];
    if (text === undefined) return;
    const view = viewRef.current;
    if (path === activeRef.current && view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
    else {
      textsRef.current[path] = text;
      const st = statesRef.current.get(path);
      if (st) statesRef.current.set(path, st.update({ changes: { from: 0, to: st.doc.length, insert: text } }).state);
    }
    afterEditRef.current();
  };

  const closeTab = (path: string) => {
    const i = tabsRef.current.indexOf(path);
    if (i < 0) return;
    const next = tabsRef.current.filter((p) => p !== path);
    setTabsBoth(next);
    if (activeRef.current === path) switchTo(next[Math.min(i, next.length - 1)] ?? null);
  };

  // Keep the active file's tab in view when there are more tabs than fit.
  useEffect(() => {
    const strip = tabStripRef.current;
    const tab = strip?.querySelector<HTMLElement>("[data-active-tab=true]");
    if (!strip || !tab) return;
    // Only the strip scrolls (scrollIntoView could move the page too).
    const [s, t] = [strip.getBoundingClientRect(), tab.getBoundingClientRect()];
    if (t.left < s.left) strip.scrollLeft -= s.left - t.left;
    else if (t.right > s.right) strip.scrollLeft += t.right - s.right;
  }, [active, tabs]);

  /** Writes new settings into chiplab.project.json (an ordinary, saveable change). */
  const setConfig = useCallback(
    (next: ProjectConfig) => {
      textsRef.current[PROJECT_FILE] = serializeConfig(next);
      setConfigState(next);
      if (!paths.includes(PROJECT_FILE)) setPaths(Object.keys(textsRef.current).sort());
      afterEditRef.current();
    },
    [paths],
  );

  /** Puts a whole project in place (restore, conflict, reset, discard draft). */
  const replaceAll = useCallback(
    (files: Record<string, string>, asSaved: boolean, openTabs?: string[], activePath?: string | null) => {
      const view = viewRef.current;
      // The file being looked at stays in front if the new copy still has it.
      const front = activePath ?? activeRef.current;
      statesRef.current.clear();
      marksRef.current = {};
      textsRef.current = { ...files };
      if (asSaved) savedRef.current = { ...files };
      activeRef.current = null;
      const ps = Object.keys(files).sort();
      setPaths(ps);
      const cfg = parseConfig(files[PROJECT_FILE]);
      setConfigState(cfg);
      let t = (openTabs ?? tabsRef.current).filter((p) => p in files && p !== PROJECT_FILE);
      if (!t.length) {
        const pv: ProjectView = { files, config: cfg, rowTop: propsRef.current.rowTop, language: propsRef.current.language };
        const top = designTop(pv);
        const srcFile = allDeclarations(files).find((m) => m.name === top)?.file ?? hdlFiles(files).find((p) => roleOf(p) === "source");
        const tb = selectedTestbench(pv);
        t = [srcFile, tb].filter((x): x is string => !!x);
        if (!t.length) t = ps.filter((p) => p !== PROJECT_FILE).slice(0, 1);
      }
      setTabsBoth(t);
      if (view) switchTo(front && t.includes(front) ? front : (t[0] ?? null));
      afterEditRef.current();
    },
    [switchTo],
  );

  // ------------------------------------------------------------------------------------------- setup

  useEffect(() => {
    let cancelled = false;
    const saver = createWorkspaceDraftSaver({
      write: writeWorkspaceDraft,
      onWritten: (d) => setStatus((s) => (s.kind === "unsaved" ? { kind: "draft", at: d.updatedAt } : s)),
      onError: () => setStatus({ kind: "error", message: "Browser storage refused the draft." }),
    });
    saverRef.current = saver;
    const autosaver = createAutosaver({ run: () => persistRef.current("auto"), delay: () => prefsRef.current.autosaveDelay * 1000 });
    autosaverRef.current = autosaver;

    extraRef.current = [
      EditorView.updateListener.of((u: ViewUpdate) => {
        if (u.docChanged) onDocChange();
        if (u.docChanged || u.selectionSet) refreshCursor(u.state);
      }),
      Prec.highest(
        keymap.of([
          { key: "Mod-s", preventDefault: true, run: () => (actionsRef.current.save(), true) },
          { key: "Mod-b", preventDefault: true, run: () => (actionsRef.current.compile(), true) },
          { key: "Mod-Enter", preventDefault: true, run: () => (actionsRef.current.simulate(), true) },
          { key: "F8", preventDefault: true, run: () => (actionsRef.current.next(1), true) },
          { key: "Shift-F8", preventDefault: true, run: () => (actionsRef.current.next(-1), true) },
          { key: "Mod-/", run: toggleComment },
          { key: "Shift-Alt-f", preventDefault: true, run: () => (actionsRef.current.format(), true) },
        ]),
      ),
      studioExtensions((pos) => actionsRef.current.follow(pos)),
    ];
    emptyStateRef.current = EditorState.create({ doc: "", extensions: [chipLabEditorTheme, EditorState.readOnly.of(true), EditorView.editable.of(false)] });

    void (async () => {
      let draft: WorkspaceDraft | null = null;
      try {
        draft = await loadWorkspaceDraft(storageKey);
      } catch {
        if (!cancelled) setNotice({ variant: "warning", text: "This browser won't keep drafts (private browsing or storage turned off). Save to your account to keep your work." });
      }
      if (cancelled || !hostRef.current) return;
      viewRef.current = new EditorView({ state: emptyStateRef.current!, parent: hostRef.current });
      const last = loadTabs(storageKey);
      const useDraft = !!draft && !sameFileMap(draft.files, savedRef.current);
      if (useDraft && draft) {
        replaceAll(draft.files, false, last?.open ?? draft.open, last ? last.active : draft.active);
        const newer = !!(savedAt && draft.baseUpdatedAt && new Date(savedAt) > new Date(draft.baseUpdatedAt));
        setStatus({ kind: "draft", at: draft.updatedAt });
        setNotice({
          variant: newer ? "warning" : "info",
          text: newer
            ? `Restored your unsaved draft from ${timeText(draft.updatedAt)}. This design was saved again since then (perhaps on another device). Saving now replaces that version.`
            : `Restored your unsaved draft from ${timeText(draft.updatedAt)}.`,
          discard: true,
        });
      } else {
        if (draft) void deleteWorkspaceDraft(storageKey).catch(() => {});
        replaceAll(savedRef.current, true, last?.open, last?.active);
        setStatus({ kind: "saved" });
      }
      tabsLoadedRef.current = true;
      saveTabs(storageKey, { open: tabsRef.current, active: activeRef.current });
    })();

    const flush = () => {
      settle();
      void saver.flush();
    };
    const onHide = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush();
      autosaver.dispose();
      viewRef.current?.destroy();
      viewRef.current = null;
      void getCompiler().then((s) => s.cancel());
      void getSimulator().then((s) => s.cancel());
    };
    // Created once per design; later prop changes are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  // The files open here come back with the project on this device.
  const tabsLoadedRef = useRef(false);
  useEffect(() => {
    if (tabsLoadedRef.current) saveTabs(storageKey, { open: tabs, active });
  }, [storageKey, tabs, active]);

  // Preferences apply to every open file at once, without touching its text or Undo history.
  const changePrefs = useCallback(
    (next: StudioPrefs) => {
      setPrefs(next);
      savePrefs(next);
      const effects = prefsCompartment.reconfigure(prefsExtensions(next, completions));
      for (const [p, st] of statesRef.current) if (p !== activeRef.current) statesRef.current.set(p, st.update({ effects }).state);
      if (activeRef.current) viewRef.current?.dispatch({ effects });
    },
    [completions],
  );
  useEffect(() => viewRef.current?.requestMeasure(), [prefs.fontSize, prefs.theme, layout, full, wide]);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => setWide(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  useEffect(() => {
    if (!full) return;
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => void (document.body.style.overflow = before);
  }, [full]);

  const setLayout = useCallback(
    (patch: Partial<StudioLayout>) =>
      setLayoutState((l) => {
        const next = { ...l, ...patch };
        saveLayout(next);
        return next;
      }),
    [],
  );

  // A copy saved in another tab or on another device: loaded if nothing here is unsaved, otherwise the learner chooses.
  const checkingRef = useRef<Promise<void> | null>(null);
  const checkNewer = useCallback(() => {
    if (checkingRef.current || savingRef.current || !tabsLoadedRef.current || runningRef.current || statusRef.current.kind === "conflict" || saveFailedRef.current) return;
    checkingRef.current = (async () => {
      if (await propsRef.current.hasNewer()) {
        settle();
        const r = await propsRef.current.onRefresh();
        if (r === "conflict") {
          autosaverRef.current?.cancel();
          setStatus({ kind: "conflict" });
        }
      }
    })()
      .catch(() => {})
      .finally(() => void (checkingRef.current = null));
  }, [settle]);
  useEffect(() => {
    let last = Date.now();
    const look = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < NEWER_GAP_MS) return;
      last = Date.now();
      checkNewer();
    };
    const t = setInterval(look, NEWER_EVERY_MS);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(t);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [checkNewer]);

  useEffect(() => {
    if (!autosave) autosaverRef.current?.cancel();
    else if (statusRef.current.kind === "unsaved" || statusRef.current.kind === "draft") autosaverRef.current?.touch();
  }, [autosave]);

  useEffect(() => {
    if (!CHIP_LAB_GIT_ENABLED) return;
    let cancelled = false;
    void readLink(db, designId).then((l) => !cancelled && setGitLink(l));
    return () => {
      cancelled = true;
    };
  }, [db, designId]);

  /** The source revision a run's files came from: the linked commit, and whether these files differ from it. */
  const gitRunInfo = useCallback(async (files: Record<string, string>): Promise<Partial<NewRun>> => {
    const l = gitLinkRef.current;
    if (!l || l.status !== "active" || !l.baseCommit) return {};
    const s = await localChanges(files, l.baseBlobs, l.mapping).catch(() => null);
    return { git_repo: l.repo, git_branch: l.branch, git_commit: l.baseCommit, git_dirty: s ? s.changes.length > 0 : null };
  }, []);

  const refreshRuns = useCallback(async () => {
    const { data, error } = await listRuns(db, designId);
    setRuns(error ? [] : ((data as RunListRow[] | null) ?? []));
  }, [db, designId]);
  useEffect(() => void refreshRuns(), [refreshRuns]);
  const refreshCoverage = useCallback(async () => {
    const { data, error } = await listDesignCoverage(db, designId);
    setCovHistory(error ? [] : ((data as RunCoverageRow[] | null) ?? []));
  }, [db, designId]);
  useEffect(() => void refreshCoverage(), [refreshCoverage]);

  const showWave = useCallback((src: WaveSource | null, key: string | null, error: string | null = null) => {
    setWaveSrc((prev) => {
      if (prev && prev !== src) prev.close();
      return src;
    });
    setWaveState({ key, busy: false, error });
  }, []);
  /** Opens a past run's stored waveform in the Waveforms tab. */
  const openRunWave = useCallback(
    async (run: RunListRow) => {
      setOutTab("waveform");
      const key = `run:${run.id}`;
      if (waveSrc?.key === key) return;
      if (!run.wave_path) {
        setWaveState({ key, busy: false, error: "This run's waveform wasn't stored." });
        return;
      }
      setWaveState({ key, busy: true, error: null });
      const gz = await readRunWave(db, run.wave_path);
      if (!gz) {
        setWaveState({ key, busy: false, error: "The stored waveform couldn't be downloaded. Check your connection and try again." });
        return;
      }
      try {
        const ended = (run.summary as Record<string, unknown> | null) ?? {};
        const endSeconds = Number(ended.simTime) * Number(ended.precisionSeconds);
        const o = await openWave(key, new Date(run.created_at).toLocaleString(), gz, { gz: true, cutShort: run.status !== "completed", endSeconds: endSeconds > 0 ? endSeconds : undefined });
        showWave(o.source, key);
      } catch (e) {
        setWaveState({ key, busy: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
    [db, waveSrc, showWave],
  );
  // Opened from the project workspace's Results ("Open waveform"): ?run=<id> shows that run's stored waveform.
  const openedFromUrl = useRef(false);
  useEffect(() => {
    if (openedFromUrl.current) return;
    openedFromUrl.current = true;
    const rid = new URLSearchParams(window.location.search).get("run");
    if (!rid || !/^[0-9a-f-]{36}$/.test(rid)) return;
    void db
      .from("chip_lab_runs")
      .select(RUN_LIST_COLUMNS)
      .eq("id", rid)
      .eq("design_id", designId)
      .maybeSingle()
      .then(({ data }) => {
        if (data) void openRunWave(data as RunListRow);
        else setOutTab("history");
      });
  }, [db, designId, openRunWave]);
  const loadRunCoverage = useCallback(
    async (runId: string): Promise<CoverageResult[]> => {
      if (coverage?.runId === runId) return coverage.results;
      const { data } = await listRunCoverage(db, runId);
      return coverageFromRows((data as RunCoverageRow[] | null)?.map((r) => ({ ...r, items: r.items ?? [] })) ?? []);
    },
    [db, coverage],
  );

  // ------------------------------------------------------------------------------------------- save

  const persistRef = useRef<(mode: "manual" | "auto") => Promise<SaveOutcome | "skipped">>(async () => "skipped");
  const persist = useCallback(
    async (mode: "manual" | "auto"): Promise<SaveOutcome | "skipped"> => {
      if (!viewRef.current) return "skipped";
      // A look for a newer copy is under way: let it finish, so our own save isn't taken for someone else's.
      if (checkingRef.current) await checkingRef.current;
      settle();
      const files = currentFiles();
      if (savingRef.current) {
        if (mode === "manual") manualQueuedRef.current = true;
        return "skipped";
      }
      if (mode === "auto" && (sameFileMap(files, savedRef.current) || statusRef.current.kind === "conflict")) return "skipped";
      const big = Object.entries(files).find(([, t]) => t.length > MAX_FILE_CHARS);
      const total = projectBytes(files);
      if (big || total > MAX_PROJECT_BYTES || Object.keys(files).length > MAX_PROJECT_FILES) {
        if (mode === "manual")
          setNotice({
            variant: "danger",
            text: big
              ? `${big[0]} is too long to save (${MAX_FILE_CHARS.toLocaleString()} characters at most per file).`
              : total > MAX_PROJECT_BYTES
                ? `The project is too large to save: its files hold ${total.toLocaleString()} bytes of text, and a project can hold ${MAX_PROJECT_BYTES.toLocaleString()} (about 1 MB). Move large files, such as generated output, out of the project.`
                : `A project can have ${MAX_PROJECT_FILES} files at most.`,
          });
        return "error";
      }
      savingRef.current = true;
      await saverRef.current?.flush();
      setStatus({ kind: "saving", auto: mode === "auto" });
      const res = await onSaveRef.current(files, mode).catch((): EditorSaveOutcome => "error");
      const outcome: SaveOutcome = res === true ? "saved" : res === false ? "error" : res;
      savingRef.current = false;
      setSaveFailed(outcome === "error");
      if (outcome === "saved") {
        savedRef.current = files;
        saverRef.current?.cancel();
        if (mode === "manual") autosaverRef.current?.cancel();
        await deleteWorkspaceDraft(storageKey).catch(() => {});
        setStatus({ kind: "saved", auto: mode === "auto" });
        afterEditRef.current();
        if (mode === "manual") setNotice(null);
      } else if (outcome === "conflict") {
        autosaverRef.current?.cancel();
        setStatus({ kind: "conflict" });
        saverRef.current?.schedule({ version: 1, key: storageKey, files: currentFiles(), open: tabsRef.current, active: activeRef.current, updatedAt: Date.now(), baseUpdatedAt: savedAt });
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
    [currentFiles, storageKey, savedAt, settle],
  );
  persistRef.current = persist;

  useEffect(() => {
    if (!controllerRef) return;
    const ctl: WorkspaceController = {
      getFiles: () => (viewRef.current ? currentFiles() : null),
      loadSaved: (files, message) => {
        saverRef.current?.cancel();
        autosaverRef.current?.cancel();
        replaceAll(files, true);
        void deleteWorkspaceDraft(storageKey).catch(() => {});
        setStatus({ kind: "saved" });
        setNotice(message ? { variant: "info", text: message } : null);
      },
      loadFiles: (files, message) => {
        replaceAll(files, false);
        setNotice(message ? { variant: "info", text: message } : null);
      },
      markSaved: (files) => {
        savedRef.current = { ...files };
        setStatus({ kind: "saved" });
        afterEditRef.current();
      },
      dropDraft: async () => {
        // The page has put this work somewhere else (a copy, the other view) and is about to leave: don't ask.
        leavingRef.current = true;
        saverRef.current?.cancel();
        autosaverRef.current?.cancel();
        await deleteWorkspaceDraft(storageKey).catch(() => {});
      },
      save: () => persistRef.current("manual"),
      get dirty() {
        return dirtyAllRef.current;
      },
    };
    controllerRef.current = ctl;
    return () => {
      if (controllerRef.current === ctl) controllerRef.current = null;
    };
  }, [controllerRef, currentFiles, replaceAll, storageKey]);

  // ------------------------------------------------------------------------------------------- leaving with unsaved work

  /** Autosaves what is unsaved, waiting for a save already under way. False if it couldn't within a few seconds. */
  const saveBeforeLeaving = useCallback(async (): Promise<boolean> => {
    const pause = (ms: number) => new Promise<"late">((res) => setTimeout(() => res("late"), ms));
    const end = Date.now() + 8000;
    while (dirtyAllRef.current && Date.now() < end) {
      if (savingRef.current) await pause(100);
      else if ((await Promise.race([persistRef.current("auto"), pause(end - Date.now())])) !== "saved") break;
    }
    return !dirtyAllRef.current;
  }, []);

  useEffect(() => {
    // Closing or reloading the tab: the browser asks first. The draft is written either way (see pagehide above).
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyAllRef.current || leavingRef.current) return;
      void saverRef.current?.flush();
      e.preventDefault();
      e.returnValue = "";
    };
    // Following a link inside the site: save first, and ask only if that fails or autosave is off.
    const onClick = (e: MouseEvent) => {
      if (!dirtyAllRef.current || leavingRef.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!a || a.target === "_blank" || a.hasAttribute("download") || !/^https?:$/.test(a.protocol)) return;
      if (a.origin === location.origin && a.pathname === location.pathname && a.search === location.search) return;
      e.preventDefault();
      e.stopPropagation();
      void (async () => {
        if (autosaveOnRef.current && (await saveBeforeLeaving())) a.click();
        else setDialog({ kind: "leave", link: a });
      })();
    };
    // Back online: don't wait for the next retry.
    const onOnline = () => {
      if (dirtyAllRef.current && autosaveOnRef.current && statusRef.current.kind !== "conflict") void persistRef.current("auto");
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("online", onOnline);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("click", onClick, true);
    };
  }, [saveBeforeLeaving]);

  // ------------------------------------------------------------------------------------------- project view

  const filesNow = useCallback(() => currentFiles(), [currentFiles]);
  // Derived for the inspector; recomputed when the structure or settings change (and on each render after edits).
  const snapshot = useMemo(() => {
    void dirtySet;
    return currentFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths, config, dirtySet, status.kind, active, editTick]);
  const pv: ProjectView = { files: snapshot, config, rowTop: props.rowTop, language: props.language };
  const modules = useMemo(() => allDeclarations(snapshot), [snapshot]);
  const tbs = useMemo(() => testbenchFiles(snapshot), [snapshot]);
  const resolvedTb = selectedTestbench(pv);
  const built = useMemo(() => buildProjectRequest(pv, "compile"), [snapshot, config]); // eslint-disable-line react-hooks/exhaustive-deps
  const resolved = { top: designTop(pv), testbench: resolvedTb, testbenchTop: testbenchTop(pv), generation: generationFor(pv, built.compiled) };
  const folders = useMemo(() => allFolders(paths, config.folders), [paths, config.folders]);
  const checks = useMemo(() => projectChecks(pv, built.compiled), [snapshot, config, built]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The files and top of the last compile that succeeded: the only proof that a module really works as the top. */
  const [elaborated, setElaborated] = useState<{ top: string; at: Date; files: Record<string, string> } | null>(null);

  // ------------------------------------------------------------------------------------------- results

  const applyMarks = useCallback((diags: ProjectDiagnostic[], issues: SupportIssue[]) => {
    const m: Record<string, LineMark[]> = {};
    for (const d of diags) if (d.path && d.line) (m[d.path] ??= []).push({ line: d.line, severity: d.severity === "warning" ? "warning" : "error" });
    for (const s of issues) (m[s.file] ??= []).push({ line: s.line, severity: s.level === "block" ? "error" : "warning" });
    marksRef.current = m;
    for (const [p, st] of statesRef.current) {
      if (p === activeRef.current) continue;
      statesRef.current.set(p, st.update({ effects: setLineMarks.of(m[p] ?? []) }).state);
    }
    viewRef.current?.dispatch({ effects: setLineMarks.of(activeRef.current ? (m[activeRef.current] ?? []) : []) });
    problemIdx.current = -1;
  }, []);

  const problemFiles = useMemo(() => {
    const out: Record<string, "error" | "warning"> = {};
    for (const d of problems) if (d.path) out[d.path] = d.severity === "warning" && out[d.path] !== "error" ? "warning" : "error";
    for (const s of support) out[s.file] = s.level === "block" ? "error" : (out[s.file] ?? "warning");
    return out;
  }, [problems, support]);

  const jump = useCallback(
    (path: string, line: number) => {
      if (!(path in textsRef.current)) return;
      openFile(path, false);
      const view = viewRef.current;
      if (view) requestAnimationFrame(() => revealLine(view, line));
    },
    [openFile],
  );

  /** Opens a file and selects a stretch of it. */
  const goTo = useCallback(
    (path: string, at: number, end: number) => {
      if (!(path in textsRef.current)) return;
      openFile(path, false);
      setPanel(null);
      const view = viewRef.current;
      if (!view || activeRef.current !== path) return;
      const max = view.state.doc.length;
      view.dispatch({ selection: { anchor: Math.min(at, max), head: Math.min(end, max) }, effects: EditorView.scrollIntoView(Math.min(at, max), { y: "center" }), userEvent: "select" });
      view.focus();
    },
    [openFile],
  );

  const showLeft = useCallback(
    (tab: LeftTab) => {
      setLeftTab(tab);
      if (wide) setLayout({ leftOpen: true });
      else setPanel("files");
    },
    [wide, setLayout],
  );
  const showPlaces = useCallback(
    (title: string, list: Place[], note?: string) => {
      const files = currentFiles();
      setPlaces({ title, note, hits: list.map((x) => hitAt(x.path, files[x.path] ?? "", x.at, x.end)) });
      showLeft("search");
    },
    [currentFiles, showLeft],
  );
  const navProject = useCallback((): Project => ({ files: currentFiles(), includeDirs: configRef.current.includeDirs }), [currentFiles]);

  /** Go to the declaration of the name at `pos`. One place: go there. Several: list them. None: say why. */
  const follow = useCallback(
    (pos: number): boolean => {
      const path = activeRef.current;
      if (!path) return false;
      const d = definitionAt(navProject(), path, pos);
      setNavNote(null);
      if (!d.found.length) {
        setNavNote(d.why ?? null);
        return false;
      }
      if (d.found.length > 1) showPlaces(`${d.name} is declared in ${d.found.length} places`, d.found);
      else {
        const [f] = d.found;
        if (f.path === path && pos >= f.at && pos <= f.end) setNavNote(`This is where ${d.name} is declared. Shift+F12 lists its uses.`);
        else goTo(f.path, f.at, f.end);
      }
      return true;
    },
    [navProject, goTo, showPlaces],
  );
  const followCursor = () => viewRef.current && follow(viewRef.current.state.selection.main.head);
  const findUses = () => {
    const path = activeRef.current;
    if (!path || !viewRef.current) return;
    const r = referencesAt(navProject(), path, viewRef.current.state.selection.main.head);
    if (!r.places.length) return setNavNote(r.why ?? "No uses were found.");
    setNavNote(null);
    showPlaces(`Uses of ${r.name}`, r.places, r.places.length >= 500 ? "Only the first 500 are shown." : undefined);
  };

  const runConfig = (c: ProjectConfig, req: { top?: string }) => ({
    top: req.top ?? null,
    testbench: c.testbench || null,
    testbenchTop: c.testbenchTop || null,
    generation: c.generation,
    includeDirs: c.includeDirs,
    defines: c.defines,
    parameters: c.parameters,
    simParameters: c.simParameters,
    plusargs: c.plusargs,
    maxSimSeconds: simLimitSeconds(c) ?? null,
    runTimeoutSec: c.runTimeoutSec,
  });

  const record = async (run: NewRun, log: string, id?: string, waveGz?: Uint8Array | null) => {
    const res = await recordRun(db, userId, designId, run, log, id, waveGz);
    if (!res.ok) setOutNotice(`This run couldn't be added to the run history (${res.message}). Its output is still shown here.`);
    else if (!res.logSaved) setOutNotice("The run was added to the history, but its log couldn't be stored.");
    else if (res.waveSaved === false)
      setOutNotice(waveGz && waveGz.length > 8 * 1024 * 1024 ? "The waveform is too big to keep (over 8 MB compressed), so it can be viewed now but won't be in the run history." : "The run was added to the history, but its waveform couldn't be stored.");
    else setOutNotice(null);
    await Promise.all([refreshRuns(), refreshCoverage()]);
  };

  const compile = useCallback(async () => {
    if (runningRef.current || !viewRef.current) return;
    const files = currentFiles();
    const gitP = gitRunInfo(files);
    const cfg = configRef.current;
    const view: ProjectView = { files, config: cfg, rowTop: propsRef.current.rowTop, language: propsRef.current.language };
    const b = buildProjectRequest(view, "compile");
    if (b.problem) {
      setLastStatus({ text: b.problem, tone: "warn" });
      setOutNotice(b.problem);
      setOutTab("problems");
      return;
    }
    setLayout({ consoleOpen: true });
    runningRef.current = "compile";
    setPhase(PHASE_TEXT.loading);
    setOutNotice(null);
    const at = new Date();
    const svc = await getCompiler();
    const r = await svc.compile(b.request, { onPhase: (ph) => setPhase(ph === "idle" ? null : (PHASE_TEXT[ph] ?? null)) });
    runningRef.current = null;
    setPhase(null);
    const cls = classifyCompile(r);
    const diags = projectDiagnostics(r, files);
    applyMarks(diags, []);
    setProblems(diags);
    setSupport([]);
    setCompileShown({ result: r, cls, diags, compiled: b.compiled, top: b.request.top, at });
    setElaborated(cls === "success" && b.request.top ? { top: b.request.top, at, files } : null);
    const { errors, warnings } = countBySeverity(diags);
    setLastStatus({
      text: `${COMPILE_CLASS_TEXT[cls]}${errors ? ` · ${errors} error${errors === 1 ? "" : "s"}` : ""}${warnings ? ` · ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}`,
      tone: cls === "success" ? (warnings ? "warn" : "ok") : cls === "cancelled" ? "info" : "bad",
    });
    setOutTab(cls === "success" && !warnings ? "compile" : diags.length ? "problems" : "compile");
    const log = runLogText({ kind: "compile", project: propsRef.current.projectName, when: at, engine: PRODUCT.compiler, engineVersion: COMPILER_VERSION, request: b.request, compile: r, compileClass: cls });
    await record(
      {
        kind: "compile",
        engine: PRODUCT.compiler,
        engine_version: COMPILER_VERSION,
        status: cls,
        verdict: null,
        top_module: b.request.top ?? null,
        exit_code: r.exitCode,
        duration_ms: Math.round(r.durationMs),
        errors,
        warnings,
        summary: {
          projectSha: await projectSha(files),
          stage: r.stage,
          message: r.message?.slice(0, 500) ?? null,
          compiled: b.compiled,
          diagnostics: diags.slice(0, 20).map((d) => ({ severity: d.severity, path: d.path, line: d.line, message: d.message.slice(0, 300) })),
        },
        config: runConfig(cfg, b.request),
        files_sha256: await filesSha256([...b.request.files, ...(b.request.headers ?? [])]),
        ...(await gitP),
        design_revision: propsRef.current.getRevision(),
      },
      log,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFiles, applyMarks]);

  const simulate = useCallback(async (opts: { config?: ProjectConfig; note?: string } = {}) => {
    if (runningRef.current || !viewRef.current) return;
    const files = currentFiles();
    const gitP = gitRunInfo(files);
    const cfg = opts.config ?? configRef.current;
    const view: ProjectView = { files, config: cfg, rowTop: propsRef.current.rowTop, language: propsRef.current.language };
    const b = buildProjectRequest(view, "simulate");
    if (b.problem) {
      setLastStatus({ text: b.problem, tone: "warn" });
      setOutNotice(b.problem);
      setOutTab("simulation");
      return;
    }
    setLayout({ consoleOpen: true });
    const at = new Date();
    const runUuid = crypto.randomUUID();
    const tb = selectedTestbench(view) ?? null;
    const dTop = designTop(view) ?? null;
    const sources = [...b.request.files, ...(b.request.headers ?? [])];
    const issues = checkProject(sources.map((f) => ({ path: f.name, text: f.text })));
    const blocked = issues.filter((i) => i.level === "block");
    const warns = issues.filter((i) => i.level === "warn");
    // Assertion counters go only into the copy sent to the engine, and only for SystemVerilog (assert is an SV keyword).
    const ins = instrumentAssertions(b.request.files, { instrument: b.request.generation === "2012" && !blocked.length });
    const sha = await filesSha256(sources);
    const reportBase = { project: propsRef.current.projectName, designId, designTop: dTop, testbench: tb, testbenchTop: b.request.top ?? null, runId: runUuid, at, engine: PRODUCT.simulator, engineVersion: COMPILER_VERSION };
    const baseLog = (r: SimulationResult | null, cls: CompileClass | null) =>
      runLogText({ kind: "simulate", project: propsRef.current.projectName, when: at, engine: PRODUCT.simulator, engineVersion: COMPILER_VERSION, request: b.request, compile: r?.compile ?? null, compileClass: cls, sim: r, note: [tb ? `Testbench: ${tb}` : "", opts.note ?? ""].filter(Boolean).join("\n") || undefined }).trimEnd();
    if (blocked.length) {
      const assertions = assertionResults(ins.sites, "", { ranToEnd: false, refused: true, countsAvailable: false });
      const report = buildRunReport({ ...reportBase, compileStatus: null, result: null, refusedStatus: "unsupported", assertions, errors: blocked.map((x) => `${x.file}:${x.line} ${x.construct}: ${x.message}`), logPath: null });
      applyMarks([], issues);
      setProblems([]);
      setSupport(issues);
      setWave(null);
      setCoverage({ runId: runUuid, at, results: [], note: "This run was refused before it started (unsupported constructs), so nothing was measured." });
      setSimShown({ result: null, runId: 0, blocked, warnings: warns, compiled: b.compiled, top: b.request.top, at, assertions, report, testbench: tb });
      setLastStatus({ text: "Not run: unsupported constructs for the browser simulator", tone: "bad" });
      setOutTab("simulation");
      const log = [baseLog(null, null), "", "NOT RUN: the project uses constructs the browser simulator can't run correctly.", ...blocked.map((x) => `  ${x.file}:${x.line} ${x.construct}: ${x.message}`), "", assertionLog(assertions), ""].join("\n");
      await record(
        {
          kind: "simulate",
          engine: PRODUCT.simulator,
          engine_version: COMPILER_VERSION,
          status: "unsupported",
          verdict: null,
          top_module: b.request.top ?? null,
          exit_code: null,
          duration_ms: 0,
          errors: blocked.length,
          warnings: warns.length,
          summary: {
            projectSha: await projectSha(files),
            blocked: blocked.slice(0, 20).map((x) => ({ file: x.file, line: x.line, construct: x.construct })),
            compiled: b.compiled,
            report,
          },
          config: runConfig(cfg, b.request),
          files_sha256: sha,
          ...(await gitP),
        design_revision: propsRef.current.getRevision(),
          testbench: tb,
          assertions: assertions.slice(0, 500),
        },
        log,
        runUuid,
      );
      return;
    }
    runningRef.current = "simulate";
    setPhase(PHASE_TEXT.loading);
    setOutNotice(null);
    const svc = await getSimulator();
    const runWith = (sent: { name: string; text: string }[]) =>
      svc.run({ ...b.request, files: sent, waveToPage: false }, (ph) => setPhase(ph === "idle" ? null : (PHASE_TEXT[ph] ?? null)), { runTimeoutMs: cfg.runTimeoutSec * 1000 });
    let out = await runWith(ins.files);
    let sites = ins.sites;
    // A compile failure with counters added: run the learner's own code instead, so its messages are exactly theirs.
    if (out.result.outcome === "compile-failed" && sites.some((x) => x.instrumented)) {
      out = await runWith(b.request.files);
      sites = sites.map((x) => (x.instrumented ? { ...x, instrumented: false, reason: "Chip Lab couldn't add its counters to this code, so passes weren't counted." } : x));
    }
    const { runId } = out;
    const assertions = assertionResults(sites, out.result.stdout, { ranToEnd: out.result.outcome === "completed", refused: false, countsAvailable: !out.result.stdoutCut });
    const r = withAssertions(out.result, assertions);
    const diags = projectDiagnostics(r.compile, files);
    applyMarks(diags, warns);
    setProblems(diags);
    setSupport(warns);
    setWave(svc.wave);
    const cls = r.compile ? classifyCompile(r.compile) : null;
    const { errors, warnings } = countBySeverity(diags);
    const errorTexts = [
      ...diags.filter((d) => d.severity === "error" || d.severity === "sorry").map((d) => `${d.path ?? d.file ?? ""}${d.line ? `:${d.line}` : ""} ${d.message}`.trim()),
      ...r.notes.filter((n) => n.level === "error").map((n) => `${n.title}: ${n.text}`),
      ...(r.message && r.outcome !== "completed" ? [r.message] : []),
    ];
    const report = buildRunReport({ ...reportBase, compileStatus: cls, result: r, assertions, errors: errorTexts, logPath: null });
    // The waveform: fetched from the simulator and opened in the waveform worker, which also gzips it for storage and
    // measures toggle coverage. A run stopped by Stop or the real-time limit has no waveform (its worker was ended).
    let opened: OpenedWave | null = null;
    let waveError: string | null = null;
    const waveKey = `run:${runUuid}`;
    if (r.vcdBytes > 0) {
      setPhase("Reading the waveform…");
      const v = await svc.downloadVcd();
      if (v) {
        try {
          const endSeconds = r.simTime && r.precisionSeconds ? Number(r.simTime) * r.precisionSeconds : undefined;
          opened = await openWave(waveKey, "This run", v.bytes, { compress: true, coverage: true, cutShort: r.outcome !== "completed", endSeconds });
        } catch (e) {
          waveError = e instanceof Error ? e.message : String(e);
        }
      } else waveError = "The waveform couldn't be read from the simulator.";
    }
    runningRef.current = null;
    setPhase(null);
    showWave(opened?.source ?? null, opened ? waveKey : null, waveError);
    const coverageResults = [opened?.toggles ?? null, assertionCoverage(assertions)].filter((c): c is CoverageResult => !!c);
    setCoverage({
      runId: runUuid,
      at,
      results: coverageResults,
      note: r.outcome === "compile-failed" ? "The code didn't compile, so nothing was measured." : !opened && r.outcome !== "completed" && r.outcome !== "limit" ? "The run didn't finish, so there's no waveform to measure toggle coverage from." : null,
    });
    setSimShown({ result: r, runId, blocked: [], warnings: warns, compiled: b.compiled, top: b.request.top, at, assertions, report, testbench: tb });
    const ran = r.outcome === "completed" || r.outcome === "limit";
    setLastStatus({ text: simulationStatusText(r), tone: ran ? (r.verdict.verdict === "PASS" ? "ok" : r.verdict.verdict === "FAIL" ? "bad" : "warn") : r.outcome === "cancelled" ? "info" : "bad" });
    setOutTab(r.outcome === "compile-failed" ? "problems" : "simulation");
    propsRef.current.onSimulationResult?.(r, files);
    const log = [baseLog(r, cls), "", assertionLog(assertions), ""].join("\n");
    await record(
      {
        kind: "simulate",
        engine: PRODUCT.simulator,
        engine_version: COMPILER_VERSION,
        status: r.outcome,
        verdict: r.verdict.verdict,
        top_module: b.request.top ?? null,
        exit_code: r.exitCode,
        duration_ms: Math.round(r.durationMs),
        errors,
        warnings,
        summary: {
          projectSha: await projectSha(files),
          compileClass: cls,
          endReason: r.endReason,
          limit: r.limit,
          simTime: r.simTime,
          precisionSeconds: r.precisionSeconds,
          verdict: { verdict: r.verdict.verdict, reason: r.verdict.reason.slice(0, 300), passed: r.verdict.passed, failed: r.verdict.failed },
          message: r.message?.slice(0, 500) ?? null,
          compiled: b.compiled,
          report,
        },
        config: runConfig(cfg, b.request),
        files_sha256: sha,
        ...(await gitP),
        design_revision: propsRef.current.getRevision(),
        testbench: tb,
        assertions: assertions.slice(0, 500),
        coverage: coverageResults,
        wave_bytes: opened?.rawBytes ?? null,
      },
      log,
      runUuid,
      opened?.gz ?? null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFiles, applyMarks]);

  /** Runs again with the settings a past run used, on the code as it is now. */
  const rerun = (run: RunListRow) => {
    const c = (run.config ?? {}) as Record<string, unknown>;
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const map = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {});
    const secs = typeof c.maxSimSeconds === "number" ? c.maxSimSeconds : null;
    const cur = configRef.current;
    if (run.kind === "compile") return void compile();
    const tb = run.testbench ?? (typeof c.testbench === "string" ? c.testbench : "");
    if (tb && !(tb in textsRef.current)) {
      setOutNotice(`${tb} isn't in the project any more, so that run can't be repeated.`);
      return;
    }
    const cfg: ProjectConfig = {
      ...cur,
      testbench: tb || cur.testbench,
      testbenchTop: typeof c.testbenchTop === "string" ? c.testbenchTop : "",
      generation: c.generation === "2005" || c.generation === "2012" || c.generation === "auto" ? c.generation : cur.generation,
      includeDirs: strs(c.includeDirs),
      defines: map(c.defines),
      parameters: map(c.parameters),
      simParameters: map(c.simParameters),
      plusargs: strs(c.plusargs),
      simTimeLimit: secs ? { value: +(secs * 1e6).toPrecision(6), unit: "us" } : null,
      runTimeoutSec: typeof c.runTimeoutSec === "number" ? c.runTimeoutSec : cur.runTimeoutSec,
    };
    void simulate({ config: cfg, note: `Rerun of the run from ${new Date(run.created_at).toISOString()} with its settings.` });
  };

  /** Selects a testbench and runs it. */
  const runTestbench = (tb: string) => {
    const next = { ...configRef.current, testbench: tb, testbenchTop: configRef.current.testbench === tb ? configRef.current.testbenchTop : "" };
    if (next.testbench !== configRef.current.testbench) setConfig(next);
    configRef.current = next;
    void simulate({ config: next });
  };

  const stop = useCallback(() => {
    if (runningRef.current === "compile") void getCompiler().then((s) => s.cancel());
    if (runningRef.current === "simulate") void getSimulator().then((s) => s.cancel());
  }, []);

  const nextProblem = useCallback(
    (dir: 1 | -1) => {
      const list = [...support.map((s) => ({ path: s.file, line: s.line })), ...problems.filter((d) => d.path && d.line).map((d) => ({ path: d.path!, line: d.line! }))];
      if (!list.length) return;
      problemIdx.current = (problemIdx.current + dir + list.length) % list.length;
      const t = list[problemIdx.current];
      jump(t.path, t.line);
    },
    [problems, support, jump],
  );

  const format = useCallback(() => {
    const view = viewRef.current;
    const a = activeRef.current;
    if (!view || !a || !isHdl(a)) return;
    const plan = planFormat(view.state);
    if (plan === "tidy") setNotice({ variant: "success", text: "Already tidy: Format would change nothing." });
    else if (plan === "unsafe") setNotice({ variant: "warning", text: "Format was skipped because it would have changed more than spacing." });
    else setFormatPlan(plan);
  }, []);

  const applyFormat = () => {
    const view = viewRef.current;
    if (!view) return;
    const fresh = planFormat(view.state);
    setFormatPlan(null);
    if (typeof fresh === "object") view.dispatch({ changes: fresh.changes, userEvent: "input.format", scrollIntoView: true });
  };

  actionsRef.current = { save: () => void persist("manual"), compile: () => void compile(), simulate: () => void simulate(), next: nextProblem, format, follow };

  /** Search in all files, starting from the selected text if there is some. */
  const openSearch = () => {
    const view = viewRef.current;
    const sel = view && view.hasFocus ? view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) : "";
    if (sel && !sel.includes("\n") && sel.length < 200) setFindText(sel);
    setPlaces(null);
    showLeft("search");
    setSearchFocus((n) => n + 1);
  };

  /** F6: from panel to panel, in the order they are on the page. */
  const nextPane = (dir: 1 | -1) => {
    const panes = [...(rootRef.current?.querySelectorAll<HTMLElement>("[data-studio-pane]") ?? [])].filter((x) => x.offsetParent !== null);
    const at = panes.findIndex((x) => x.contains(document.activeElement));
    const pane = panes[(at + dir + panes.length) % panes.length];
    if (pane?.dataset.studioPane === "editor" && activeRef.current) viewRef.current?.focus();
    else pane?.querySelector<HTMLElement>("button:not(:disabled), input, select, textarea, [tabindex='0']")?.focus();
  };

  const insertSnippet = (sn: HdlSnippet) => {
    setDialog(null);
    const view = viewRef.current;
    if (!view || !activeRef.current) return;
    // After the dialog has closed and given the focus back.
    requestAnimationFrame(() => {
      const { from, to } = view.state.selection.main;
      snippet(snippetTemplate(sn.body))(view, null, from, to);
      view.focus();
    });
  };

  const addTemplateFiles = (add: Record<string, string>): string | null => {
    const now = Object.keys(textsRef.current);
    if (now.length + Object.keys(add).length > MAX_PROJECT_FILES) return `A project can have ${MAX_PROJECT_FILES} files at most.`;
    Object.assign(textsRef.current, add);
    setPaths(Object.keys(textsRef.current).sort());
    setDialog(null);
    for (const p of Object.keys(add).reverse()) openFile(p, false);
    afterEditRef.current();
    return null;
  };

  const onRootKey = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && !e.altKey && (k === "p" || (e.shiftKey && k === "f"))) {
      e.preventDefault();
      if (k === "p") setDialog({ kind: "quick-open" });
      else openSearch();
      return;
    }
    if (e.key === "F12") {
      e.preventDefault();
      if (e.shiftKey) findUses();
      else followCursor();
      return;
    }
    if (e.key === "F6") {
      e.preventDefault();
      nextPane(e.shiftKey ? -1 : 1);
      return;
    }
    const act = mod && k === "s" ? "save" : mod && k === "b" ? "compile" : mod && e.key === "Enter" ? "simulate" : e.key === "F8" ? (e.shiftKey ? "prev" : "next") : null;
    if (!act) return;
    e.preventDefault();
    if (act === "prev") nextProblem(-1);
    else if (act === "next") nextProblem(1);
    else actionsRef.current[act]();
  };

  const openRunLog = useCallback(
    async (run: RunListRow) => {
      setOutTab("history");
      setOpenRun({ run, text: "loading", assertions: null });
      const text = run.log_path ? await readRunLog(db, run.log_path) : null;
      const { data } = run.kind === "simulate" ? await listRunAssertions(db, run.id) : { data: [] };
      setOpenRun((cur) => (cur?.run.id === run.id ? { run, text, assertions: (data as AssertionResult[] | null) ?? [] } : cur));
      // Which runs used the code as it is now ("older code" in the list).
      setCurrentSha(await projectSha(currentFiles()));
    },
    [db, currentFiles],
  );

  // ------------------------------------------------------------------------------------------- file dialogs

  const [nameInput, setNameInput] = useState("");
  const [extInput, setExtInput] = useState("v");
  const [folderInput, setFolderInput] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);

  const openDialog = (d: FileDialog) => {
    setDialogError(null);
    tbTemplateRef.current = false;
    if (d?.kind === "new-file") {
      setNameInput("");
      setExtInput(projectTypeOf(configRef.current, Object.keys(textsRef.current), propsRef.current.language) === "verilog" ? "v" : "sv");
      setFolderInput(d.folder);
    } else if (d?.kind === "new-folder") {
      setNameInput("");
      setFolderInput(d.parent);
    } else if (d?.kind === "rename") setNameInput(d.path);
    else if (d?.kind === "move") setFolderInput(folderOf(d.path));
    setDialog(d);
  };

  const submitDialog = () => {
    if (!dialog) return;
    const files = currentFiles();
    const existing = Object.keys(files);
    if (dialog.kind === "new-file") {
      let name = nameInput.trim();
      if (name && !/\.[A-Za-z0-9]+$/.test(name)) name = `${name}.${extInput}`;
      const path = folderInput ? `${folderInput}/${name}` : name;
      if (existing.length >= MAX_PROJECT_FILES) return setDialogError(`A project can have ${MAX_PROJECT_FILES} files at most.`);
      const problem = pathProblem(path, existing, folders, "file");
      if (problem) return setDialogError(problem);
      if (tbTemplateRef.current && isHdl(path)) {
        const view: ProjectView = { files, config: configRef.current, rowTop: propsRef.current.rowTop, language: propsRef.current.language };
        const top = designTop(view);
        const topFile = allDeclarations(files).find((m) => m.name === top)?.file;
        const tbName = (path.split("/").pop() ?? "tb").replace(/\.[^.]*$/, "").replace(/[^A-Za-z0-9_]/g, "_");
        textsRef.current[path] = testbenchText(/^[A-Za-z_]/.test(tbName) ? tbName : `tb_${tbName}`, top, topFile ? files[topFile] : undefined, /\.svh?$/.test(path));
      } else textsRef.current[path] = newFileText(path);
      tbTemplateRef.current = false;
      setPaths(Object.keys(textsRef.current).sort());
      setDialog(null);
      openFile(path);
      afterEditRef.current();
    } else if (dialog.kind === "new-folder") {
      const path = folderInput ? `${folderInput}/${nameInput.trim()}` : nameInput.trim();
      const problem = pathProblem(path, existing, folders, "folder");
      if (problem) return setDialogError(problem);
      setConfig({ ...configRef.current, folders: [...configRef.current.folders, path] });
      setDialog(null);
    } else if (dialog.kind === "rename") {
      const problem = relocate(dialog.path, nameInput.trim(), dialog.type);
      if (problem) return setDialogError(problem);
      setDialog(null);
    } else if (dialog.kind === "move") {
      const problem = relocate(dialog.path, folderInput ? `${folderInput}/${baseName(dialog.path)}` : baseName(dialog.path), dialog.type);
      if (problem) return setDialogError(problem);
      setDialog(null);
    }
  };

  /** Folders that exist only through their files disappear with the last one; keep the one just emptied. */
  const keepFolder = (cfg: ProjectConfig, folder: string): ProjectConfig =>
    folder && !allFolders(Object.keys(textsRef.current), cfg.folders).includes(folder) ? { ...cfg, folders: [...cfg.folders, folder] } : cfg;

  /**
   * Renames or moves a file or folder. Open tabs, undo history, settings and `include lookups follow it. Returns why
   * it can't be done, or null.
   */
  const relocate = (from: string, to: string, type: "file" | "folder"): string | null => {
    if (from === to) return null;
    // Sync the active file's text before moving things around.
    if (activeRef.current && viewRef.current) textsRef.current[activeRef.current] = viewRef.current.state.doc.toString();
    const before = textsRef.current;
    const r = renamePath(before, configRef.current.folders, from, to, type);
    if (typeof r === "string") return r;
    const moved = (p: string) => (isUnder(p, from, type) ? `${to}${p.slice(from.length)}` : null);
    const states = new Map<string, EditorState>();
    for (const [p, st] of statesRef.current) {
      const np = moved(p);
      if (!np) states.set(p, st);
      else if (editorModeFor(np) === editorModeFor(p)) states.set(np, st);
      else states.set(np, makeState(np, st.doc.toString()));
    }
    statesRef.current = states;
    textsRef.current = r.files;
    const cfg = configRef.current;
    let nextCfg = keepFolder(movedConfig(cfg, from, to, type, r.folders), folderOf(from));
    const dirs = includeDirsAfterMove({ files: before, dirs: cfg.includeDirs }, { files: r.files, dirs: nextCfg.includeDirs });
    if (dirs.length) nextCfg = { ...nextCfg, includeDirs: [...nextCfg.includeDirs, ...dirs] };
    if (JSON.stringify(nextCfg) !== JSON.stringify(cfg)) {
      textsRef.current[PROJECT_FILE] = serializeConfig(nextCfg);
      setConfigState(nextCfg);
    }
    setTabsBoth(tabsRef.current.map((p) => moved(p) ?? p));
    const a = activeRef.current;
    const na = a ? (moved(a) ?? a) : null;
    activeRef.current = na;
    setActive(na);
    if (na && viewRef.current) viewRef.current.setState(statesRef.current.get(na) ?? makeState(na, textsRef.current[na]));
    setPaths(Object.keys(textsRef.current).sort());
    if (dirs.length) setNotice({ variant: "info", text: `${dirs.join(", ")} ${dirs.length === 1 ? "is" : "are"} now in the include folders, so files that use \`include still find what you moved.` });
    afterEditRef.current();
    return null;
  };

  const duplicateFile = (path: string) => {
    const files = currentFiles();
    if (Object.keys(files).length >= MAX_PROJECT_FILES) return setNotice({ variant: "warning", text: `A project can have ${MAX_PROJECT_FILES} files at most.` });
    const copy = freePath(path, [...Object.keys(files), ...folders]);
    textsRef.current[copy] = files[path];
    setPaths(Object.keys(textsRef.current).sort());
    openFile(copy);
    afterEditRef.current();
  };

  const download = (path: string, type: "file" | "folder") => {
    const files = currentFiles();
    if (type === "file") return saveToDevice(downloadName(path, "file.txt"), files[path] ?? "");
    const inside = Object.keys(files).filter((p) => isUnder(p, path, "folder"));
    if (!inside.length) return setNotice({ variant: "info", text: `${path} has no files to download.` });
    const cut = folderOf(path).length ? folderOf(path).length + 1 : 0;
    saveToDevice(`${zipBaseName(baseName(path))}.zip`, makeZip(inside.sort().map((p) => ({ name: p.slice(cut), text: files[p] }))), "application/zip");
  };

  /** Puts previewed uploads into the project, as unsaved changes. Replaced files keep their Undo history. */
  const importFiles = (result: AppliedImport): string | null => {
    const now = currentFiles();
    for (const p of [...result.added, ...result.replaced]) {
      const text = result.files[p];
      textsRef.current[p] = text;
      if (p === activeRef.current && viewRef.current) viewRef.current.dispatch({ changes: { from: 0, to: viewRef.current.state.doc.length, insert: text } });
      else {
        const st = statesRef.current.get(p);
        if (st) statesRef.current.set(p, st.update({ changes: { from: 0, to: st.doc.length, insert: text } }).state);
      }
    }
    setPaths(Object.keys(textsRef.current).sort());
    setDialog(null);
    const n = result.added.length;
    const m = result.replaced.length;
    setNotice({
      variant: "success",
      text: `${[n ? `Added ${n} file${n === 1 ? "" : "s"}` : "", m ? `${n ? "replaced" : "Replaced"} ${m} (Undo in each brings the old text back)` : ""].filter(Boolean).join(" and ")}.`,
    });
    if (!Object.keys(now).some((p) => p !== PROJECT_FILE) || !activeRef.current) openFile([...result.added, ...result.replaced].find(isHdl) ?? result.added[0] ?? result.replaced[0], false);
    afterEditRef.current();
    return null;
  };

  const refresh = async () => {
    const r = await props.onRefresh();
    if (r === "conflict") {
      autosaverRef.current?.cancel();
      setStatus({ kind: "conflict" });
    }
    if (r === "same") setNotice({ variant: "info", text: dirtyAllRef.current ? "Your account has no newer copy. Your latest changes here aren't saved yet." : "This is the latest copy in your account." });
    else if (r === "error") setNotice({ variant: "warning", text: "Couldn't reach your account to check for a newer copy. Check your connection and try again." });
  };

  /** "+ Testbench": the new-file dialog with a testbench for the design top filled in. */
  const newTestbench = () => {
    const files = currentFiles();
    const view: ProjectView = { files, config: configRef.current, rowTop: propsRef.current.rowTop, language: propsRef.current.language };
    const top = designTop(view);
    const sv = Object.keys(files).some((p) => /\.svh?$/.test(p));
    const folder = folders.includes("tb") ? "tb" : "";
    let name = `${top ?? "design"}_tb.${sv ? "sv" : "v"}`;
    for (let i = 2; (folder ? `${folder}/${name}` : name) in files; i++) name = `${top ?? "design"}_${i}_tb.${sv ? "sv" : "v"}`;
    openDialog({ kind: "new-file", folder });
    setNameInput(name);
    tbTemplateRef.current = true;
  };
  const confirmDelete = async () => {
    if (dialog?.kind !== "delete") return;
    const { path, type } = dialog;
    const gone = (p: string) => (type === "file" ? p === path : p.startsWith(`${path}/`));
    if (activeRef.current && gone(activeRef.current)) {
      const next = tabsRef.current.filter((p) => !gone(p));
      setTabsBoth(next);
      switchTo(next[0] ?? null);
    } else setTabsBoth(tabsRef.current.filter((p) => !gone(p)));
    for (const p of Object.keys(textsRef.current)) if (gone(p)) delete textsRef.current[p];
    for (const p of [...statesRef.current.keys()]) if (gone(p)) statesRef.current.delete(p);
    const cfg = configRef.current;
    const nextCfg = keepFolder(configAfterDelete(cfg, path, type), folderOf(path));
    if (JSON.stringify(nextCfg) !== JSON.stringify(cfg)) setConfig(nextCfg);
    setPaths(Object.keys(textsRef.current).sort());
    setDialog(null);
    afterEditRef.current();
  };

  // ------------------------------------------------------------------------------------------- render

  const live = (name: string) => (v: number) => frameRef.current?.style.setProperty(name, `${v}px`);
  const leftOpen = wide ? layout.leftOpen : panel === "files";
  const rightOpen = wide ? layout.rightOpen : panel === "settings";
  const toggleLeft = () => (wide ? setLayout({ leftOpen: !layout.leftOpen }) : setPanel(panel === "files" ? null : "files"));
  const toggleRight = (tab: RightTab) => {
    const close = rightOpen && (rightTab === tab || (tab === "project" && rightTab === "outline"));
    setRightTab(tab);
    if (wide) setLayout({ rightOpen: !close });
    else setPanel(close ? null : "settings");
  };
  const topState = !resolved.top ? "none" : !modules.some((m) => m.kind === "module" && m.name === resolved.top) ? "missing" : elaborated?.top === resolved.top ? (sameFileMap(elaborated.files, snapshot) ? "compiled" : "stale") : "found";
  // The waveform and coverage views need more height than messages do.
  const tall = outTab === "waveform" || outTab === "coverage";
  const activeText = active ? (snapshot[active] ?? "") : "";

  const running = phase !== null;
  const activeMode = active ? editorModeFor(active) : null;
  const dirtyAny = dirtySet.size > 0 || dirtyAllRef.current || !!props.externalDirty;
  const deleteCount = dialog?.kind === "delete" && dialog.type === "folder" ? paths.filter((p) => p.startsWith(`${dialog.path}/`)).length : 0;
  const visiblePaths = paths.filter((p) => p !== PROJECT_FILE);
  const warnings = dialog?.kind === "delete" ? deleteWarnings(pv, dialog.path, dialog.type) : [];
  const failed = saveFailed && (status.kind === "unsaved" || status.kind === "draft");
  /** The files a learner sees (without the settings file), for search and Go to. */
  const snapshotShown = useMemo(() => Object.fromEntries(Object.entries(snapshot).filter(([p]) => p !== PROJECT_FILE)), [snapshot]);
  const totalChars = Object.values(snapshot).reduce((n, t) => n + t.length, 0);

  return (
    <div
      ref={rootRef}
      className={cn("chip-lab flex flex-col gap-3 text-foreground", prefs.theme !== "system" && `studio-${prefs.theme}`, full && "fixed inset-0 z-[60] gap-0 overflow-auto bg-background")}
      onKeyDown={onRootKey}
      data-testid="hdl-workspace"
      data-ready={status.kind !== "loading" ? "true" : "false"}
      data-full={full}
    >
      {full && status.kind === "conflict" && (
        <Alert variant="warning" data-testid="studio-conflict">
          This project was changed on another device or tab, so your changes aren&apos;t saved yet.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              setFull(false);
              requestAnimationFrame(() => document.querySelector("[data-testid=design-conflict]")?.scrollIntoView({ block: "center" }));
            }}
          >
            Choose what to keep
          </button>
        </Alert>
      )}
      {notice && (
        <Alert variant={notice.variant} data-testid="ws-notice">
          <span>{notice.text}</span>
          {notice.discard && (
            <button
              type="button"
              className="ml-2 underline"
              onClick={() => {
                replaceAll(savedRef.current, true);
                void deleteWorkspaceDraft(storageKey).catch(() => {});
                setStatus({ kind: "saved" });
                setNotice(null);
              }}
              data-testid="ws-discard-draft"
            >
              Discard draft
            </button>
          )}
          <button type="button" className="ml-2 underline" onClick={() => setNotice(null)} data-testid="ws-notice-close">
            Dismiss
          </button>
        </Alert>
      )}

      {CHIP_LAB_GIT_ENABLED && gitOpen && status.kind !== "loading" && (
        <section className="rounded-xl border border-border bg-card p-3 shadow-card" aria-label="Source control" data-testid="ws-git">
          <GitPanel
            db={db}
            designId={designId}
            getFiles={currentFiles}
            dirty={dirtyAny}
            save={() => persistRef.current("manual")}
            loadFiles={(files, message) => {
              replaceAll(files, false);
              setNotice({ variant: "info", text: message });
            }}
            onLink={setGitLink}
            changeTick={snapshot}
          />
        </section>
      )}

      <div
        ref={frameRef}
        className={cn("flex min-w-0 flex-col overflow-hidden border border-border bg-card", full ? "min-h-[32rem] flex-1" : "h-[calc(100dvh-5rem)] min-h-[44rem] rounded-xl shadow-card lg:min-h-[40rem]")}
        style={{ ["--studio-left" as string]: `${layout.left}px`, ["--studio-right" as string]: `${layout.right}px`, ["--studio-console" as string]: `${layout.console}px`, ["--chip-editor-font" as string]: `${coarse ? Math.max(16, prefs.fontSize) : prefs.fontSize}px` }}
        data-testid="studio-frame"
      >
        <StudioToolbar
          projectName={props.projectName}
          saveLabel={failed ? `Couldn't save to your account · draft kept in this browser${autosave ? " · trying again" : ", press Save to try again"}` : statusText(status, props.savedText)}
          saveTone={status.kind === "conflict" || status.kind === "error" || failed ? "bad" : status.kind === "saved" ? "ok" : "warn"}
          saveKind={status.kind}
          saveFailed={failed}
          canSave={status.kind !== "saving" && (dirtyAny || status.kind !== "saved")}
          onSave={() => void persist("manual")}
          active={active}
          modeLabel={activeMode ? MODE_LABEL[activeMode] : null}
          top={{ name: resolved.top, auto: !config.top, state: topState }}
          onTop={() => {
            setRightTab("outline");
            if (wide) setLayout({ rightOpen: true });
            else setPanel("settings");
          }}
          running={running}
          onCompile={() => void compile()}
          onSimulate={() => void simulate()}
          onStop={stop}
          git={
            CHIP_LAB_GIT_ENABLED && (
              <Button size="sm" variant={gitOpen ? "secondary" : "outline"} onClick={() => setGitOpen((o) => !o)} aria-expanded={gitOpen} data-testid="ws-git-toggle" title="Source control (GitHub)">
                Source control
                {gitLink && (
                  <span className={cn("font-mono text-[11px]", gitLink.status === "active" ? "text-muted-foreground" : "text-danger")} data-testid="ws-git-branch">
                    {gitLink.status === "active" ? gitLink.branch : "access withdrawn"}
                  </span>
                )}
              </Button>
            )
          }
          filesOpen={leftOpen}
          onFiles={toggleLeft}
          consoleOpen={layout.consoleOpen}
          onConsole={() => setLayout({ consoleOpen: !layout.consoleOpen })}
          settingsOpen={rightOpen && rightTab !== "preferences"}
          onSettings={() => toggleRight("project")}
          prefsOpen={rightOpen && rightTab === "preferences"}
          onPrefs={() => toggleRight("preferences")}
          full={full}
          onFull={() => setFull((f) => !f)}
          onQuickOpen={() => setDialog({ kind: "quick-open" })}
          mod={MOD}
        />
        <div className="relative flex min-h-0 flex-1">
        <aside
          className={cn("flex min-h-0 w-[min(20rem,88%)] shrink-0 flex-col bg-card max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:z-20 max-lg:border-r max-lg:border-border max-lg:shadow-xl lg:w-[var(--studio-left)]", !leftOpen && "hidden")}
          aria-label="Project explorer"
          data-studio-pane="files"
        >
          <PanelTabs
            label="Left panel"
            tabs={[
              ["files", "Files"],
              ["search", "Search"],
            ]}
            value={leftTab}
            onChange={setLeftTab}
            onClose={toggleLeft}
          />
          <div className={cn("min-h-0 flex-1 overflow-auto p-3", leftTab !== "files" && "hidden")}>
          <ProjectExplorer
            projectName={props.projectName}
            onUpload={(folder) => openDialog({ kind: "upload", folder, files: currentFiles() })}
            onAddTemplate={(folder) => openDialog({ kind: "template", folder })}
            onMove={(path, type) => openDialog({ kind: "move", path, type })}
            onDuplicate={duplicateFile}
            onDownload={download}
            onRefresh={() => void refresh()}
            excluded={config.exclude}
            onToggleExcluded={(p) => setConfig({ ...configRef.current, exclude: configRef.current.exclude.includes(p) ? configRef.current.exclude.filter((x) => x !== p) : [...configRef.current.exclude, p] })}
            paths={visiblePaths}
            folders={folders}
            active={active}
            dirty={dirtySet}
            problems={problemFiles}
            runs={runs}
            onOpen={(p) => openFile(p)}
            onNewFile={(folder) => openDialog({ kind: "new-file", folder })}
            onNewFolder={(parent) => openDialog({ kind: "new-folder", parent })}
            onRename={(path, type) => openDialog({ kind: "rename", path, type })}
            onDelete={(path, type) => openDialog({ kind: "delete", path, type })}
            onOpenRun={(r) => void openRunLog(r)}
            testbenches={tbs}
            selectedTestbench={resolvedTb}
            running={running}
            onSelectTestbench={(p) => setConfig({ ...configRef.current, testbench: p, testbenchTop: "" })}
            onRunTestbench={runTestbench}
            onNewTestbench={newTestbench}
            onTestbenchHistory={(p) => {
              setHistoryFilter(p);
              setOutTab("history");
              setLayout({ consoleOpen: true });
            }}
          />
          </div>
          {leftTab === "search" && (
            <div className="min-h-0 flex-1 p-3">
              <SearchPanel
                files={leftOpen ? snapshotShown : NO_FILES}
                query={findText}
                onQuery={setFindText}
                options={searchOptions}
                onOptions={setSearchOptions}
                places={places}
                onClearPlaces={() => setPlaces(null)}
                onJump={(h) => goTo(h.path, h.at, h.end)}
                focusTick={searchFocus}
              />
            </div>
          )}
        </aside>
        {wide && leftOpen && <Splitter axis="x" value={layout.left} range={LIMITS.left} label="Width of the files panel" onLive={live("--studio-left")} onCommit={(left) => setLayout({ left })} testId="studio-split-left" />}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-[11rem] flex-1 flex-col overflow-hidden" data-studio-pane="editor">
            <div className="flex shrink-0 items-stretch border-b border-border">
              {/* A group of buttons, not a tablist: each open file also has its own close button, which a tablist can't hold. */}
              <div ref={tabStripRef} className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:thin]" role="group" aria-label="Open files">
                {tabs.map((p) => {
                  const b = fileBadge(p);
                  const isA = p === active;
                  return (
                    <div
                      key={p}
                      data-active-tab={isA}
                      onAuxClick={(e) => {
                        if (e.button !== 1) return;
                        e.preventDefault();
                        void requestClose(p);
                      }}
                      className={cn("group flex shrink-0 items-center border-r border-border", isA ? "bg-background" : "bg-muted/30")}>
                      <button
                        type="button"
                        aria-current={isA ? "true" : undefined}
                        className={cn("flex items-center gap-1.5 py-2 pl-3 pr-1 text-xs", isA ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground")}
                        onClick={() => openFile(p)}
                        title={p}
                        data-testid="ws-tab"
                        data-path={p}
                      >
                        <span className={cn("rounded px-1 font-mono text-[10px] font-semibold", b.cls)}>{b.text}</span>
                        {p.split("/").pop()}
                        {dirtySet.has(p) && (
                          <span className="text-brand" aria-label="unsaved" data-testid="ws-tab-dirty">
                            ●
                          </span>
                        )}
                      </button>
                      <button type="button" className="mr-1 rounded px-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Close ${p}`} onClick={() => void requestClose(p)} data-testid="ws-tab-close" data-path={p}>
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center gap-0.5 px-1.5">
                <button type="button" className="hidden rounded px-2 py-1 text-xs hover:bg-muted disabled:opacity-40 sm:block" disabled={!active || !isHdl(active)} onClick={() => setDialog({ kind: "snippets" })} data-testid="studio-snippets-open" title="Insert a ready-made piece of code">
                  Snippets
                </button>
                <button type="button" className="hidden rounded px-2 py-1 text-xs hover:bg-muted disabled:opacity-40 xl:block" disabled={!active || !isHdl(active)} onClick={followCursor} data-testid="studio-declaration" title="Go to where the name at the cursor is declared (F12)">
                  Declaration
                </button>
                <button type="button" className="hidden rounded px-2 py-1 text-xs hover:bg-muted disabled:opacity-40 xl:block" disabled={!active || !isHdl(active)} onClick={findUses} data-testid="studio-uses" title="Find every use of the name at the cursor (Shift+F12)">
                  Uses
                </button>
                <button type="button" className="rounded px-2 py-1 text-xs hover:bg-muted disabled:opacity-40" disabled={!active} onClick={() => viewRef.current && openSearchPanel(viewRef.current)} data-testid="ws-find" title="Find and replace (Ctrl+F)">
                  Find
                </button>
                <button type="button" className="rounded px-2 py-1 text-xs hover:bg-muted disabled:opacity-40" disabled={!active || !isHdl(active)} onClick={format} data-testid="ws-format" title="Re-indent this file (Shift+Alt+F)">
                  Format
                </button>
                <button type="button" className="rounded px-2 py-1 text-xs hover:bg-muted disabled:opacity-40" disabled={!problems.length && !support.length} onClick={() => nextProblem(1)} data-testid="ws-next-problem" title="Go to the next problem (F8)">
                  Next problem
                </button>
              </div>
            </div>
            {formatPlan && (
              <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/30 px-3 py-2 text-xs" data-testid="ws-format-plan">
                <span>
                  Format will re-indent {formatPlan.reindented} line{formatPlan.reindented === 1 ? "" : "s"}
                  {formatPlan.trimmed ? ` and remove trailing spaces on ${formatPlan.trimmed} line${formatPlan.trimmed === 1 ? "" : "s"}` : ""}. Only spacing changes; Undo takes it back.
                </span>
                <Button size="sm" onClick={applyFormat} data-testid="ws-format-apply">
                  Format
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setFormatPlan(null)}>
                  Cancel
                </Button>
              </div>
            )}
            <div className="relative min-h-0 flex-1">
              <div ref={hostRef} className="absolute inset-0 overflow-hidden text-sm [&_.cm-editor]:h-full" data-testid="ws-editor" data-path={active ?? ""} data-mode={activeMode ?? ""} />
              {!active && status.kind !== "loading" && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-card p-4 text-center text-sm text-muted-foreground" data-testid="ws-no-file">
                  <p>{visiblePaths.length ? "No file is open. Pick one from the project files." : "This project has no files yet."}</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {visiblePaths.length > 0 && (
                      <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "quick-open" })}>
                        Go to a file
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => openDialog({ kind: "new-file", folder: folders.includes("rtl") ? "rtl" : "" })} data-testid="studio-empty-new">
                      New file
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => openDialog({ kind: "template", folder: folders.includes("rtl") ? "rtl" : "" })}>
                      Start from a template
                    </Button>
                  </div>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-border px-3 py-1 text-[11px] text-muted-foreground" data-testid="ws-statusbar">
              <span className="truncate font-mono">{active ?? "No file open"}</span>
              {activeMode && (
                <span data-testid="ws-mode" className="font-medium text-foreground">
                  {MODE_LABEL[activeMode]}
                </span>
              )}
              {active && <CursorText store={cursorStore} />}
              {active && <span data-testid="studio-indent">{indentText(prefs)}</span>}
              {navNote && (
                <span className="text-warning" role="status" data-testid="studio-nav-note">
                  {navNote}
                </span>
              )}
              <span className="ml-auto">{running ? phase : `Standard: ${resolved.generation === "2012" ? "SystemVerilog-2012" : "Verilog-2005"}`}</span>
            </div>
          </div>

          {layout.consoleOpen && (
            <Splitter axis="y" invert value={layout.console} range={LIMITS.console} label="Height of the console" onLive={live("--studio-console")} onCommit={(c) => setLayout({ console: c })} testId="studio-split-console" />
          )}
          <div className="shrink-0 overflow-hidden border-t border-border" style={layout.consoleOpen ? { height: tall ? "max(var(--studio-console), 62%)" : "var(--studio-console)", maxHeight: "calc(100% - 11.5rem)" } : undefined}>
          <WorkspaceOutput
            open={layout.consoleOpen}
            onToggle={() => setLayout({ consoleOpen: !layout.consoleOpen })}
            tab={outTab}
            onTab={(t) => {
              setOutTab(t);
              setLayout({ consoleOpen: true });
            }}
            phaseText={phase}
            lastStatus={lastStatus}
            problems={problems}
            support={support}
            files={filesNow}
            compile={compileShown}
            sim={simShown}
            waveSrc={waveSrc}
            waveState={waveState}
            onOpenWave={(r) => void openRunWave(r)}
            coverage={coverage}
            covHistory={covHistory}
            loadRunCoverage={loadRunCoverage}
            onJump={jump}
            runs={runs}
            openRun={openRun}
            onOpenRun={(r) => void openRunLog(r)}
            onDeleteRun={async (r) => {
              await deleteRun(db, r);
              setOpenRun(null);
              await Promise.all([refreshRuns(), refreshCoverage()]);
            }}
            notice={outNotice}
            onRerun={(r) => rerun(r)}
            currentSha={currentSha}
            testbenches={tbs}
            historyFilter={historyFilter}
            onHistoryFilter={setHistoryFilter}
          />
          </div>
        </div>

        {wide && rightOpen && <Splitter axis="x" invert value={layout.right} range={LIMITS.right} label="Width of the details panel" onLive={live("--studio-right")} onCommit={(right) => setLayout({ right })} testId="studio-split-right" />}
        <aside
          className={cn("flex min-h-0 w-[min(22rem,92%)] shrink-0 flex-col bg-card max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-20 max-lg:border-l max-lg:border-border max-lg:shadow-xl lg:w-[var(--studio-right)]", !rightOpen && "hidden")}
          aria-label="Project settings"
          data-studio-pane="details"
        >
          <PanelTabs
            label="Right panel"
            tabs={[
              ["project", "Project"],
              ["outline", "Outline"],
              ["preferences", "Preferences"],
            ]}
            value={rightTab}
            onChange={setRightTab}
            onClose={() => (wide ? setLayout({ rightOpen: false }) : setPanel(null))}
          />
          <div className="min-h-0 flex-1 overflow-auto p-3">
          {rightTab === "outline" && rightOpen && <OutlinePanel files={snapshot} active={active} top={resolved.top} onJump={goTo} />}
          {rightTab === "preferences" && <PreferencesPanel prefs={prefs} onChange={changePrefs} autosave={autosave} />}
          <div className={cn(rightTab !== "project" && "hidden")}>
          <WorkspaceInspector
            projectName={props.projectName}
            description={props.description}
            versionNumber={props.versionNumber}
            fileCount={visiblePaths.length}
            sourceCount={sourceFiles(pv).length}
            projectType={projectTypeOf(config, paths, props.language)}
            language={props.language === "systemverilog" ? "SystemVerilog" : props.language === "vhdl" ? "VHDL" : "Verilog"}
            createdAt={props.createdAt}
            modifiedAt={savedAt}
            owner={props.owner}
            checks={checks}
            elaborated={elaborated ? { top: elaborated.top, at: elaborated.at, stale: !sameFileMap(elaborated.files, snapshot) } : null}
            totalChars={totalChars}
            active={active ? { path: active, lines: activeText.split("\n").length, chars: activeText.length, dirty: dirtySet.has(active) } : null}
            config={config}
            onConfig={setConfig}
            modules={modules}
            testbenches={tbs}
            resolved={resolved}
          />
          </div>
          </div>
        </aside>
        </div>
      </div>

      {/* Compile / Run are also reachable on small screens without opening the settings panel. */}
      <div className="flex gap-2 md:hidden">
        <Button size="sm" className="flex-1" disabled={running} onClick={() => void compile()} data-testid="ws-compile-mobile">
          Compile
        </Button>
        <Button size="sm" variant="outline" className="flex-1" disabled={running} onClick={() => void simulate()} data-testid="ws-simulate-mobile">
          Run testbench
        </Button>
        {running && (
          <Button size="sm" variant="danger" onClick={stop}>
            Stop
          </Button>
        )}
      </div>

      <Dialog open={dialog?.kind === "new-file" || dialog?.kind === "new-folder" || dialog?.kind === "rename" || dialog?.kind === "move"} onClose={() => setDialog(null)} title={dialog?.kind === "new-file" ? "New file" : dialog?.kind === "new-folder" ? "New folder" : dialog?.kind === "move" ? `Move ${baseName(dialog.path)}` : "Rename"} testId="ws-file-dialog">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submitDialog();
          }}
        >
          {(dialog?.kind === "new-file" || dialog?.kind === "new-folder" || dialog?.kind === "move") && (
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">{dialog.kind === "move" ? "To folder" : "In folder"}</span>
              <select className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm" value={folderInput} onChange={(e) => setFolderInput(e.target.value)} data-testid="ws-dialog-folder">
                <option value="">(project root)</option>
                {folders
                  .filter((f) => !(dialog.kind === "move" && dialog.type === "folder" && isUnder(f, dialog.path, "folder")))
                  .map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {dialog?.kind !== "move" && <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-muted-foreground">{dialog?.kind === "rename" ? "New path" : "Name"}</span>
            <input autoFocus className="w-full rounded-md border border-border bg-background px-2 py-1.5 font-mono text-sm" value={nameInput} onChange={(e) => setNameInput(e.target.value)} spellCheck={false} data-testid="ws-dialog-name" />
          </label>}
          {dialog?.kind === "new-file" && (
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Type (used when the name has no extension)</span>
              <select className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm" value={extInput} onChange={(e) => setExtInput(e.target.value)} data-testid="ws-dialog-type">
                {NEW_FILE_TYPES.map((t) => (
                  <option key={t.ext} value={t.ext}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {dialog?.kind === "new-file" && <p className="text-xs text-muted-foreground">Testbenches are recognised by name: end it in _tb (counter_tb.sv) or start it with tb_.</p>}
          {dialogError && (
            <p className="text-sm text-danger" role="alert" data-testid="ws-dialog-error">
              {dialogError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setDialog(null)}>
              Cancel
            </Button>
            <Button type="submit" data-testid="ws-dialog-ok">
              {dialog?.kind === "rename" ? "Rename" : dialog?.kind === "move" ? "Move" : "Create"}
            </Button>
          </div>
        </form>
      </Dialog>
      <ConfirmDialog
        open={dialog?.kind === "delete"}
        title={dialog?.kind === "delete" && dialog.type === "folder" ? "Delete this folder?" : "Delete this file?"}
        body={
          dialog?.kind === "delete" ? (
            <>
              <span className="font-mono">{dialog.path}</span>
              {dialog.type === "folder" ? ` and the ${deleteCount} file${deleteCount === 1 ? "" : "s"} in it` : ""} will be removed from the project. Nothing changes in your account until you save, and earlier versions stay in the history.
              {warnings.length > 0 && (
                <Alert variant="warning" className="mt-3" data-testid="ws-delete-warnings">
                  <p className="font-medium">Other parts of the project depend on {dialog.type === "folder" ? "it" : "this file"}:</p>
                  <ul className="mt-1 list-disc pl-4">
                    {warnings.slice(0, 6).map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                    {warnings.length > 6 && <li>and {warnings.length - 6} more.</li>}
                  </ul>
                  <p className="mt-1">Nothing else is deleted.</p>
                </Alert>
              )}
            </>
          ) : null
        }
        confirmLabel="Delete"
        danger
        testId="ws-delete-dialog"
        onClose={() => setDialog(null)}
        onConfirm={confirmDelete}
      />
      <ImportDialog
        open={dialog?.kind === "upload"}
        onClose={() => setDialog(null)}
        mode="into"
        existing={dialog?.kind === "upload" ? dialog.files : NO_FILES}
        folders={folders}
        folder={dialog?.kind === "upload" ? dialog.folder : ""}
        onImport={importFiles}
      />
      <QuickOpen
        open={dialog?.kind === "quick-open"}
        onClose={() => setDialog(null)}
        files={snapshotShown}
        onGo={(path, at, end) => {
          setDialog(null);
          // After the dialog has closed and given the focus back.
          requestAnimationFrame(() => (at === null ? openFile(path) : goTo(path, at, end)));
        }}
      />
      <SnippetDialog open={dialog?.kind === "snippets"} onClose={() => setDialog(null)} lang={activeMode === "systemverilog" ? "systemverilog" : "verilog"} onInsert={insertSnippet} />
      <TemplateFilesDialog open={dialog?.kind === "template"} onClose={() => setDialog(null)} paths={paths} folders={folders} folder={dialog?.kind === "template" ? dialog.folder : ""} onAdd={addTemplateFiles} />
      <Dialog open={dialog?.kind === "close-tab"} onClose={() => setDialog(null)} title="Close with unsaved changes?" testId="studio-close-dialog">
        {dialog?.kind === "close-tab" && (
          <>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono text-foreground">{dialog.path}</span> has changes that aren&apos;t saved to your account.
              {savedRef.current[dialog.path] === undefined && " It has never been saved."}
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setDialog(null)} data-testid="studio-close-cancel">
                Cancel
              </Button>
              {savedRef.current[dialog.path] !== undefined && (
                <Button
                  variant="outline"
                  className="text-danger"
                  onClick={() => {
                    revertFile(dialog.path);
                    closeTab(dialog.path);
                    setDialog(null);
                  }}
                  data-testid="studio-close-discard"
                >
                  Discard changes
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  closeTab(dialog.path);
                  setDialog(null);
                }}
                title="The file closes; its changes stay in the project, unsaved"
                data-testid="studio-close-keep"
              >
                Close, keep the changes
              </Button>
              <Button
                onClick={() => {
                  const { path } = dialog;
                  setDialog(null);
                  void persist("manual").then((o) => o === "saved" && closeTab(path));
                }}
                data-testid="studio-close-save"
              >
                Save and close
              </Button>
            </div>
          </>
        )}
      </Dialog>
      <Dialog open={dialog?.kind === "leave"} onClose={() => setDialog(null)} title="Leave with unsaved changes?" testId="ws-leave-dialog">
        <p className="text-sm text-muted-foreground">
          {autosave ? "Your latest changes couldn't be saved to your account." : "Your latest changes aren't saved to your account (autosave is off)."} They are kept as a draft in this browser and come back when you open the project here again, but not on
          other devices.
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              if (dialog?.kind !== "leave") return;
              const { link } = dialog;
              setDialog(null);
              leavingRef.current = true;
              void (saverRef.current?.flush() ?? Promise.resolve()).then(() => link.click());
            }}
            data-testid="ws-leave-anyway"
          >
            Leave, keep the draft
          </Button>
          <Button variant="outline" onClick={() => setDialog(null)} data-testid="ws-leave-stay">
            Stay
          </Button>
          <Button
            onClick={() => {
              if (dialog?.kind !== "leave") return;
              const { link } = dialog;
              setDialog(null);
              void persist("manual").then((o) => o === "saved" && link.click());
            }}
            data-testid="ws-leave-save"
          >
            Save and leave
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function PanelTabs<T extends string>({ label, tabs, value, onChange, onClose }: { label: string; tabs: [T, string][]; value: T; onChange: (t: T) => void; onClose: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-0.5 border-b border-border px-2 pt-1">
      <div className="flex min-w-0 gap-0.5" role="group" aria-label={label}>
        {tabs.map(([id, text]) => (
          <button key={id} type="button" aria-pressed={value === id} className={cn("rounded-t-md px-2 py-1.5 text-xs font-medium", value === id ? "border-b-2 border-brand text-foreground" : "text-muted-foreground hover:text-foreground")} onClick={() => onChange(id)} data-testid={`studio-panel-${id}`}>
            {text}
          </button>
        ))}
      </div>
      <button type="button" className="ml-auto rounded px-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" onClick={onClose} aria-label="Close this panel" title="Close this panel">
        ×
      </button>
    </div>
  );
}
