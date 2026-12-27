"use client";

/**
 * The Chip Lab HDL workspace: a desktop-style, four-panel environment for multi-file Verilog and SystemVerilog
 * projects (Phase 1 of the design and verification environment).
 *
 *   top     RTL Studio's toolbar: project, save state, file, language mode, top module, Compile / Run testbench / Stop
 *   left    project explorer (files and folders by role, generated results), or search in all files
 *   centre  tabbed editor (one CodeMirror state per file: text, cursor, undo history and error marks are kept
 *           per file; .v/.vh use a Verilog-2005 mode, .sv/.svh a SystemVerilog mode)
 *   bottom  problems, compile output, simulation output, waveform, run history
 *   right   project and file details with compile and simulation settings, the outline, or editor preferences
 *
 * The side panels and the bottom panel can be resized and closed (studio-preferences.ts). Suggestions, snippets and
 * navigation come from studio-editor.ts and hdl-index.ts.
 *
 * Compiling and simulating run in Web Workers (WebAssembly), never on a server and never through a shell, so the
 * page stays responsive and a run can be stopped at any point (the worker is terminated). Each run is recorded in
 * the account (chip_lab_runs, with its full log in private Storage), owned by the signed-in user through RLS.
 *
 * Load it through WorkspaceLoader (next/dynamic) so CodeMirror and this code download only on a design page.
 */
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from "@codemirror/language";
import { gotoLine, highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { EditorState, Prec, type Extension, type StateEffect } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, type ViewUpdate } from "@codemirror/view";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/context";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { chipLabEditorTheme } from "@/components/chip-lab/editor/editor-theme";
import type { EditorSaveOutcome, SaveStatus } from "@/components/chip-lab/editor/editor-types";
import { planFormat, type FormatPlan } from "@/components/chip-lab/editor/format";
import { chipLabLanguage, type ChipLabEditorMode } from "@/components/chip-lab/editor/verilog-language";
import { onBeforeClose, onListFiles, onSaveNow, onShow, onWorkspaceCommand, type Shown, type WorkspaceCommand } from "@/features/chip-lab/platform/device";
import { keys, place } from "@/features/chip-lab/platform/words";
import { Dialog } from "../projects/Dialog";
import { ConfirmDialog } from "../projects/DesignDialogs";
import { createAutosaver, downloadName, saveToDevice, zipBaseName, type Autosaver, type SaveOutcome } from "../projects/DesignStorage";
import { makeZip } from "../projects/zip";
import type { CompilerService } from "../compiler/compiler-service";
import { countBySeverity } from "../compiler/diagnostic-parser";
import { compilerDiagnostics, revealLine, setLineMarks, type LineMark } from "../compiler/editor-diagnostics";
import type { SimulationService } from "../simulation/simulation-service";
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
  MAX_PROJECT_SIZE,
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
  COMPILE_CLASS_TEXT,
  deleteWarnings,
  designTop,
  filesSha256,
  generationFor,
  hdlFiles,
  includeDirsAfterMove,
  isDeclaredModule,
  projectChecks,
  runLogText,
  selectedTestbench,
  simulationStatusText,
  sourceFiles,
  testbenchFiles,
  testbenchTop,
  type ProjectDiagnostic,
  type ProjectView,
} from "./project-build";
import type { SupportIssue } from "./sv-support";
import type { AssertionResult } from "./assertions";
import { testbenchText } from "./testbench-template";
import { MAX_WAVE_GZ_BYTES, type NewRun, type RunCoverageRow, type RunFiles, type RunListRow } from "./run-history";
import { assertionCoverage, coverageFromRows, type CoverageResult } from "./coverage";
import { openWave, type OpenedWave, type WaveSource } from "./wave-client";
import { draftBaseFields, isStaleDraft, staleDraftText } from "@/components/chip-lab/editor/draft-base";
import { createWorkspaceDraftSaver, deleteWorkspaceDraft, loadWorkspaceDraft, sameFileMap, writeWorkspaceDraft, type WorkspaceDraft } from "./workspace-storage";
import { ImportDialog } from "./ImportDialog";
import { readFiles, type AppliedImport } from "./project-import";
import type { HdlWorkspaceProps, WorkspaceController } from "./workspace-types";
import { fileBadge, ProjectExplorer } from "./ProjectExplorer";
import { CHIP_LAB_GIT_ENABLED } from "@/lib/features";
import { GitPanel } from "../git/GitPanel";
import { readLink, type GitLink } from "../git/git-client";
import { localChanges } from "../git/git-state";
import { TEMPLATES, templateFiles } from "../templates/template-registry";
import { findDeclaration, findReferences, indexProject, placesAsHits, type ProjectIndex } from "./hdl-index";
import type { HdlSnippet } from "./hdl-snippets";
import { createCursorStore } from "./studio-cursor";
import { describe, insertSnippet, preferenceEffects, studioExtensions, type NavigationActions } from "./studio-editor";
import { CursorText, Divider, FileSize, OutlinePanel, PanelTabs, PreferencesPanel, SearchPanel, SnippetList, type FoundPlaces } from "./StudioPanels";
import { StudioToolbar, type TopState } from "./StudioToolbar";
import { fontFamily, indentsWithTabs, DEFAULT_PREFERENCES, loadOpenTabs, loadPreferences, PANEL_LIMITS, saveOpenTabs, savePreferences, type LeftView, type RightView, type StudioPreferences } from "./studio-preferences";
import { WorkspaceInspector } from "./WorkspaceInspector";
import { browserCompiler } from "../engine/browser-compiler";
import { compileProject, sameJob } from "../engine/compile-project";
import { compareRequests } from "../results/freshness";
import { LatestResults } from "../results/LatestResults";
import { useFreshness } from "../results/useFreshness";
import { PHASE_LABEL, STAGE_LABEL } from "../engine/engine-types";
import { compileSettings, compileSummary } from "../engine/run-record";
import { browserSimulator } from "../sim-studio/browser-simulator";
import { buildSimulation } from "../sim-studio/build-simulation";
import { liveOutput } from "../sim-studio/live-output";
import { runSimulation } from "../sim-studio/run-simulation";
import { activeSimulation, DEFAULT_SIMULATION_ID, defaultSimulation, withSimulation, type SimConfig } from "../sim-studio/sim-config";
import { columnsForRow, configForRow, fitRow, readSimulation, recordForRow } from "../sim-studio/sim-record";
import { SIM_PHASE_LABEL, type SimPhase } from "../sim-studio/sim-types";
import { SimulationStudio, type FinishedSimulation, type LiveSimulation } from "../sim-studio/SimulationStudio";
import { brandEngineIds } from "../branding";
import type { RunFileKind } from "../sim-studio/SimulationHistory";
import { testbenchUpload } from "../sim-studio/testbench-files";
import { packSnapshot, snapshotOf, snapshotView, unpackSnapshot, type SimulationSnapshot } from "../sim-studio/snapshot";
import { useAnalysis } from "../engine/useAnalysis";
import { WorkspaceOutput, type CompileShown, type OutputTab, type SimShown } from "./WorkspaceOutput";

/** SHA-256 of every Verilog/SystemVerilog file in the project (to tell which runs used the code as it is now). */
const projectSha = (files: Record<string, string>) => filesSha256(hdlFiles(files).map((p) => ({ name: p, text: files[p] })));

// ---------------------------------------------------------------------------------------------- engines

let compilerP: Promise<CompilerService> | null = null;
let simulatorP: Promise<SimulationService> | null = null;
/** A download that failed is tried again the next time. */
const getCompiler = () =>
  (compilerP ??= import("../compiler/compiler-service").then(
    (m) => new m.CompilerService(),
    (e) => {
      compilerP = null;
      throw e;
    },
  ));
const compilerAdapter = browserCompiler(getCompiler);
const getSimulator = () =>
  (simulatorP ??= import("../simulation/simulation-service").then(
    (m) => new m.SimulationService(),
    (e) => {
      simulatorP = null;
      throw e;
    },
  ));
const simulatorAdapter = browserSimulator(getSimulator);
const MODULE_NAME = /^[A-Za-z_][A-Za-z0-9_$]{0,127}$/;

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
      return savedText ?? (s.auto ? `Autosaved to ${place.home}` : `Saved to ${place.home}`);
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

const NO_FILES: Record<string, string> = {};
const LEFT_VIEWS: { id: LeftView; label: string }[] = [
  { id: "files", label: "Files" },
  { id: "search", label: "Search" },
];
const RIGHT_VIEWS: { id: RightView; label: string }[] = [
  { id: "project", label: "Project" },
  { id: "outline", label: "Outline" },
  { id: "editor", label: "Editor" },
];

/** After typing stops, how long until the outline, search and suggestions read the new text. */
const READ_DELAY_MS = 300;
/** Above this many characters, suggestions use the last reading of the file instead of a fresh one for every key. */
const FRESH_READ_CHARS = 60_000;
/** The account is checked for a newer copy when the window is looked at again, at most this often. */
const ELSEWHERE_CHECK_MS = 30_000;
/** And this often while the page stays in view, so work on another device shows up without touching this one. */
const ELSEWHERE_EVERY_MS = 60_000;
/** The waveform viewer and coverage tables need more room than text output. */
const TALL_CONSOLE_PX = 420;

type Notice = { variant: "info" | "success" | "warning" | "danger"; text: string; discard?: boolean } | null;
type FileDialog =
  | { kind: "move"; path: string; type: "file" | "folder" }
  | { kind: "upload"; folder: string; files: Record<string, string> }
  /** A link was followed with changes that couldn't be saved first. */
  | { kind: "leave"; link: HTMLAnchorElement }
  /** A tab with unsaved changes is being closed. */
  | { kind: "close-tab"; path: string }
  | { kind: "snippets" }
  | { kind: "new-file"; folder: string } | { kind: "new-folder"; parent: string } | { kind: "rename"; path: string; type: "file" | "folder" } | { kind: "delete"; path: string; type: "file" | "folder" } | null;

export default function HdlWorkspace(props: HdlWorkspaceProps) {
  /** Only the Git panel talks to the account directly; it is off where there is no account. */
  const { db } = useAuth();
  const { store, userId, designId, storageKey, saved, savedAt, autosave, controllerRef } = props;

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
  const [notice, setNotice] = useState<Notice>(null);
  const [cursor] = useState(createCursorStore);
  // RTL Studio: panels, preferences, search and navigation.
  const [prefs, setPrefsState] = useState<StudioPreferences>(loadPreferences);
  const prefsRef = useRef(prefs);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [leftView, setLeftView] = useState<LeftView>("files");
  const [rightView, setRightView] = useState<RightView>("project");
  const [full, setFull] = useState(false);
  const [touch] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<FoundPlaces | null>(null);
  const [navNote, setNavNote] = useState<{ text: string; back?: { file: string; at: number } } | null>(null);
  /** Goes up a moment after typing stops, for what is read from the text (outline, search, module list). */
  const [readTick, setReadTick] = useState(0);
  const readTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const indexRef = useRef<ProjectIndex | null>(null);
  const scrollRef = useRef(new Map<string, StateEffect<unknown>>());
  const setPrefsRef = useRef<(p: Partial<StudioPreferences>) => void>(() => {});
  const navRef = useRef<NavigationActions>({ definition: () => {}, references: () => {}, definitionAt: () => {} });
  const [formatPlan, setFormatPlan] = useState<FormatPlan | null>(null);
  const [dialog, setDialog] = useState<FileDialog>(null);
  const [panel, setPanel] = useState<null | "files" | "settings">(null);

  const [phase, setPhase] = useState<string | null>(null);
  const runningRef = useRef<null | "compile" | "simulate">(null);
  const [compileShown, setCompileShown] = useState<CompileShown | null>(null);
  const analysis = useAnalysis();
  const [simShown, setSimShown] = useState<SimShown | null>(null);
  // Phase 4: which studio is open, the simulation running now, and the last one that finished on this page.
  const [studio, setStudioState] = useState<"rtl" | "sim">(() => (new URLSearchParams(window.location.search).get("studio") === "sim" ? "sim" : "rtl"));
  const studioRef = useRef(studio);
  studioRef.current = studio;
  const [simLive, setSimLive] = useState<LiveSimulation | null>(null);
  const [simRun, setSimRun] = useState<FinishedSimulation | null>(null);
  // Phase 3: the waveform open in the Waveforms tab (kept in the waveform worker) and the coverage shown.
  const [waveSrc, setWaveSrc] = useState<WaveSource | null>(null);
  const [waveState, setWaveState] = useState<{ key: string | null; busy: boolean; error: string | null }>({ key: null, busy: false, error: null });
  const [coverage, setCoverage] = useState<{ runId: string; at: Date; results: CoverageResult[]; note: string | null } | null>(null);
  const [covHistory, setCovHistory] = useState<RunCoverageRow[] | null>(null);
  const [problems, setProblems] = useState<ProjectDiagnostic[]>([]);
  const [support, setSupport] = useState<SupportIssue[]>([]);
  const [outTab, setOutTab] = useState<OutputTab>("problems");
  /** Shows one of the console's views, opening the console if it is closed. */
  const showOutput = useCallback((t: OutputTab) => {
    setOutTab(t);
    if (!prefsRef.current.consoleOpen) setPrefsRef.current({ consoleOpen: true });
  }, []);
  const [lastStatus, setLastStatus] = useState<{ text: string; tone: "ok" | "bad" | "warn" | "info"; compile?: true } | null>(null);
  const [runs, setRuns] = useState<RunListRow[] | null>(null);
  const [openRun, setOpenRun] = useState<{ run: RunListRow; text: string | null | "loading"; assertions: AssertionResult[] | null } | null>(null);
  const [historyFilter, setHistoryFilter] = useState("");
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
  const actionsRef = useRef({ save: () => {}, compile: () => {}, simulate: () => {}, next: (() => {}) as (d: 1 | -1) => void, format: () => {} });

  // ------------------------------------------------------------------------------------------- files

  /** Every file as it is now. */
  const currentFiles = useCallback((): Record<string, string> => {
    const out = { ...textsRef.current };
    const a = activeRef.current;
    if (a && viewRef.current && a in out) out[a] = viewRef.current.state.doc.toString();
    return out;
  }, []);

  /** The project's declarations. Fresh, except while typing in a very large file. */
  const readIndex = useCallback((): ProjectIndex => {
    const typing = viewRef.current && activeRef.current ? viewRef.current.state.doc.length : 0;
    if (typing > FRESH_READ_CHARS && indexRef.current) return indexRef.current;
    return (indexRef.current = indexProject(currentFiles(), configRef.current.includeDirs));
  }, [currentFiles]);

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
        EditorView.contentAttributes.of({ autocapitalize: "off", autocorrect: "off", spellcheck: "false" }),
        extraRef.current,
        studioExtensions(path, prefsRef.current, readIndex, { definition: () => navRef.current.definition(), references: () => navRef.current.references(), definitionAt: (at) => navRef.current.definitionAt(at) }, doc),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap]),
      ],
    });
    const marks = marksRef.current[path];
    if (marks?.length) st = st.update({ effects: setLineMarks.of(marks) }).state;
    return st;
  }, [readIndex]);

  /** Recomputes which files differ from the saved copy, schedules the browser draft and autosave. */
  const afterEdit = useCallback(() => {
    const files = currentFiles();
    const base = savedRef.current;
    const d = new Set<string>();
    for (const p of Object.keys(files)) if (base[p] !== files[p]) d.add(p);
    const removed = Object.keys(base).some((p) => !(p in files));
    setDirtySet((prev) => (prev.size === d.size && [...d].every((p) => prev.has(p)) ? prev : d));
    const dirty = d.size > 0 || removed;
    dirtyAllRef.current = dirty;
    clearTimeout(readTimer.current);
    readTimer.current = setTimeout(() => {
      indexRef.current = null;
      setReadTick((n) => n + 1);
    }, READ_DELAY_MS);
    const saver = saverRef.current;
    if (!saver) return;
    if (!dirty) {
      saver.cancel();
      autosaverRef.current?.cancel();
      void deleteWorkspaceDraft(storageKey).catch(() => {});
      setStatus((s) => (s.kind === "saving" || s.kind === "saved" ? s : { kind: "saved", auto: false }));
      return;
    }
    // The same object while nothing changes, so typing doesn't draw the whole workspace again.
    setStatus((s) => (s.kind === "saving" || s.kind === "conflict" || s.kind === "draft" || s.kind === "unsaved" ? s : { kind: "unsaved" }));
    saver.schedule({ version: 1, key: storageKey, files, open: tabsRef.current, active: activeRef.current, updatedAt: Date.now(), ...draftBaseFields(propsRef.current.getBase()) });
    if (autosaveOnRef.current && statusRef.current.kind !== "conflict") autosaverRef.current?.touch();
  }, [currentFiles, storageKey]);
  const afterEditRef = useRef(afterEdit);
  afterEditRef.current = afterEdit;
  // The saved copy moved on under unsaved edits (a rename here): the stored draft follows.
  useEffect(() => {
    if (dirtyAllRef.current) afterEditRef.current();
  }, [savedAt]);

  const refreshCursor = useCallback((st: EditorState) => {
    const head = st.selection.main.head;
    const line = st.doc.lineAt(head);
    cursor.set({ line: line.number, col: head - line.from + 1, lines: st.doc.lines, chars: st.doc.length, selected: st.selection.main.to - st.selection.main.from, cursors: st.selection.ranges.length });
  }, [cursor]);

  /** Shows a file in the editor (the previous file's state is kept). */
  const switchTo = useCallback(
    (path: string | null) => {
      const view = viewRef.current;
      if (!view) return;
      const prev = activeRef.current;
      if (prev && prev in textsRef.current) {
        textsRef.current[prev] = view.state.doc.toString();
        statesRef.current.set(prev, view.state);
        scrollRef.current.set(prev, view.scrollSnapshot());
      }
      activeRef.current = path;
      setActive(path);
      setFormatPlan(null);
      setNavNote(null);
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
      const scroll = scrollRef.current.get(path);
      if (scroll) view.dispatch({ effects: scroll });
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

  /** Closes a tab; one with unsaved changes asks first. */
  const closeTab = (path: string, asked = false) => {
    const i = tabsRef.current.indexOf(path);
    if (i < 0) return;
    if (!asked && dirtySet.has(path)) return setDialog({ kind: "close-tab", path });
    const next = tabsRef.current.filter((p) => p !== path);
    setTabsBoth(next);
    if (activeRef.current === path) switchTo(next[Math.min(i, next.length - 1)] ?? null);
  };

  /** Puts a file's last saved text back and closes its tab. */
  const discardAndClose = (path: string) => {
    setDialog(null);
    const text = savedRef.current[path];
    if (text === undefined) return;
    textsRef.current[path] = text;
    const back = (st: EditorState) => st.update({ changes: { from: 0, to: st.doc.length, insert: text } });
    if (activeRef.current === path) viewRef.current?.dispatch(back(viewRef.current.state));
    else {
      const st = statesRef.current.get(path);
      if (st) statesRef.current.set(path, back(st).state);
    }
    scrollRef.current.delete(path);
    closeTab(path, true);
    afterEditRef.current();
  };

  // Which files are open is remembered in this browser, so a reload comes back to them.
  useEffect(() => {
    if (status.kind !== "loading") saveOpenTabs({ id: designId, open: tabs, active });
  }, [tabs, active, designId, status.kind]);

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
      scrollRef.current.clear();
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
      onError: () => setStatus({ kind: "error", message: `${place.draftStore} refused the draft.` }),
    });
    saverRef.current = saver;
    const autosaver = createAutosaver({ run: () => persistRef.current("auto"), delay: () => prefsRef.current.autosaveDelay * 1000 });
    autosaverRef.current = autosaver;

    extraRef.current = [
      EditorView.updateListener.of((u: ViewUpdate) => {
        if (u.docChanged) afterEditRef.current();
        if (u.docChanged || u.selectionSet) refreshCursor(u.state);
      }),
      Prec.highest(
        keymap.of([
          { key: "Mod-s", preventDefault: true, run: () => (actionsRef.current.save(), true) },
          { key: "Mod-b", preventDefault: true, run: () => (actionsRef.current.compile(), true) },
          { key: "Mod-Enter", preventDefault: true, run: () => (actionsRef.current.simulate(), true) },
          { key: "F8", preventDefault: true, run: () => (actionsRef.current.next(1), true) },
          { key: "Shift-F8", preventDefault: true, run: () => (actionsRef.current.next(-1), true) },
          { key: "Shift-Alt-f", preventDefault: true, run: () => (actionsRef.current.format(), true) },
        ]),
      ),
    ];
    emptyStateRef.current = EditorState.create({ doc: "", extensions: [chipLabEditorTheme, EditorState.readOnly.of(true), EditorView.editable.of(false)] });

    void (async () => {
      let draft: WorkspaceDraft | null = null;
      try {
        draft = await loadWorkspaceDraft(storageKey);
      } catch {
        if (!cancelled) setNotice({ variant: "warning", text: `${place.host} won't keep drafts (private browsing or storage turned off). Save to ${place.home} to keep your work.` });
      }
      if (cancelled || !hostRef.current) return;
      viewRef.current = new EditorView({ state: emptyStateRef.current!, parent: hostRef.current });
      const useDraft = !!draft && !sameFileMap(draft.files, savedRef.current);
      if (useDraft && draft) {
        const stale = isStaleDraft(draft, propsRef.current.getBase());
        // Before anything is written: the draft must keep its own base, not take the newer copy's.
        if (stale) propsRef.current.onStaleDraft(draft);
        replaceAll(draft.files, false, draft.open, draft.active);
        if (stale) {
          setStatus({ kind: "conflict" });
          setNotice({ variant: "warning", text: staleDraftText(timeText(draft.updatedAt)) });
        } else {
          setStatus({ kind: "draft", at: draft.updatedAt });
          setNotice({ variant: "info", text: `Restored your unsaved draft from ${timeText(draft.updatedAt)}.`, discard: true });
        }
      } else {
        if (draft) void deleteWorkspaceDraft(storageKey).catch(() => {});
        const last = loadOpenTabs(designId);
        replaceAll(savedRef.current, true, last?.open, last?.active);
        setStatus({ kind: "saved" });
      }
    })();

    const flush = () => void saver.flush();
    const onHide = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      clearTimeout(readTimer.current);
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      void saver.flush();
      autosaver.dispose();
      viewRef.current?.destroy();
      viewRef.current = null;
      void getCompiler().then((s) => s.cancel());
      void getSimulator().then((s) => s.cancel());
    };
    // Created once per design; later prop changes are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  useEffect(() => {
    if (!autosave) autosaverRef.current?.cancel();
    else if (statusRef.current.kind === "unsaved" || statusRef.current.kind === "draft") autosaverRef.current?.touch();
  }, [autosave]);

  useEffect(() => {
    if (!CHIP_LAB_GIT_ENABLED || !db) return;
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
    const { data, error } = await store.listRuns(designId);
    setRuns(error ? [] : ((data as RunListRow[] | null) ?? []));
  }, [store, designId]);
  useEffect(() => void refreshRuns(), [refreshRuns]);
  /** Reads the history again if another tab or device has added a run. */
  const newestRunRef = useRef<string | undefined>(undefined);
  newestRunRef.current = runs?.[0]?.id;
  const refreshNewRuns = useCallback(async () => {
    const { data, error } = await store.latestRunId(designId);
    if (!error && (data ?? undefined) !== newestRunRef.current) await refreshRuns();
  }, [store, designId, refreshRuns]);
  const refreshCoverage = useCallback(async () => {
    const { data, error } = await store.listDesignCoverage(designId);
    setCovHistory(error ? [] : ((data as RunCoverageRow[] | null) ?? []));
  }, [store, designId]);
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
      showOutput("waveform");
      const key = `run:${run.id}`;
      if (waveSrc?.key === key) return;
      if (!run.wave_path) {
        setWaveState({ key, busy: false, error: "This run's waveform wasn't stored." });
        return;
      }
      setWaveState({ key, busy: true, error: null });
      const gz = await store.readRunWave(run.wave_path);
      if (!gz) {
        setWaveState({ key, busy: false, error: `The stored waveform couldn't be read. ${place.check}` });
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
    [store, waveSrc, showWave, showOutput],
  );
  /** A VCD file that isn't a run's, such as one another simulator wrote into the project's folder. */
  const openWaveFile = async (name: string, bytes: Uint8Array) => {
    showOutput("waveform");
    const key = `file:${name}`;
    setWaveState({ key, busy: true, error: null });
    try {
      showWave((await openWave(key, name, bytes, { cutShort: false })).source, key);
      requestAnimationFrame(() => document.querySelector('[data-testid="workspace-output"]')?.scrollIntoView({ block: "nearest" }));
    } catch (e) {
      setWaveState({ key, busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  };
  const showRef = useRef<(what: Shown) => void>(() => {});
  showRef.current = (what) => {
    if ("wave" in what) return void openWaveFile(what.wave, what.bytes);
    if ("run" in what) return void store.getRun(designId, what.run).then(({ data }) => data && void openRunWave(data));
    setStudio("rtl");
    // After the RTL Studio is shown, if the other one was.
    requestAnimationFrame(() => (what.line ? (jumpRef.current(what.file, what.line), viewRef.current?.focus()) : openFile(what.file)));
  };
  const jumpRef = useRef<(path: string, line: number) => void>(() => {});
  useEffect(() => onShow((what) => showRef.current(what)), []);
  useEffect(() => onListFiles(() => Object.keys(textsRef.current).filter((p) => p !== PROJECT_FILE).sort()), []);
  // Opened from the project workspace's Results ("Open waveform"): ?run=<id> shows that run's stored waveform.
  const openedFromUrl = useRef(false);
  useEffect(() => {
    if (openedFromUrl.current) return;
    openedFromUrl.current = true;
    const rid = new URLSearchParams(window.location.search).get("run");
    if (!rid || !/^[0-9a-f-]{36}$/.test(rid)) return;
    void store.getRun(designId, rid).then(({ data }) => {
      if (data) void openRunWave(data);
      else showOutput("history");
    });
  }, [store, designId, openRunWave, showOutput]);
  // Links from the Chip Lab home page: ?show=files, compile or history opens that part.
  useEffect(() => {
    const show = new URLSearchParams(window.location.search).get("show");
    if (show === "compile" || (show === "history" && studioRef.current === "rtl")) showOutput(show);
    else if (show === "files") {
      setLeftView("files");
      setPanel("files");
      if (!prefsRef.current.leftOpen) setPrefsRef.current({ leftOpen: true });
    }
  }, [showOutput]);
  const loadRunCoverage = useCallback(
    async (runId: string): Promise<CoverageResult[]> => {
      if (coverage?.runId === runId) return coverage.results;
      const { data } = await store.listRunCoverage(runId);
      return coverageFromRows((data as RunCoverageRow[] | null)?.map((r) => ({ ...r, items: r.items ?? [] })) ?? []);
    },
    [store, coverage],
  );

  // ------------------------------------------------------------------------------------------- save

  const persistRef = useRef<(mode: "manual" | "auto") => Promise<SaveOutcome | "skipped">>(async () => "skipped");
  const persist = useCallback(
    async (mode: "manual" | "auto"): Promise<SaveOutcome | "skipped"> => {
      if (!viewRef.current) return "skipped";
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
                ? `The project is too large to save: its files hold ${total.toLocaleString()} bytes of text, and a project can hold ${MAX_PROJECT_BYTES.toLocaleString()} (about ${MAX_PROJECT_SIZE}). Move large files, such as generated output, out of the project.`
                : `A project can have ${MAX_PROJECT_FILES} files at most.`,
          });
        return "error";
      }
      savingRef.current = true;
      await saverRef.current?.flush();
      setStatus({ kind: "saving", auto: mode === "auto" });
      const res = await onSaveRef.current(files, mode).catch((): EditorSaveOutcome => "error");
      savingRef.current = false;
      if (res === "rebased") {
        const again = await persistRef.current(mode);
        // The account had all of it already.
        if (again === "skipped" && !dirtyAllRef.current) setStatus({ kind: "saved", auto: mode === "auto" });
        return again;
      }
      const outcome: SaveOutcome = res === true ? "saved" : res === false ? "error" : res;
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
        saverRef.current?.schedule({ version: 1, key: storageKey, files: currentFiles(), open: tabsRef.current, active: activeRef.current, updatedAt: Date.now(), ...draftBaseFields(propsRef.current.getBase()) });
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
      rebase: (files, saved, moved, message) => {
        const settings = textsRef.current[PROJECT_FILE];
        if (activeRef.current && viewRef.current) statesRef.current.set(activeRef.current, viewRef.current.state);
        const before = new Map(statesRef.current);
        for (const [from, to] of Object.entries(moved)) {
          const st = before.get(from);
          if (st && editorModeFor(to) === editorModeFor(from)) statesRef.current.set(to, st);
          else statesRef.current.delete(to);
        }
        savedRef.current = { ...saved };
        textsRef.current = { ...files };
        const at = activeRef.current;
        const active = at && (at in files && !moved[at] ? at : moved[at] && moved[at] in files ? moved[at] : null);
        // Only what differs is replaced, so the cursor stays where it was unless the text around it changed.
        const put = (st: EditorState, text: string) => {
          const old = st.doc.toString();
          let from = 0;
          while (from < old.length && old[from] === text[from]) from++;
          let end = 0;
          while (end < Math.min(old.length, text.length) - from && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
          return st.update({ changes: { from, to: old.length - end, insert: text.slice(from, text.length - end) } });
        };
        for (const [p, st] of [...statesRef.current]) {
          if (!(p in files)) {
            statesRef.current.delete(p);
            scrollRef.current.delete(p);
          } else if (st.doc.toString() !== files[p]) statesRef.current.set(p, put(st, files[p]).state);
        }
        if (at && active === at && viewRef.current && viewRef.current.state.doc.toString() !== files[at]) viewRef.current.dispatch(put(viewRef.current.state, files[at]));
        if (files[PROJECT_FILE] !== settings) setConfigState(parseConfig(files[PROJECT_FILE]));
        setPaths(Object.keys(files).sort());
        const open = [...new Set(tabsRef.current.map((p) => moved[p] ?? p))].filter((p) => p in files);
        setTabsBoth(open);
        if (active !== at) {
          // The text of the file that was shown is in its state or in `files` already.
          activeRef.current = null;
          switchTo(active ?? open[0] ?? null);
        }
        setStatus({ kind: "unsaved" });
        afterEditRef.current();
        if (!dirtyAllRef.current) setStatus({ kind: "saved" });
        if (message) setNotice({ variant: "info", text: message });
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
      get saving() {
        return savingRef.current;
      },
    };
    controllerRef.current = ctl;
    return () => {
      if (controllerRef.current === ctl) controllerRef.current = null;
    };
  }, [controllerRef, currentFiles, replaceAll, switchTo, storageKey]);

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
      if (!a || a.target === "_blank" || a.hasAttribute("download") || !/^(https?|tauri):$/.test(a.protocol)) return;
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

  // The Mac app closes a window only after its work is kept, and its menu commands work wherever the focus is.
  useEffect(
    () =>
      onBeforeClose(async () => {
        if (!dirtyAllRef.current) return;
        await saverRef.current?.flush();
        if (autosaveOnRef.current && statusRef.current.kind !== "conflict") await saveBeforeLeaving();
      }),
    [saveBeforeLeaving],
  );
  useEffect(() => onSaveNow(saveBeforeLeaving), [saveBeforeLeaving]);
  const commandRef = useRef<(c: WorkspaceCommand) => boolean>(() => false);
  useEffect(() => onWorkspaceCommand((c) => commandRef.current(c)), []);

  // Back at this window after a while: another tab or device may have saved a newer copy. It is loaded if nothing here
  // is unsaved; otherwise the page says so, and saving still refuses to replace it.
  useEffect(() => {
    let last = Date.now();
    const check = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < ELSEWHERE_CHECK_MS || (!place.offline && !navigator.onLine)) return;
      if (savingRef.current || runningRef.current || statusRef.current.kind === "loading" || statusRef.current.kind === "conflict") return;
      last = Date.now();
      void propsRef.current.onRefresh();
      void refreshNewRuns();
    };
    const every = setInterval(check, ELSEWHERE_EVERY_MS);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(every);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [refreshNewRuns]);

  // ------------------------------------------------------------------------------------------- project view

  const filesNow = useCallback(() => currentFiles(), [currentFiles]);
  // Derived for the inspector; recomputed when the structure or settings change (and on each render after edits).
  const snapshot = useMemo(() => {
    void dirtySet;
    return currentFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paths, config, dirtySet, status.kind, active, readTick]);
  const index = useMemo(() => indexProject(snapshot, config.includeDirs), [snapshot, config.includeDirs]);
  const pv: ProjectView = { files: snapshot, config, rowTop: props.rowTop, language: props.language };
  const modules = useMemo(() => allDeclarations(snapshot), [snapshot]);
  const tbs = useMemo(() => testbenchFiles(snapshot), [snapshot]);
  const resolvedTb = selectedTestbench(pv);
  const built = useMemo(() => buildProjectRequest(pv, "compile"), [snapshot, config]); // eslint-disable-line react-hooks/exhaustive-deps
  const resolved = { top: designTop(pv), testbench: resolvedTb, testbenchTop: testbenchTop(pv), generation: generationFor(pv, built.compiled) };
  const folders = useMemo(() => allFolders(paths, config.folders), [paths, config.folders]);
  const freshness = useFreshness(runs, pv, props.getRevision(), simulatorAdapter);
  const compileStale = useMemo(() => !!compileShown && !sameJob(compileShown.request, built.request), [compileShown, built]);
  const allSources = useMemo(() => sourceFiles({ files: snapshot, config: { ...config, exclude: [] } }), [snapshot, config]);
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

  /** Scrolls to the cursor and focuses the editor once it is drawn. The cursor itself is moved at once by the callers:
   *  moved a frame late, it would undo what was typed or clicked in between. */
  const showCursorSoon = useCallback((path: string) => {
    requestAnimationFrame(() => {
      const view = viewRef.current;
      if (!view || activeRef.current !== path) return;
      view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.from, { y: "center" }) });
      view.focus();
    });
  }, []);

  const jump = useCallback(
    (path: string, line: number) => {
      if (!(path in textsRef.current)) return;
      openFile(path, false);
      const view = viewRef.current;
      if (!view) return;
      revealLine(view, line, false);
      showCursorSoon(path);
    },
    [openFile, showCursorSoon],
  );

  jumpRef.current = jump;

  // ------------------------------------------------------------------------------------------- RTL Studio

  const setPrefs = useCallback(
    (patch: Partial<StudioPreferences>) => {
      const next = { ...prefsRef.current, ...patch };
      prefsRef.current = next;
      setPrefsState(next);
      savePreferences(next);
      if (!("tabSize" in patch || "indent" in patch || "wordWrap" in patch || "suggestions" in patch)) return;
      for (const [p, st] of statesRef.current) if (p !== activeRef.current) statesRef.current.set(p, st.update({ effects: preferenceEffects(p, next, readIndex, st.doc.sliceString(0, 40_000)) }).state);
      if (activeRef.current) viewRef.current?.dispatch({ effects: preferenceEffects(activeRef.current, next, readIndex, viewRef.current.state.sliceDoc(0, 40_000)) });
    },
    [readIndex],
  );
  setPrefsRef.current = setPrefs;
  const showRight = (v: RightView) => {
    // The button of the view already showing closes the panel.
    if (prefs.rightOpen && rightView === v) return setPrefs({ rightOpen: false });
    setRightView(v);
    setPrefs({ rightOpen: true });
  };
  const openSearch = (places?: FoundPlaces) => {
    const view = viewRef.current;
    const sel = view?.state.selection.main;
    const text = view && sel && !sel.empty && sel.to - sel.from < 200 ? view.state.sliceDoc(sel.from, sel.to) : "";
    setFound(places ?? null);
    if (!places && text && !text.includes("\n")) setQuery(text);
    setLeftView("search");
    setPrefs({ leftOpen: true });
    setPanel("files");
    if (!places) requestAnimationFrame(() => searchInputRef.current?.select());
  };

  /** Opens a file with `name` selected at `at` (or, if the text has changed since, at the line). */
  const goTo = useCallback(
    (to: { file: string; at: number; length: number }) => {
      if (!(to.file in textsRef.current)) return;
      openFile(to.file, false);
      const view = viewRef.current;
      if (!view || activeRef.current !== to.file) return;
      const from = Math.min(to.at, view.state.doc.length);
      view.dispatch({ selection: { anchor: from, head: Math.min(from + to.length, view.state.doc.length) } });
      showCursorSoon(to.file);
    },
    [openFile, showCursorSoon],
  );

  const freshIndex = () => (indexRef.current = indexProject(currentFiles(), configRef.current.includeDirs));
  const goToDeclaration = (at: number) => {
    const file = activeRef.current;
    if (!file || !viewRef.current) return;
    const ix = freshIndex();
    const d = findDeclaration(ix, file, at);
    if (d.found === "none") return setNavNote({ text: d.why });
    if (d.found === "file") {
      openFile(d.file);
      return setNavNote({ text: `Opened ${d.file}.`, back: { file, at } });
    }
    if (d.symbols.length > 1) return openSearch({ title: `${d.name} is declared in ${d.symbols.length} places`, hits: placesAsHits(ix, d.symbols.map((x) => ({ file: x.file, at: x.at, length: x.name.length, line: x.line }))) });
    const s = d.symbols[0];
    if (s.file === file && s.at <= at && at <= s.at + s.name.length) return setNavNote({ text: `This is where ${s.name} is declared. Shift+F12 lists its uses.` });
    goTo({ file: s.file, at: s.at, length: s.name.length });
    requestAnimationFrame(() => setNavNote({ text: `${describe(s, d.unit)}, ${s.file}:${s.line}`, back: { file, at } }));
  };
  navRef.current = {
    definition: () => viewRef.current && goToDeclaration(viewRef.current.state.selection.main.head),
    definitionAt: goToDeclaration,
    references: () => {
      const file = activeRef.current;
      if (!file || !viewRef.current) return;
      const ix = freshIndex();
      const u = findReferences(ix, file, viewRef.current.state.selection.main.head);
      if ("why" in u) setNavNote({ text: u.why });
      else openSearch({ title: `${u.what} ${u.name}: ${u.places.length} place${u.places.length === 1 ? "" : "s"}, its declaration included`, hits: placesAsHits(ix, u.places) });
    },
  };

  const pickSnippet = (sn: HdlSnippet) => {
    setDialog(null);
    // After the dialog has closed and given the focus back.
    requestAnimationFrame(() => viewRef.current && activeRef.current && insertSnippet(viewRef.current, sn, languageOf(activeRef.current) === "systemverilog"));
  };
  const stepTab = (dir: 1 | -1) => {
    const t = tabsRef.current;
    const i = activeRef.current ? t.indexOf(activeRef.current) : -1;
    if (t.length > 1 && i >= 0) openFile(t[(i + dir + t.length) % t.length]);
  };
  /** A panel's size while its divider moves: only a CSS variable, so nothing is drawn again until it is let go. */
  const liveSize = (name: string) => (px: number) => rootRef.current?.style.setProperty(name, `${px}px`);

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

  const record = async (run: NewRun, log: string, id?: string, files: RunFiles = {}) => {
    const { wave: waveGz } = files;
    const res = await store.recordRun(designId, run, log, id, files);
    if (!res.ok) setOutNotice(`This run couldn't be added to the run history (${res.message}). Its output is still shown here.`);
    else if (res.storageFull) setOutNotice("Your Chip Lab storage is full, so this run's log and files weren't kept. Its result is in the history. Delete old runs or documents to make room.");
    else if (!res.logSaved) setOutNotice("The run was added to the history, but its log couldn't be stored.");
    else if (res.waveSaved === false)
      setOutNotice(waveGz && waveGz.length > MAX_WAVE_GZ_BYTES ? `The waveform is too big to keep (over ${MAX_WAVE_GZ_BYTES >> 20} MB compressed), so it can be viewed now but won't be in the run history.` : "The run was added to the history, but its waveform couldn't be stored.");
    else setOutNotice(null);
    await Promise.all([refreshRuns(), refreshCoverage()]);
    return res;
  };

  const compile = useCallback(async (opts: { config?: ProjectConfig; note?: string } = {}) => {
    if (runningRef.current || !viewRef.current) return;
    runningRef.current = "compile";
    const files = currentFiles();
    const gitP = gitRunInfo(files);
    const cfg = opts.config ?? configRef.current;
    const view: ProjectView = { files, config: cfg, rowTop: propsRef.current.rowTop, language: propsRef.current.language };
    setOutNotice(null);
    const at = new Date();
    const { result: r, request } = await compileProject(compilerAdapter, { jobId: crypto.randomUUID(), projectId: designId, project: view }, (ph) => setPhase(PHASE_LABEL[ph])).finally(() => {
      runningRef.current = null;
      setPhase(null);
    });
    const { errorCount: errors, warningCount: warnings } = r;
    applyMarks(r.diagnostics, []);
    setProblems(r.diagnostics);
    setSupport([]);
    setCompileShown({ result: r, request, at });
    setElaborated(r.outcome === "success" && r.top ? { top: r.top, at, files } : null);
    // Refused before the compiler started: nothing was compiled, so there is no run to record.
    if (r.outcome === "rejected") {
      setLastStatus({ text: r.message ?? COMPILE_CLASS_TEXT.rejected, tone: "warn" });
      setOutNotice(r.message);
      showOutput("compile");
      return;
    }
    setLastStatus({
      text: `${COMPILE_CLASS_TEXT[r.outcome]}${errors ? ` · ${errors} error${errors === 1 ? "" : "s"}` : ""}${warnings ? ` · ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}`,
      tone: r.outcome === "success" ? (warnings ? "warn" : "ok") : r.outcome === "cancelled" ? "info" : "bad",
      compile: true,
    });
    showOutput(r.outcome === "success" && !warnings ? "compile" : r.diagnostics.length ? "problems" : "compile");
    const note = [`Compilation: ${STAGE_LABEL[r.compilation]} · Elaboration: ${STAGE_LABEL[r.elaboration]}`, opts.note ?? ""].filter(Boolean).join("\n");
    const log = runLogText({ kind: "compile", project: propsRef.current.projectName, when: at, engine: r.compiler.label, engineVersion: r.compiler.version, request, compile: r.raw, compileClass: r.outcome, note });
    await record(
      {
        kind: "compile",
        engine: r.compiler.label,
        engine_version: r.compiler.version,
        status: r.outcome,
        verdict: null,
        top_module: r.top,
        exit_code: r.raw.exitCode,
        duration_ms: r.durationMs,
        errors,
        warnings,
        summary: { projectSha: await projectSha(files), ...compileSummary(r) },
        config: { ...runConfig(cfg, request), ...compileSettings(request, cfg.exclude) },
        files_sha256: r.sourceHash,
        ...(await gitP),
        design_revision: propsRef.current.getRevision(),
      },
      log,
      r.jobId,
      { project: files },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFiles, applyMarks]);

  /**
   * Runs one simulation and records it. Without `sim`, the Default Simulation (what Run testbench runs). `again` repeats
   * an earlier run with that run's own files and settings: the project as it is now is neither used nor marked.
   */
  const simulate = useCallback(async (opts: { config?: ProjectConfig; sim?: SimConfig; note?: string; again?: { run: RunListRow; inputs: SimulationSnapshot } } = {}) => {
    if (runningRef.current || !viewRef.current) return;
    const { again } = opts;
    const cfg = opts.config ?? configRef.current;
    const view: ProjectView = again ? snapshotView(again.inputs) : { files: currentFiles(), config: cfg, rowTop: propsRef.current.rowTop, language: propsRef.current.language };
    const { files } = view;
    const sim = again?.inputs.config ?? opts.sim ?? defaultSimulation(cfg);
    const build = buildSimulation(view, sim, simulatorAdapter);
    const problem = build.issues.find((i) => i.level === "error");
    // From the editor, a missing testbench or setting is just said. Simulation Studio records the attempt.
    if (problem && studioRef.current === "rtl") {
      setLastStatus({ text: problem.text, tone: "warn" });
      setOutNotice(problem.text);
      showOutput("simulation");
      return;
    }
    runningRef.current = "simulate";
    setOutNotice(null);
    const gitP = again ? Promise.resolve({ git_repo: again.run.git_repo, git_branch: again.run.git_branch, git_commit: again.run.git_commit, git_dirty: again.run.git_dirty }) : gitRunInfo(files);
    const revision = again ? again.run.design_revision : propsRef.current.getRevision();
    const at = new Date();
    const runUuid = crypto.randomUUID();
    const tb = build.resolved.testbenches[0] ?? null;
    const live = liveOutput((lines, cut) => setSimLive((cur) => (cur?.runId === runUuid ? { ...cur, lines, cut } : cur)));
    setSimLive({ runId: runUuid, name: sim.name, at, phase: "preparing", lines: [], cut: false });
    const onPhase = (ph: SimPhase) => {
      setPhase(SIM_PHASE_LABEL[ph]);
      setSimLive((cur) => (cur?.runId === runUuid ? { ...cur, phase: ph } : cur));
    };
    try {
      const run = await runSimulation(simulatorAdapter, { runId: runUuid, projectId: designId, projectName: propsRef.current.projectName, userId, revision, build, rerunOf: again?.run.id, note: [tb ? `Testbench: ${tb}` : "", opts.note ?? ""].filter(Boolean).join("\n") || undefined }, { onPhase, onOutput: live.add });
      live.stop();
      const { result: r, assertions, blocked } = run;
      // The waveform: fetched from the simulator and opened in the waveform worker, which also gzips it for storage and
      // measures toggle coverage. A run stopped by Stop or the real-time limit has no waveform (its worker was ended).
      let opened: OpenedWave | null = null;
      let waveError: string | null = null;
      const waveKey = `run:${runUuid}`;
      if (r.vcdBytes > 0) {
        onPhase("collecting");
        const v = await simulatorAdapter.waveform();
        if (v) {
          try {
            const endSeconds = r.simTime && r.precisionSeconds ? Number(r.simTime) * r.precisionSeconds : undefined;
            opened = await openWave(waveKey, "This run", v.bytes, { compress: true, coverage: true, cutShort: r.outcome !== "completed", endSeconds });
          } catch (e) {
            waveError = e instanceof Error ? e.message : String(e);
          }
        } else waveError = "The waveform couldn't be read from the simulator.";
      }
      showWave(opened?.source ?? null, opened ? waveKey : null, waveError);
      const coverageResults = run.refused ? [] : [opened?.toggles ?? null, assertionCoverage(assertions)].filter((c): c is CoverageResult => !!c);
      setCoverage({
        runId: runUuid,
        at,
        results: coverageResults,
        note: blocked.length
          ? "This run was refused before it started (unsupported constructs), so nothing was measured."
          : r.outcome === "compile-failed"
            ? "The code didn't compile, so nothing was measured."
            : !opened && r.outcome !== "completed" && r.outcome !== "limit"
              ? "The run didn't finish, so there's no waveform to measure toggle coverage from."
              : null,
      });
      // What the editor and its console show belongs to the project's current files, so a repeat of an old run stays out.
      if (!again) {
        applyMarks(run.diagnostics, [...blocked, ...run.warnings]);
        setProblems(run.diagnostics);
        setSupport([...blocked, ...run.warnings]);
        setSimShown({ result: run.refused ? null : r, blocked, warnings: run.warnings, compiled: build.request.files.map((f) => f.name), top: build.request.top, at, assertions, report: run.report, testbench: tb });
        const ran = r.outcome === "completed" || r.outcome === "limit";
        setLastStatus(
          blocked.length
            ? { text: `Not run: unsupported constructs for ${place.simulator}`, tone: "bad" }
            : { text: simulationStatusText(r), tone: ran ? (r.verdict.verdict === "PASS" ? "ok" : r.verdict.verdict === "FAIL" ? "bad" : "warn") : r.outcome === "cancelled" ? "info" : "bad" },
        );
        if (studioRef.current === "rtl") showOutput(r.outcome === "compile-failed" ? "problems" : "simulation");
        if (!run.refused) propsRef.current.onSimulationResult?.(r, files);
      }
      setSimRun({ run, at, request: build.request, saved: null });
      onPhase("saving");
      const asDefault = withSimulation(cfg, { ...build.resolved, id: DEFAULT_SIMULATION_ID }, build.resolved.sources ?? []);
      const { errors, warnings } = countBySeverity(run.diagnostics);
      const inputs = await packSnapshot(snapshotOf(runUuid, designId, build)).catch(() => null);
      const name = build.request.top;
      const saved = await record(
        {
          kind: "simulate",
          engine: simulatorAdapter.label,
          engine_version: simulatorAdapter.version,
          status: run.refused === "invalid" ? "rejected" : (run.refused ?? r.outcome),
          verdict: run.refused ? null : r.verdict.verdict,
          top_module: name && MODULE_NAME.test(name) ? name : null,
          exit_code: r.exitCode,
          duration_ms: Math.round(r.durationMs),
          errors: run.refused ? run.record.errorCount : errors,
          warnings: run.refused ? run.warnings.length : warnings,
          summary: fitRow({
            projectSha: again ? ((again.run.summary as Record<string, unknown> | null)?.projectSha ?? null) : await projectSha(files),
            ...(blocked.length ? { blocked: blocked.slice(0, 20).map((x) => ({ file: x.file, line: x.line, construct: x.construct })) } : {}),
            compileClass: run.compileClass,
            endReason: r.endReason,
            limit: r.limit,
            simTime: r.simTime,
            precisionSeconds: r.precisionSeconds,
            ...(run.refused ? {} : { verdict: { verdict: r.verdict.verdict, reason: r.verdict.reason.slice(0, 300), passed: r.verdict.passed, failed: r.verdict.failed } }),
            message: r.message?.slice(0, 500) ?? null,
            compiled: build.request.files.map((f) => f.name),
            report: run.report,
            simulation: recordForRow(run.record),
          }),
          config: fitRow({ ...runConfig(asDefault, build.request), simulation: configForRow(build.resolved) }),
          files_sha256: run.record.sourceHash,
          ...(await gitP),
          design_revision: revision,
          testbench: tb,
          assertions: assertions.slice(0, 500),
          coverage: coverageResults,
          wave_bytes: opened?.rawBytes ?? null,
          columns: columnsForRow(run.record),
        },
        run.log,
        runUuid,
        { wave: opened?.gz ?? null, inputs, ...(again ? {} : { project: files }) },
      );
      setSimRun((cur) => (cur?.run.record.runId === runUuid ? { ...cur, saved } : cur));
    } catch (e) {
      setLastStatus({ text: "The simulation couldn't be finished", tone: "bad" });
      setOutNotice(`The simulation couldn't be finished: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      live.stop();
      runningRef.current = null;
      setPhase(null);
      setSimLive(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentFiles, applyMarks]);

  /** Repeats a run exactly: its own stored files and settings, whatever the project holds now. */
  const repeatRun = async (run: RunListRow) => {
    if (runningRef.current || !run.inputs_path) return;
    setOutNotice(null);
    try {
      const gz = await store.readRunInputs(run.inputs_path);
      if (!gz) throw new Error(`That run's stored files couldn't be read. ${place.check}`);
      const kept = readSimulation(run);
      const inputs = await unpackSnapshot(gz, { runId: run.id, designSha256: kept?.designSha256, testbenchSha256: kept?.testbenchSha256 });
      await simulate({ again: { run, inputs }, note: `Rerun of the run from ${new Date(run.created_at).toISOString()} with its own files and settings.` });
    } catch (e) {
      setOutNotice(e instanceof Error ? e.message : String(e));
    }
  };

  /** Runs again with the settings a past run used, on the code as it is now. */
  const rerun = (run: RunListRow) => {
    const c = (run.config ?? {}) as Record<string, unknown>;
    const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    const map = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, string>) : {});
    const secs = typeof c.maxSimSeconds === "number" ? c.maxSimSeconds : null;
    const cur = configRef.current;
    const isCompile = run.kind === "compile";
    const tb = run.testbench ?? (typeof c.testbench === "string" ? c.testbench : "");
    if (!isCompile && tb && !(tb in textsRef.current)) {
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
    const note = `Rerun of the run from ${new Date(run.created_at).toISOString()} with its settings.`;
    if (!isCompile) return void simulate({ config: cfg, note });
    const warnings = c.warnings === "minimal" || c.warnings === "standard" || c.warnings === "detailed" ? c.warnings : cur.warnings;
    void compile({ config: { ...cfg, top: run.top_module ?? "", warnings, exclude: Array.isArray(c.exclude) ? strs(c.exclude) : cur.exclude }, note });
  };

  /** Switches between the editor and Simulation Studio. Both work on this one project; the editor stays as it is. */
  const setStudio = (next: "rtl" | "sim") => {
    studioRef.current = next;
    setStudioState(next);
    // Kept in the address, so a reload or a bookmark comes back to the same studio.
    const url = new URL(window.location.href);
    if (next === "sim") url.searchParams.set("studio", "sim");
    else url.searchParams.delete("studio");
    url.searchParams.delete("show");
    window.history.replaceState(window.history.state, "", url);
    setReadTick((t) => t + 1);
    if (next === "rtl") requestAnimationFrame(() => viewRef.current?.requestMeasure());
  };

  const downloadRunFile = async (run: RunListRow, what: RunFileKind): Promise<string | null> => {
    const base = `simulation-${run.id.slice(0, 8)}`;
    const failed = `That file couldn't be downloaded. ${place.check}`;
    if (what === "report") {
      const { summary, config: settings, ...row } = run;
      saveToDevice(`${base}.json`, `${JSON.stringify(brandEngineIds({ format: "semitree.simulation-report", version: 1, projectId: designId, project: propsRef.current.projectName, simulation: readSimulation(run), run: { ...row, summary, configuration: settings } }), null, 2)}\n`, "application/json");
      return null;
    }
    if (what === "log") {
      const text = run.log_path ? await store.readRunLog(run.log_path) : null;
      if (text === null) return failed;
      saveToDevice(`${base}.log`, text);
      return null;
    }
    if (what === "waveform") {
      const gz = run.wave_path ? await store.readRunWave(run.wave_path) : null;
      if (!gz) return failed;
      saveToDevice(`${base}.vcd.gz`, gz, "application/gzip");
      return null;
    }
    const gz = run.inputs_path ? await store.readRunInputs(run.inputs_path) : null;
    if (!gz) return failed;
    const kept = readSimulation(run);
    try {
      const inputs = await unpackSnapshot(gz, { runId: run.id, designSha256: kept?.designSha256, testbenchSha256: kept?.testbenchSha256 });
      saveToDevice(`${base}.zip`, makeZip([...inputs.design, ...inputs.testbench, { name: "simulation-settings.json", text: `${JSON.stringify(brandEngineIds(inputs.config), null, 2)}\n` }]), "application/zip");
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : failed;
    }
  };

  /** Adds uploaded testbench files. A name that doesn't follow the testbench naming rule gets _tb, and that is said. */
  const uploadTestbenches = async (picked: File[]) => {
    const read = await readFiles(picked);
    const folder = folders.includes("tb") ? "tb" : folders.includes("testbench") ? "testbench" : "";
    const said: string[] = [];
    const files = currentFiles();
    for (const c of read) {
      const out = testbenchUpload(c, folder, Object.keys(files), folders);
      if ("problem" in out) {
        said.push(out.problem);
        continue;
      }
      if (Object.keys(files).length >= MAX_PROJECT_FILES) {
        said.push(`${c.source} wasn't added: a project can have ${MAX_PROJECT_FILES} files at most.`);
        continue;
      }
      files[out.path] = out.text;
      if (projectBytes(files) > MAX_PROJECT_BYTES) {
        delete files[out.path];
        said.push(`${c.source} wasn't added: the project would be too large to save.`);
        continue;
      }
      textsRef.current[out.path] = out.text;
      said.push(out.note);
    }
    setPaths(Object.keys(textsRef.current).sort());
    setNotice({ variant: said.some((t) => /wasn't added/.test(t)) ? "warning" : "success", text: said.join(" ") });
    afterEditRef.current();
  };

  /** Selects a testbench and runs it. */
  const runTestbench = (tb: string) => {
    const next = { ...configRef.current, testbench: tb, testbenchTop: configRef.current.testbench === tb ? configRef.current.testbenchTop : "" };
    if (next.testbench !== configRef.current.testbench) setConfig(next);
    configRef.current = next;
    void simulate({ config: next });
  };

  const stop = useCallback(() => {
    if (runningRef.current === "compile") compilerAdapter.cancel();
    if (runningRef.current === "simulate") simulatorAdapter.cancel();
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

  const runStudio = (sim: SimConfig) => void simulate({ sim });
  actionsRef.current = { save: () => void persist("manual"), compile: () => void compile(), simulate: () => (studioRef.current === "sim" ? runStudio(activeSimulation(configRef.current)) : void simulate()), next: nextProblem, format };

  const onRootKey = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (studioRef.current === "sim") {
      // The editor's own shortcuts wait until it is back. A setting still being typed counts before it runs.
      if (!mod || (k !== "s" && e.key !== "Enter")) return;
      e.preventDefault();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setTimeout(() => actionsRef.current[k === "s" ? "save" : "simulate"](), 0);
      return;
    }
    if (mod && e.shiftKey && k === "f") {
      e.preventDefault();
      return openSearch();
    }
    if (e.altKey && !mod && (e.key === "PageDown" || e.key === "PageUp")) {
      e.preventDefault();
      return stepTab(e.key === "PageDown" ? 1 : -1);
    }
    const act = mod && k === "s" ? "save" : mod && k === "b" ? "compile" : mod && e.key === "Enter" ? "simulate" : e.key === "F8" ? (e.shiftKey ? "prev" : "next") : null;
    if (!act) return;
    e.preventDefault();
    if (act === "prev") nextProblem(-1);
    else if (act === "next") nextProblem(1);
    else actionsRef.current[act]();
  };

  const openRunLog = useCallback(
    async (run: RunListRow, inStudio = false) => {
      if (!inStudio) showOutput("history");
      setOpenRun({ run, text: "loading", assertions: null });
      const text = run.log_path ? await store.readRunLog(run.log_path) : null;
      const { data } = run.kind === "simulate" ? await store.listRunAssertions(run.id) : { data: [] };
      setOpenRun((cur) => (cur?.run.id === run.id ? { run, text, assertions: (data as AssertionResult[] | null) ?? [] } : cur));
    },
    [store, showOutput],
  );

  // ------------------------------------------------------------------------------------------- file dialogs

  const [nameInput, setNameInput] = useState("");
  const [extInput, setExtInput] = useState("v");
  /** Starting text of a new file: "" for the usual one, or "<template id>/design" or "/testbench". */
  const [startInput, setStartInput] = useState("");
  const [folderInput, setFolderInput] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);

  const openDialog = (d: FileDialog) => {
    setDialogError(null);
    tbTemplateRef.current = false;
    if (d?.kind === "new-file") {
      setNameInput("");
      setStartInput("");
      setExtInput(projectTypeOf(configRef.current, Object.keys(textsRef.current), propsRef.current.language) === "verilog" ? "v" : "sv");
      setFolderInput(d.folder);
    } else if (d?.kind === "new-folder") {
      setNameInput("");
      setFolderInput(d.parent);
    } else if (d?.kind === "rename") setNameInput(d.path);
    else if (d?.kind === "move") setFolderInput(folderOf(d.path));
    setDialog(d);
  };

  /** A starter template's file, as it is in the template: the project gets its own copy. */
  const templateStart = (choice: string): { name: string; text: string } | null => {
    const [id, part] = choice.split("/");
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return null;
    const [design, testbench] = Object.entries(templateFiles(t, extInput === "sv" ? "systemverilog" : "verilog").files);
    const [name, text] = part === "testbench" ? testbench : design;
    return { name, text };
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
      } else textsRef.current[path] = templateStart(startInput)?.text ?? newFileText(path);
      const forStudio = tbTemplateRef.current && studioRef.current === "sim" && roleOf(path) === "testbench";
      tbTemplateRef.current = false;
      setPaths(Object.keys(textsRef.current).sort());
      setDialog(null);
      // Made in Simulation Studio: it is the testbench to run next.
      if (forStudio) setConfig(withSimulation(configRef.current, { ...activeSimulation(configRef.current), testbenches: [path], simTop: "" }, sourceFiles({ files: textsRef.current, config: { ...configRef.current, exclude: [] } })));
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
    // Sync the active file before moving things around: its text, and its editor state (which is put back below).
    if (activeRef.current && viewRef.current) {
      textsRef.current[activeRef.current] = viewRef.current.state.doc.toString();
      statesRef.current.set(activeRef.current, viewRef.current.state);
    }
    const before = textsRef.current;
    const r = renamePath(before, configRef.current.folders, from, to, type);
    if (typeof r === "string") return r;
    const moved = (p: string) => (isUnder(p, from, type) ? `${to}${p.slice(from.length)}` : null);
    for (const p of Object.keys(before)) if (moved(p)) store.noteRename?.(designId, p, moved(p)!);
    const states = new Map<string, EditorState>();
    for (const [p, st] of statesRef.current) {
      const np = moved(p);
      if (!np) states.set(p, st);
      else if (editorModeFor(np) === editorModeFor(p)) states.set(np, st.update({ effects: preferenceEffects(np, prefsRef.current, readIndex, st.doc.sliceString(0, 40_000)) }).state);
      else states.set(np, makeState(np, st.doc.toString()));
    }
    statesRef.current = states;
    scrollRef.current.clear();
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
    scrollRef.current.clear();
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
    if (r === "same") setNotice({ variant: "info", text: dirtyAllRef.current ? `${place.homeStart} has no newer copy. Your latest changes here aren't saved yet.` : `This is the latest copy ${place.inHome}.` });
    else if (r === "error") setNotice({ variant: "warning", text: `Couldn't ${place.reachHome} to check for a newer copy. ${place.check}` });
  };

  commandRef.current = (c) => {
    if (c === "save" || c === "compile" || c === "simulate") actionsRef.current[c]();
    else if (c === "reload") void refresh();
    else if (c === "rtl-studio" || c === "simulation-studio") setStudio(c === "rtl-studio" ? "rtl" : "sim");
    else if (c === "close-tab") {
      if (dialog) return true;
      if (studioRef.current === "sim" || !activeRef.current) return false;
      closeTab(activeRef.current);
    } else if (c === "changed-outside" || c === "export") return false;
    else {
      // What only the editor can do: with the RTL Studio in front, and not behind a dialog.
      if (dialog) return true;
      const wait = studioRef.current === "sim";
      setStudio("rtl");
      const go = () => {
        const view = viewRef.current;
        if (c === "find-in-project") openSearch();
        else if (c === "project-settings") (setRightView("project"), setPrefs({ rightOpen: true }), setPanel("settings"));
        else if (c === "next-problem") actionsRef.current.next(1);
        else if (c === "next-tab" || c === "prev-tab") stepTab(c === "next-tab" ? 1 : -1);
        else if (!view || !activeRef.current) setNotice({ variant: "info", text: "Open a file first." });
        else if (c === "declaration") navRef.current.definition();
        else if (c === "go-line") gotoLine(view);
        else {
          openSearchPanel(view);
          if (c === "replace") view.dom.querySelector<HTMLInputElement>(".cm-search input[name=replace]")?.focus();
        }
      };
      if (wait) requestAnimationFrame(go);
      else go();
    }
    return true;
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

  const running = phase !== null;
  const stale = !!elaborated && !sameFileMap(elaborated.files, snapshot);
  const topState: TopState = !resolved.top
    ? { name: null, kind: "none" }
    : elaborated?.top === resolved.top
      ? { name: resolved.top, kind: stale ? "stale" : "compiled" }
      : { name: resolved.top, kind: isDeclaredModule(pv, resolved.top) ? "unchecked" : "missing" };
  const tall = outTab === "waveform" || outTab === "coverage";
  const consolePx = tall ? Math.max(prefs.consoleHeight, TALL_CONSOLE_PX) : prefs.consoleHeight;
  const sizes = {
    "--studio-left": `${prefs.leftWidth}px`,
    "--studio-right": `${prefs.rightWidth}px`,
    "--studio-console": `${consolePx}px`,
    // A tall view makes the studio taller instead of squeezing the editor.
    "--studio-extra": `${prefs.consoleOpen ? consolePx - prefs.consoleHeight : 0}px`,
    // Under 16px, a phone or tablet zooms in when the editor gets the focus.
    "--chip-editor-family": fontFamily(prefs.font),
    "--chip-editor-font": `${touch ? Math.max(16, prefs.fontSize) : prefs.fontSize}px`,
  } as React.CSSProperties;
  const activeMode = active ? editorModeFor(active) : null;
  const dirtyAny = dirtySet.size > 0 || dirtyAllRef.current || !!props.externalDirty;
  const deleteCount = dialog?.kind === "delete" && dialog.type === "folder" ? paths.filter((p) => p.startsWith(`${dialog.path}/`)).length : 0;
  const visiblePaths = paths.filter((p) => p !== PROJECT_FILE);
  const warnings = dialog?.kind === "delete" ? deleteWarnings(pv, dialog.path, dialog.type) : [];
  const failed = saveFailed && (status.kind === "unsaved" || status.kind === "draft");
  const totalChars = Object.values(snapshot).reduce((n, t) => n + t.length, 0);

  const saveNode = (
    <>
      <Button size="sm" onClick={() => void persist("manual")} disabled={status.kind === "saving" || (!dirtyAny && status.kind === "saved")} data-testid="ws-save" title={keys(`Save to ${place.home} (Ctrl+S)`)}>
        Save
      </Button>
      <span className={cn("text-xs", status.kind === "conflict" || status.kind === "error" || failed ? "text-danger" : status.kind === "saved" ? "text-muted-foreground" : "text-warning")} data-testid="ws-save-status" data-kind={status.kind} data-failed={failed ? "true" : undefined} role="status">
        {failed ? `Couldn't save to ${place.home} · draft kept ${place.draftsIn}${autosave ? " · trying again" : ", press Save to try again"}` : statusText(status, props.savedText)}
      </span>
    </>
  );
  const switcher = (
    <div className="inline-flex rounded-md border border-border p-0.5" role="group" aria-label="Studio">
      {(["rtl", "sim"] as const).map((v) => (
        <button key={v} type="button" aria-pressed={studio === v} className={cn("rounded px-2 py-0.5 text-xs", studio === v ? "bg-muted font-semibold" : "text-muted-foreground hover:text-foreground")} onClick={() => setStudio(v)} data-testid={`studio-switch-${v}`}>
          {v === "rtl" ? "RTL Studio" : "Simulation Studio"}
        </button>
      ))}
    </div>
  );

  return (
    <div
      ref={rootRef}
      className={cn("flex flex-col gap-3", full && "!m-0 fixed inset-0 z-50 overflow-auto bg-background p-2")}
      style={sizes}
      onKeyDown={onRootKey}
      data-testid="hdl-workspace"
      data-ready={status.kind !== "loading" ? "true" : "false"}
    >
      {studio === "rtl" && <StudioToolbar
        projectName={props.projectName}
        activePath={active}
        mode={activeMode && MODE_LABEL[activeMode]}
        top={topState}
        running={running}
        onCompile={() => void compile()}
        onSimulate={() => void simulate()}
        onStop={stop}
        prefs={prefs}
        onPrefs={setPrefs}
        rightView={rightView}
        onRightView={showRight}
        full={full}
        onFull={() => setFull((f) => !f)}
        switcher={switcher}
        save={saveNode}
        git={CHIP_LAB_GIT_ENABLED && (
          <Button size="sm" variant={gitOpen ? "secondary" : "outline"} onClick={() => setGitOpen((o) => !o)} aria-expanded={gitOpen} data-testid="ws-git-toggle" title="Source control (GitHub)">
            Source control
            {gitLink && (
              <span className={cn("font-mono text-[11px]", gitLink.status === "active" ? "text-muted-foreground" : "text-danger")} data-testid="ws-git-branch">
                {gitLink.status === "active" ? gitLink.branch : "access withdrawn"}
              </span>
            )}
          </Button>
        )}
        small={<div className="flex gap-1.5 lg:hidden">
          <Button size="sm" variant={panel === "files" ? "secondary" : "outline"} onClick={() => setPanel((p) => (p === "files" ? null : "files"))} data-testid="ws-toggle-files" aria-expanded={panel === "files"}>
            Files
          </Button>
          <Button size="sm" variant={panel === "settings" ? "secondary" : "outline"} onClick={() => setPanel((p) => (p === "settings" ? null : "settings"))} data-testid="ws-toggle-settings" aria-expanded={panel === "settings"}>
            Details
          </Button>
        </div>}
      />}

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
        </Alert>
      )}

      {CHIP_LAB_GIT_ENABLED && db && gitOpen && status.kind !== "loading" && (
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

      {status.kind !== "loading" && (
        <LatestResults
          runs={runs}
          freshness={freshness}
          onOpen={(r) => {
            if (studio === "sim" && r.kind === "simulate") return void openRunLog(r, true);
            if (studio === "sim") setStudio("rtl");
            void openRunLog(r);
          }}
        />
      )}

      {studio === "sim" && status.kind !== "loading" && (
        <SimulationStudio
          projectName={props.projectName}
          switcher={switcher}
          save={saveNode}
          project={pv}
          engine={simulatorAdapter}
          onConfig={setConfig}
          busy={running}
          live={simLive}
          finished={simRun}
          notice={outNotice}
          runs={runs}
          freshness={freshness}
          opened={openRun}
          onOpenRun={(r) => (r ? void openRunLog(r, true) : setOpenRun(null))}
          onRun={runStudio}
          onCancel={stop}
          onRepeat={(r) => void repeatRun(r)}
          onWaveform={(r) => {
            setStudio("rtl");
            void openRunWave(r);
          }}
          onWaveformTab={
            waveState.key === `run:${simRun?.run.record.runId}`
              ? () => {
                  setStudio("rtl");
                  showOutput("waveform");
                }
              : null
          }
          onDownload={downloadRunFile}
          onDelete={async (r) => {
            await store.deleteRun(r);
            setOpenRun(null);
            await Promise.all([refreshRuns(), refreshCoverage()]);
          }}
          onNewTestbench={newTestbench}
          onUpload={(f) => void uploadTestbenches(f)}
          onEdit={(path, line) => {
            setStudio("rtl");
            requestAnimationFrame(() => (line ? jump(path, line) : openFile(path)));
          }}
          onRename={(path) => openDialog({ kind: "rename", path, type: "file" })}
          onDeleteFile={(path) => openDialog({ kind: "delete", path, type: "file" })}
        />
      )}

      <div className={cn("flex min-w-0 flex-col gap-3 lg:flex-row lg:gap-0", studio === "sim" && "!hidden", full ? "lg:min-h-0 lg:flex-1" : "lg:h-[calc(max(38rem,100vh-9rem)+var(--studio-extra))]")} data-testid="studio-body">
        <aside className={cn("min-w-0 shrink-0 overflow-auto rounded-xl border border-border bg-card p-3 shadow-card lg:w-[min(var(--studio-left),32vw)]", panel === "files" ? "block" : "hidden", prefs.leftOpen ? "lg:block" : "lg:hidden")} aria-label="Project explorer" data-testid="studio-left">
          <PanelTabs label="Left panel" testId="studio-left" value={leftView} onChange={(v) => (v === "search" ? openSearch() : setLeftView(v))} options={LEFT_VIEWS} />
          {leftView === "search" && (
            <div className="lg:h-[calc(100%-2.75rem)]">
              <SearchPanel texts={snapshot} inputRef={searchInputRef} query={query} onQuery={(q) => { setQuery(q); setFound(null); }} found={found} onClearFound={() => setFound(null)} onJump={goTo} />
            </div>
          )}
          <div className={leftView === "files" ? "lg:h-[calc(100%-2.75rem)]" : "hidden"}>
          <ProjectExplorer
            projectName={props.projectName}
            onUpload={(folder) => openDialog({ kind: "upload", folder, files: currentFiles() })}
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
              showOutput("history");
            }}
          />
          </div>
        </aside>
        {prefs.leftOpen && <Divider axis="x" label="Project explorer width" testId="studio-divider-left" size={prefs.leftWidth} limits={PANEL_LIMITS.left} onMove={liveSize("--studio-left")} onDone={(leftWidth) => setPrefs({ leftWidth })} onReset={() => setPrefs({ leftWidth: DEFAULT_PREFERENCES.leftWidth })} />}

        <div className="flex min-w-0 flex-1 flex-col gap-3 lg:min-h-0 lg:gap-0">
          <section className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card lg:min-h-[9rem] lg:flex-1" aria-label="Code editor">
            <div className="flex shrink-0 items-stretch border-b border-border">
              {/* A group of buttons, not a tablist: each open file also has its own close button, which a tablist can't hold. */}
              <div ref={tabStripRef} className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:thin]" role="group" aria-label="Open files">
                {tabs.map((p) => {
                  const b = fileBadge(p);
                  const isA = p === active;
                  return (
                    <div key={p} data-active-tab={isA} className={cn("group flex shrink-0 items-center border-r border-border", isA ? "bg-background" : "bg-muted/30")}>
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
                      <button type="button" className="mr-1 rounded px-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Close ${p}`} onClick={() => closeTab(p)} data-testid="ws-tab-close">
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
              <div className="flex shrink-0 items-center gap-0.5 px-1.5">
                <button type="button" className="rounded px-2 py-1 text-xs hover:bg-muted disabled:opacity-40" disabled={!active} onClick={() => viewRef.current && openSearchPanel(viewRef.current)} data-testid="ws-find" title={keys("Find and replace (Ctrl+F)")}>
                  Find
                </button>
                <button type="button" className="rounded px-2 py-1 text-xs hover:bg-muted disabled:opacity-40" disabled={!active || !isHdl(active)} onClick={() => openDialog({ kind: "snippets" })} data-testid="ws-snippets" title="Insert a piece of code at the cursor">
                  Snippet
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
            <div className={cn("relative lg:min-h-0 lg:flex-1", prefs.theme === "light" ? "chip-code-light" : prefs.theme === "dark" ? "chip-code-dark" : "")}>
              <div ref={hostRef} className="h-[55vh] min-h-[18rem] overflow-hidden text-sm lg:absolute lg:inset-0 lg:h-auto lg:min-h-0 [&_.cm-editor]:h-full" data-testid="ws-editor" data-path={active ?? ""} data-mode={activeMode ?? ""} />
              {!active && status.kind !== "loading" && (
                <div className="absolute inset-0 flex items-center justify-center bg-card text-sm text-muted-foreground" data-testid="ws-no-file">
                  Open a file from the project explorer, or create one with + File.
                </div>
              )}
            </div>
            {navNote && (
              <div className="flex shrink-0 items-center gap-2 border-t border-border bg-muted/40 px-3 py-1 text-xs" role="status" data-testid="studio-nav-note">
                <span className="min-w-0 truncate">{navNote.text}</span>
                {navNote.back && (
                  <button type="button" className="shrink-0 text-brand underline" onClick={() => goTo({ ...navNote.back!, length: 0 })} data-testid="studio-nav-back">
                    Back to {baseName(navNote.back.file)}
                  </button>
                )}
                <button type="button" className="ml-auto shrink-0 rounded px-1 text-muted-foreground hover:text-foreground" aria-label="Dismiss" onClick={() => setNavNote(null)}>
                  ×
                </button>
              </div>
            )}
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-border px-3 py-1 text-[11px] text-muted-foreground" data-testid="ws-statusbar">
              <span className="truncate font-mono">{active ?? "No file open"}</span>
              {activeMode && (
                <span data-testid="ws-mode" className="font-medium text-foreground">
                  {MODE_LABEL[activeMode]}
                </span>
              )}
              {active && <CursorText store={cursor} />}
              {active && <span data-testid="ws-indent">{indentsWithTabs(prefs, textsRef.current[active] ?? "") ? "Tabs" : "Spaces"}: {prefs.tabSize}</span>}
              <span className="ml-auto">{running ? phase : `Standard: ${resolved.generation === "2012" ? "SystemVerilog-2012" : "Verilog-2005"}`}</span>
            </div>
          </section>

          {prefs.consoleOpen ? (
            <Divider axis="y" invert label="Console height" testId="studio-divider-console" size={prefs.consoleHeight} limits={PANEL_LIMITS.console} onMove={(px) => liveSize("--studio-console")(tall ? Math.max(px, TALL_CONSOLE_PX) : px)} onDone={(consoleHeight) => setPrefs({ consoleHeight })} onReset={() => setPrefs({ consoleHeight: DEFAULT_PREFERENCES.consoleHeight })} />
          ) : (
            <div className="hidden h-3 shrink-0 lg:block" />
          )}
          <WorkspaceOutput
            open={prefs.consoleOpen}
            onToggle={() => setPrefs({ consoleOpen: !prefs.consoleOpen })}
            tab={outTab}
            onTab={showOutput}
            phaseText={phase}
            lastStatus={lastStatus?.compile && compileStale ? { text: `${lastStatus.text} (older code)`, tone: "info" } : lastStatus}
            problems={problems}
            support={support}
            files={filesNow}
            compile={compileShown ? { ...compileShown, freshness: compareRequests("compile", compileShown.request, built.request) } : null}
            analysis={{
              result: analysis.run?.result ?? null,
              at: analysis.run?.at ?? null,
              top: analysis.run?.request.top ?? null,
              stale: !!analysis.run && !sameJob(analysis.run.request, built.request),
              phase: analysis.phase,
              blocked: built.problem ?? (built.request.top ? null : "Choose a top module in the project settings first."),
            }}
            rulesOff={config.analysisOff}
            onRule={(id, on) => setConfig({ ...configRef.current, analysisOff: on ? configRef.current.analysisOff.filter((x) => x !== id) : [...configRef.current.analysisOff, id] })}
            onAnalyse={() => {
              const now: ProjectView = { files: currentFiles(), config: configRef.current, rowTop: props.rowTop, language: props.language };
              void analysis.start(buildProjectRequest(now, "compile").request);
            }}
            onStopAnalysis={analysis.stop}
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
              await store.deleteRun(r);
              setOpenRun(null);
              await Promise.all([refreshRuns(), refreshCoverage()]);
            }}
            notice={outNotice}
            onRerun={(r) => rerun(r)}
            freshness={freshness}
            testbenches={tbs}
            historyFilter={historyFilter}
            onHistoryFilter={setHistoryFilter}
          />
        </div>

        {prefs.rightOpen && <Divider axis="x" invert label="Details panel width" testId="studio-divider-right" size={prefs.rightWidth} limits={PANEL_LIMITS.right} onMove={liveSize("--studio-right")} onDone={(rightWidth) => setPrefs({ rightWidth })} onReset={() => setPrefs({ rightWidth: DEFAULT_PREFERENCES.rightWidth })} />}
        <aside className={cn("order-first min-w-0 shrink-0 overflow-auto rounded-xl border border-border bg-card p-3 shadow-card lg:order-none lg:w-[min(var(--studio-right),32vw)]", panel === "settings" ? "block" : "hidden", prefs.rightOpen ? "lg:block" : "lg:hidden")} aria-label="Project details" data-testid="studio-right">
          <PanelTabs label="Details panel" testId="studio-right" value={rightView} onChange={setRightView} options={RIGHT_VIEWS} />
          {rightView === "outline" && <OutlinePanel index={index} active={active} onGo={(x) => goTo({ file: x.file, at: x.at, length: x.name.length })} onOpen={(p) => openFile(p)} onDefinition={() => navRef.current.definition()} onReferences={() => navRef.current.references()} />}
          {rightView === "editor" && <PreferencesPanel prefs={prefs} onChange={setPrefs} autosave={autosave} />}
          <div className={rightView === "project" ? undefined : "hidden"}>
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
            elaborated={elaborated ? { top: elaborated.top, at: elaborated.at, stale } : null}
            totalChars={totalChars}
            active={active ? { path: active, size: <FileSize store={cursor} />, dirty: dirtySet.has(active) } : null}
            config={config}
            onConfig={setConfig}
            modules={modules}
            sources={allSources}
            invalid={built.problem ?? compilerAdapter.validate(built.request)}
            testbenches={tbs}
            resolved={resolved}
          />
          </div>
        </aside>
      </div>

      {/* Compile / Run are also reachable on small screens without opening the settings panel. */}
      <div className="flex gap-2 lg:hidden">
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
          {dialog?.kind === "new-file" && (
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">Start with</span>
              <select
                className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                value={startInput}
                onChange={(e) => {
                  const was = templateStart(startInput)?.name;
                  const t = templateStart(e.target.value);
                  tbTemplateRef.current = false;
                  setStartInput(e.target.value);
                  // The template's own file name, unless one was typed.
                  if (!nameInput.trim() || nameInput === was) setNameInput(t?.name ?? "");
                }}
                data-testid="ws-dialog-start"
              >
                <option value="">An empty file</option>
                {(["design", "testbench"] as const).map((part) => (
                  <optgroup key={part} label={part === "design" ? "Starter templates: design" : "Starter templates: testbench"}>
                    {TEMPLATES.map((t) => (
                      <option key={t.id} value={`${t.id}/${part}`}>
                        {t.title}
                        {part === "testbench" ? " testbench" : ""}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {startInput && <span className="mt-1 block text-xs text-muted-foreground">A copy goes into this project. The template itself never changes.</span>}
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
      <Dialog open={dialog?.kind === "snippets"} onClose={() => setDialog(null)} title="Insert a snippet" testId="ws-snippet-dialog">
        <p className="mb-3 text-sm text-muted-foreground">Goes in at the cursor. Tab moves from one highlighted name to the next. For a whole design, start a new file from a starter template.</p>
        {active && <SnippetList sv={languageOf(active) === "systemverilog"} onPick={pickSnippet} />}
      </Dialog>
      <Dialog open={dialog?.kind === "close-tab"} onClose={() => setDialog(null)} title="Close with unsaved changes?" testId="ws-close-dialog">
        {dialog?.kind === "close-tab" && (
          <>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono text-foreground">{dialog.path}</span> has changes that aren&apos;t saved to {place.home} yet. Closing its tab doesn&apos;t remove them: they stay in the project{autosave ? " and are saved with it" : " until you save it"}.
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setDialog(null)} data-testid="ws-close-cancel">
                Cancel
              </Button>
              {dialog.path in savedRef.current && (
                <Button variant="outline" className="text-danger" onClick={() => discardAndClose(dialog.path)} data-testid="ws-close-discard" title="Put the last saved text back, then close">
                  Discard changes
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  setDialog(null);
                  closeTab(dialog.path, true);
                }}
                data-testid="ws-close-keep"
              >
                Close, keep changes
              </Button>
              <Button
                onClick={() => {
                  const { path } = dialog;
                  setDialog(null);
                  void persist("manual").then((o) => o === "saved" && closeTab(path, true));
                }}
                data-testid="ws-close-save"
              >
                Save and close
              </Button>
            </div>
          </>
        )}
      </Dialog>
      <ConfirmDialog
        open={dialog?.kind === "delete"}
        title={dialog?.kind === "delete" && dialog.type === "folder" ? "Delete this folder?" : "Delete this file?"}
        body={
          dialog?.kind === "delete" ? (
            <>
              <span className="font-mono">{dialog.path}</span>
              {dialog.type === "folder" ? ` and the ${deleteCount} file${deleteCount === 1 ? "" : "s"} in it` : ""} will be removed from the project. Nothing changes {place.inHome} until you save, and earlier versions stay in the history.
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
      <Dialog open={dialog?.kind === "leave"} onClose={() => setDialog(null)} title="Leave with unsaved changes?" testId="ws-leave-dialog">
        <p className="text-sm text-muted-foreground">
          {autosave ? `Your latest changes couldn't be saved to ${place.home}.` : `Your latest changes aren't saved to ${place.home} (autosave is off).`} They are kept as a draft {place.draftsIn} and come back when you open the project here again, but not {place.notThere}.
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

