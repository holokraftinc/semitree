/**
 * RTL Studio's workspace preferences: how the editor looks and behaves and how the panels are sized. They belong to
 * the person at this browser, not to a project, so they are kept in this browser's local storage and never saved with a
 * design. Which files were open is remembered the same way (paths only, never file contents: unsaved text is in the
 * browser draft, and the account holds the saved copy).
 */
import { keepTabs } from "../platform/device";

export type StudioTheme = "auto" | "light" | "dark";
export type LeftView = "files" | "search";
export type RightView = "project" | "outline" | "editor";

export interface StudioPreferences {
  fontSize: number;
  tabSize: number;
  wordWrap: boolean;
  theme: StudioTheme;
  suggestions: boolean;
  /** Seconds without typing before an autosave. */
  autosaveDelay: number;
  leftOpen: boolean;
  rightOpen: boolean;
  consoleOpen: boolean;
  /** Pixels. */
  leftWidth: number;
  rightWidth: number;
  consoleHeight: number;
}

export const FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20, 24];
export const TAB_SIZES = [2, 3, 4, 8];
export const AUTOSAVE_DELAYS = [2, 4, 10, 30];
export const PANEL_LIMITS = { left: [180, 480], right: [220, 520], console: [96, 640] } as const;

export const DEFAULT_PREFERENCES: StudioPreferences = {
  fontSize: 14,
  tabSize: 4,
  wordWrap: false,
  theme: "auto",
  suggestions: true,
  autosaveDelay: 4,
  leftOpen: true,
  rightOpen: true,
  consoleOpen: true,
  leftWidth: 240,
  rightWidth: 272,
  consoleHeight: 240,
};

const KEY = "semitree.chip-lab.studio";
const TABS_KEY = "semitree.chip-lab.studio-tabs";
/** Projects whose open files are remembered. */
const TABS_KEPT = 30;

export const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, Math.round(n)));

/** Stored preferences with anything missing or out of range replaced by its default. */
export function readPreferences(raw: string | null): StudioPreferences {
  const d = DEFAULT_PREFERENCES;
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(raw ?? "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) o = v as Record<string, unknown>;
  } catch {
    /* unreadable: defaults */
  }
  const oneOf = <T>(v: unknown, list: readonly T[], or: T) => (list.includes(v as T) ? (v as T) : or);
  const bool = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
  const size = (v: unknown, lim: readonly [number, number], or: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, lim) : or);
  return {
    fontSize: oneOf(o.fontSize, FONT_SIZES, d.fontSize),
    tabSize: oneOf(o.tabSize, TAB_SIZES, d.tabSize),
    wordWrap: bool(o.wordWrap, d.wordWrap),
    theme: oneOf<StudioTheme>(o.theme, ["auto", "light", "dark"], d.theme),
    suggestions: bool(o.suggestions, d.suggestions),
    autosaveDelay: oneOf(o.autosaveDelay, AUTOSAVE_DELAYS, d.autosaveDelay),
    leftOpen: bool(o.leftOpen, d.leftOpen),
    rightOpen: bool(o.rightOpen, d.rightOpen),
    consoleOpen: bool(o.consoleOpen, d.consoleOpen),
    leftWidth: size(o.leftWidth, PANEL_LIMITS.left, d.leftWidth),
    rightWidth: size(o.rightWidth, PANEL_LIMITS.right, d.rightWidth),
    consoleHeight: size(o.consoleHeight, PANEL_LIMITS.console, d.consoleHeight),
  };
}

export function loadPreferences(): StudioPreferences {
  try {
    return readPreferences(localStorage.getItem(KEY));
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(p: StudioPreferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
}

export interface OpenTabs {
  id: string;
  open: string[];
  active: string | null;
}

export function readTabs(raw: string | null): OpenTabs[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(v)) return [];
    return v.flatMap((x): OpenTabs[] => {
      const o = x as Partial<OpenTabs> | null;
      if (!o || typeof o.id !== "string" || !Array.isArray(o.open)) return [];
      return [{ id: o.id, open: o.open.filter((p): p is string => typeof p === "string"), active: typeof o.active === "string" ? o.active : null }];
    });
  } catch {
    return [];
  }
}

/** The files that were open in a project the last time, or null. */
export function loadOpenTabs(designId: string): OpenTabs | null {
  try {
    return readTabs(localStorage.getItem(TABS_KEY)).find((t) => t.id === designId) ?? null;
  } catch {
    return null;
  }
}

export function saveOpenTabs(tabs: OpenTabs): void {
  keepTabs(tabs);
  try {
    const rest = readTabs(localStorage.getItem(TABS_KEY)).filter((t) => t.id !== tabs.id);
    localStorage.setItem(TABS_KEY, JSON.stringify([tabs, ...rest].slice(0, TABS_KEPT)));
  } catch {
    /* storage blocked: tabs aren't remembered */
  }
}
