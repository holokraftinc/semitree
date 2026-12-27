import { invoke, isTauri, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";

/** Calls one of the app's own commands (desktop/src-tauri/src/commands.rs). Rejects with the message to show. */
export async function call<T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  // Also true for `next dev` in a browser, where there is no Mac behind the page.
  if (!isTauri()) throw new Error("This page works only inside the Semitree Chip Lab app.");
  try {
    return await invoke<T>(command, args, options);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the app tells its pages: menu commands, a drop on the window, and that the window is about to close. */
export type AppEvent =
  | "settings"
  | "new-project"
  | "open-files"
  | "open-folder"
  | "import-folder"
  | "import-zip"
  | "clone"
  | "git"
  | "activity"
  | "save"
  | "export"
  | "home"
  | "projects"
  | "rtl-studio"
  | "simulation-studio"
  | "reload"
  | "compile"
  | "simulate"
  | "licences"
  | "show-in-finder"
  | "sign-in"
  | "account"
  | "dropped"
  /** The open project's files, its repository or its folder changed on the disk. */
  | "files-changed"
  | "git-changed"
  | "folder-changed"
  /** How a project stands with the account changed (src-tauri/src/sync). */
  | "sync"
  | "sync-centre"
  | "sync-all"
  /** The check of the app's own parts is done (src-tauri/src/offline.rs). */
  | "offline-checked"
  /** Something about updates of the app changed (src-tauri/src/updates.rs). */
  | "updates"
  | "check-updates"
  | "quick-open"
  | "runs"
  | "help"
  | "report-problem"
  | "find"
  | "replace"
  | "find-in-project"
  | "go-line"
  | "next-problem"
  | "declaration"
  | "next-tab"
  | "prev-tab"
  | "close-tab"
  | "project-settings"
  | "closing";

export function onAppEvent(run: (e: AppEvent) => void): () => void {
  const listen = (e: Event) => run((e as CustomEvent<AppEvent>).detail);
  window.addEventListener("semitree:app", listen);
  return () => window.removeEventListener("semitree:app", listen);
}

export interface Opened {
  project: string | null;
  skipped: string[];
  archive: boolean;
}

/** What the check of everything Chip Lab needs without the internet found. */
export interface OfflineState {
  ready: boolean;
  rows: { id: string; label: string; ok: boolean; detail: string }[];
  versions: Record<string, string>;
  at: string;
  system: string;
  ms: number;
}

export interface AppInfo {
  version: string;
  build: string;
  channel: string;
  system: string;
  data: string | null;
}

/**
 * Follows a link the way a click does, so an open project with unsaved work saves it (or asks) first. Always a fresh
 * page: a project's id is read once.
 */
export function goTo(href: string): void {
  const a = document.createElement("a");
  a.href = href;
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  // The workspace clicks the same link again after saving, so it stays until the page goes.
}
