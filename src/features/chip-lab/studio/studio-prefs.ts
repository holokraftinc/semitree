/**
 * What RTL Studio remembers on this device: editor preferences, the panel layout, and which files were open in each
 * project. Only settings are kept here (localStorage). The learner's code never is: that is in the account, with an
 * unsaved draft in IndexedDB (workspace-storage.ts).
 */
export type StudioTheme = "system" | "light" | "dark";

export interface StudioPrefs {
  fontSize: number;
  tabSize: number;
  indentWith: "spaces" | "tabs";
  wrap: boolean;
  theme: StudioTheme;
  /** Show suggestions while typing (Ctrl+Space always works). */
  suggest: boolean;
  closeBrackets: boolean;
  /** Seconds after the last edit before autosaving. */
  autosaveDelay: number;
}

export interface StudioLayout {
  left: number;
  right: number;
  console: number;
  leftOpen: boolean;
  rightOpen: boolean;
  consoleOpen: boolean;
}

export const FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20, 24];
export const TAB_SIZES = [2, 3, 4, 8];
export const AUTOSAVE_DELAYS = [2, 4, 10, 30];
export const DEFAULT_PREFS: StudioPrefs = { fontSize: 14, tabSize: 4, indentWith: "spaces", wrap: false, theme: "system", suggest: true, closeBrackets: true, autosaveDelay: 4 };
export const DEFAULT_LAYOUT: StudioLayout = { left: 248, right: 288, console: 260, leftOpen: true, rightOpen: true, consoleOpen: true };
export const LIMITS = { left: [180, 480], right: [220, 520], console: [120, 900] } as const;

const PREFS_KEY = "semitree.chip-lab.studio.prefs";
const LAYOUT_KEY = "semitree.chip-lab.studio.layout";
const TABS_KEY = "semitree.chip-lab.studio.tabs";
const PROJECTS_KEPT = 40;

const read = (key: string): Record<string, unknown> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const write = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage blocked: kept for this page only */
  }
};
const oneOf = <T>(v: unknown, list: readonly T[], or: T): T => (list.includes(v as T) ? (v as T) : or);
const flag = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
export const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, Math.round(v)));
const size = (v: unknown, range: readonly [number, number], or: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, range) : or);

/** Checks stored preferences field by field, so an old or damaged value falls back to its default. */
export function parsePrefs(r: Record<string, unknown>): StudioPrefs {
  const d = DEFAULT_PREFS;
  return {
    fontSize: oneOf(r.fontSize, FONT_SIZES, d.fontSize),
    tabSize: oneOf(r.tabSize, TAB_SIZES, d.tabSize),
    indentWith: oneOf(r.indentWith, ["spaces", "tabs"] as const, d.indentWith),
    wrap: flag(r.wrap, d.wrap),
    theme: oneOf(r.theme, ["system", "light", "dark"] as const, d.theme),
    suggest: flag(r.suggest, d.suggest),
    closeBrackets: flag(r.closeBrackets, d.closeBrackets),
    autosaveDelay: oneOf(r.autosaveDelay, AUTOSAVE_DELAYS, d.autosaveDelay),
  };
}
export function parseLayout(r: Record<string, unknown>, or = DEFAULT_LAYOUT): StudioLayout {
  return {
    left: size(r.left, LIMITS.left, or.left),
    right: size(r.right, LIMITS.right, or.right),
    console: size(r.console, LIMITS.console, or.console),
    leftOpen: flag(r.leftOpen, or.leftOpen),
    rightOpen: flag(r.rightOpen, or.rightOpen),
    consoleOpen: flag(r.consoleOpen, or.consoleOpen),
  };
}

export const loadPrefs = () => parsePrefs(read(PREFS_KEY));
export const savePrefs = (p: StudioPrefs) => write(PREFS_KEY, p);
/** On a narrower desktop the right panel starts closed, so the code has room. */
export const loadLayout = (width: number) => parseLayout(read(LAYOUT_KEY), { ...DEFAULT_LAYOUT, rightOpen: width >= 1200 });
export const saveLayout = (l: StudioLayout) => write(LAYOUT_KEY, l);

export interface OpenTabs {
  open: string[];
  active: string | null;
}
/** The files that were open in this project on this device (project = "<user id>:<design id>"). */
export function loadTabs(project: string): OpenTabs | null {
  const v = read(TABS_KEY)[project] as { open?: unknown; active?: unknown } | undefined;
  if (!v || !Array.isArray(v.open)) return null;
  const open = v.open.filter((p): p is string => typeof p === "string");
  return { open, active: typeof v.active === "string" && open.includes(v.active) ? v.active : (open[0] ?? null) };
}
export function saveTabs(project: string, tabs: OpenTabs) {
  const all = read(TABS_KEY);
  delete all[project];
  // Newest last; the oldest projects' tabs are forgotten first.
  const kept = Object.entries(all).slice(-(PROJECTS_KEPT - 1));
  write(TABS_KEY, Object.fromEntries([...kept, [project, tabs]]));
}
