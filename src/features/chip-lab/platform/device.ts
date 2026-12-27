/**
 * Small services of the machine that shared code uses outside React: saving a file, and commands from the
 * application's menu. The website's versions are the defaults; the Mac app replaces them when it starts.
 */

type FileSaver = (name: string, data: Blob) => void;

const browserDownload: FileSaver = (name, data) => {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
};

let saver: FileSaver = browserDownload;
export const setFileSaver = (s: FileSaver) => void (saver = s);
/** Gives the person a file: a download on the website, a Save dialog in the Mac app. */
export const saveBlob: FileSaver = (name, data) => saver(name, data);

/** What the application's menu can ask of an open project. */
export type WorkspaceCommand =
  | "save" | "compile" | "simulate" | "export" | "reload" | "changed-outside" | "rtl-studio" | "simulation-studio"
  | "find" | "replace" | "find-in-project" | "go-line" | "next-problem" | "declaration" | "next-tab" | "prev-tab" | "close-tab" | "project-settings";
const COMMAND = "semitree:workspace-command";
/** Answers whether an open project took the command. */
export const sendWorkspaceCommand = (c: WorkspaceCommand): boolean => !window.dispatchEvent(new CustomEvent(COMMAND, { detail: c, cancelable: true }));
/** `run` answers false for a command it has no use for. */
export function onWorkspaceCommand(run: (c: WorkspaceCommand) => boolean): () => void {
  const listen = (e: Event) => run((e as CustomEvent<WorkspaceCommand>).detail) && e.preventDefault();
  window.addEventListener(COMMAND, listen);
  return () => window.removeEventListener(COMMAND, listen);
}

/**
 * Keeps what is unsaved in the open project now, before something else changes its files (Git, in the Mac app).
 * Answers whether nothing is left unsaved.
 */
let saveNow: (() => Promise<boolean>) | null = null;
export function onSaveNow(save: () => Promise<boolean>): () => void {
  saveNow = save;
  return () => void (saveNow === save && (saveNow = null));
}
export const saveOpenWork = async (): Promise<boolean> => (saveNow ? saveNow().catch(() => false) : true);

/** The files of the open project as they are in the editor, saved or not. Null where no workspace is open. */
let lister: (() => string[]) | null = null;
export function onListFiles(list: () => string[]): () => void {
  lister = list;
  return () => void (lister === list && (lister = null));
}
export const openProjectFiles = (): string[] | null => lister?.() ?? null;

/** Shows something in the open project's workspace: one of its files, a run's waveform, or one from elsewhere (a VCD's bytes). */
export type Shown = { file: string; line?: number } | { run: string } | { wave: string; bytes: Uint8Array };
let shower: ((what: Shown) => void) | null = null;
export function onShow(show: (what: Shown) => void): () => void {
  shower = show;
  return () => void (shower === show && (shower = null));
}
/** Answers whether a workspace was there to show it. */
export const showInWorkspace = (what: Shown): boolean => (shower ? (shower(what), true) : false);

/** Where open tabs are kept besides this browser: the Mac app's records. */
type OpenTabs = { id: string; open: string[]; active: string | null };
let tabsKeeper: ((tabs: OpenTabs) => void) | null = null;
export const setTabsKeeper = (k: (tabs: OpenTabs) => void) => void (tabsKeeper = k);
export const keepTabs = (tabs: OpenTabs) => tabsKeeper?.(tabs);

/** Work to finish before the application closes a window (it can't ask through beforeunload). */
const beforeClose = new Set<() => Promise<unknown>>();
export function onBeforeClose(finish: () => Promise<unknown>): () => void {
  beforeClose.add(finish);
  return () => void beforeClose.delete(finish);
}
export const finishBeforeClose = () => Promise.all([...beforeClose].map((f) => f().catch(() => {})));
