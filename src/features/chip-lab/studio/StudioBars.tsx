"use client";

import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import type { StudioPrefs } from "./studio-prefs";

// ---------------------------------------------------------------------------------------------- cursor

export interface CursorInfo {
  line: number;
  col: number;
  lines: number;
  /** Characters selected, and how many cursors there are. */
  selected: number;
  cursors: number;
}

/** The cursor position lives outside the workspace's state, so moving it or typing re-renders the status bar only. */
export function createCursorStore() {
  let now: CursorInfo = { line: 1, col: 1, lines: 1, selected: 0, cursors: 1 };
  const listeners = new Set<() => void>();
  return {
    get: () => now,
    set(next: CursorInfo) {
      if ((Object.keys(next) as (keyof CursorInfo)[]).every((k) => next[k] === now[k])) return;
      now = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}
export type CursorStore = ReturnType<typeof createCursorStore>;

export function CursorText({ store }: { store: CursorStore }) {
  const c = useSyncExternalStore(store.subscribe, store.get, store.get);
  return (
    <span data-testid="studio-cursor">
      Ln {c.line}, Col {c.col}
      {c.cursors > 1 ? ` · ${c.cursors} cursors` : c.selected ? ` · ${c.selected.toLocaleString()} selected` : ""} · {c.lines.toLocaleString()} lines
    </span>
  );
}

export const indentText = (p: StudioPrefs) => `${p.indentWith === "tabs" ? "Tabs" : "Spaces"}: ${p.tabSize}`;

// ---------------------------------------------------------------------------------------------- toolbar

export type TopState = "compiled" | "stale" | "missing" | "found" | "none";
const TOP_TEXT: Record<TopState, string> = {
  compiled: "compiled",
  stale: "changed since it compiled",
  missing: "not found",
  found: "not compiled yet",
  none: "",
};

export interface StudioToolbarProps {
  projectName: string;
  saveLabel: string;
  saveTone: "ok" | "warn" | "bad";
  saveKind: string;
  saveFailed: boolean;
  canSave: boolean;
  onSave: () => void;
  active: string | null;
  modeLabel: string | null;
  top: { name?: string; auto: boolean; state: TopState };
  onTop: () => void;
  running: boolean;
  onCompile: () => void;
  onSimulate: () => void;
  onStop: () => void;
  git: React.ReactNode;
  filesOpen: boolean;
  onFiles: () => void;
  consoleOpen: boolean;
  onConsole: () => void;
  settingsOpen: boolean;
  onSettings: () => void;
  prefsOpen: boolean;
  onPrefs: () => void;
  full: boolean;
  onFull: () => void;
  onQuickOpen: () => void;
  mod: string;
}

const tone = { ok: "text-muted-foreground", warn: "text-warning", bad: "text-danger" } as const;

export function StudioToolbar(p: StudioToolbarProps) {
  const toggle = (on: boolean, text: string, title: string, onClick: () => void, testId: string) => (
    <button type="button" aria-expanded={on} title={title} onClick={onClick} className={cn("rounded px-2 py-1 text-xs font-medium", on ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground")} data-testid={testId}>
      {text}
    </button>
  );
  return (
    <header className="border-b border-border bg-card" data-testid="studio-toolbar" data-studio-pane="toolbar">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
        <div className="min-w-0 leading-tight">
          <p className="text-[11px] font-medium text-brand">Semitree Chip Lab · RTL Studio</p>
          <p className="max-w-[16rem] truncate text-sm font-semibold" title={p.projectName} data-testid="studio-project-name">
            {p.projectName}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={p.onSave} disabled={!p.canSave} data-testid="ws-save" title={`Save to your account (${p.mod}+S)`}>
          Save
        </Button>
        <span className={cn("min-w-0 text-xs", tone[p.saveTone])} data-testid="ws-save-status" data-kind={p.saveKind} data-failed={p.saveFailed ? "true" : undefined} role="status">
          {p.saveLabel}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <div className="hidden items-center gap-1.5 md:flex">
            {p.running ? (
              <Button size="sm" variant="danger" onClick={p.onStop} data-testid="ws-stop">
                Stop
              </Button>
            ) : null}
            <Button size="sm" disabled={p.running} onClick={p.onCompile} data-testid="ws-compile" title={`Compile the project (${p.mod}+B)`}>
              Compile
            </Button>
            <Button size="sm" variant="outline" disabled={p.running} onClick={p.onSimulate} data-testid="ws-simulate" title={`Compile and run the testbench (${p.mod}+Enter)`}>
              Run testbench
            </Button>
          </div>
          {p.git}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-muted/30 px-3 py-1 text-xs">
        <span className="min-w-0 max-w-full truncate font-mono" title={p.active ?? undefined} data-testid="studio-active-file">
          {p.active ?? "No file open"}
        </span>
        {p.modeLabel && (
          <span className="rounded bg-muted px-1.5 py-0.5 font-medium" data-testid="studio-mode">
            {p.modeLabel}
          </span>
        )}
        <button type="button" className="min-w-0 truncate rounded px-1.5 py-0.5 hover:bg-muted" onClick={p.onTop} title="Show the top module and what is below it" data-testid="studio-top" data-state={p.top.state}>
          <span className="text-muted-foreground">Top: </span>
          {p.top.name ? (
            <>
              <span className="font-mono font-medium">{p.top.name}</span>{" "}
              <span className={p.top.state === "missing" ? "text-danger" : p.top.state === "compiled" ? "text-success" : "text-muted-foreground"}>
                {p.top.auto ? "automatic, " : ""}
                {TOP_TEXT[p.top.state]}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">none found yet</span>
          )}
        </button>
        <div className="ml-auto flex flex-wrap items-center gap-0.5" role="group" aria-label="Panels">
          <button type="button" className="rounded px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground" onClick={p.onQuickOpen} title={`Go to a file or module (${p.mod}+P)`} data-testid="studio-quick">
            Go to…
          </button>
          {toggle(p.filesOpen, "Files", "Show or hide the project files", p.onFiles, "ws-toggle-files")}
          {toggle(p.consoleOpen, "Console", "Show or hide the console", p.onConsole, "studio-toggle-console")}
          {toggle(p.settingsOpen, "Project settings", "Show or hide the project's settings", p.onSettings, "ws-toggle-settings")}
          {toggle(p.prefsOpen, "Preferences", "Editor preferences and keyboard shortcuts", p.onPrefs, "studio-toggle-prefs")}
          <button type="button" aria-pressed={p.full} className="rounded px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground" onClick={p.onFull} data-testid="studio-full">
            {p.full ? "Exit full window" : "Full window"}
          </button>
        </div>
      </div>
    </header>
  );
}
