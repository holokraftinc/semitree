"use client";

/**
 * RTL Studio's header: which project and file this is, whether it is saved, the language mode and top module, and the
 * actions that apply to the whole project. Compile and Run testbench use Chip Lab's existing engines.
 */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { keys } from "@/features/chip-lab/platform/words";
import type { RightView, StudioPreferences } from "./studio-preferences";

export type TopState = { name: string | null; kind: "none" | "missing" | "unchecked" | "stale" | "compiled" };
const TOP_TEXT: Record<TopState["kind"], string> = {
  none: "no module yet",
  missing: "not found",
  unchecked: "not compiled yet",
  stale: "changed since it compiled",
  compiled: "compiled",
};

export interface StudioToolbarProps {
  projectName: string;
  /** RTL Studio or Simulation Studio. */
  switcher: ReactNode;
  /** Save button and status, and source control: built by the workspace, which owns that state. */
  save: ReactNode;
  git: ReactNode;
  activePath: string | null;
  mode: string | null;
  top: TopState;
  running: boolean;
  onCompile: () => void;
  onSimulate: () => void;
  onStop: () => void;
  prefs: StudioPreferences;
  onPrefs: (patch: Partial<StudioPreferences>) => void;
  rightView: RightView;
  onRightView: (v: RightView) => void;
  full: boolean;
  onFull: () => void;
  /** Below the desktop layout, the panels open one at a time. */
  small: ReactNode;
}

const icon = "inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-muted aria-pressed:text-foreground";

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
const FRAME = "M2 3h12v10H2z";
const GEAR = "M8 5.6a2.4 2.4 0 1 0 0 4.8a2.4 2.4 0 0 0 0-4.8M8 1.8v1.9M8 12.3v1.9M1.8 8h1.9M12.3 8h1.9M3.6 3.6l1.4 1.4M11 11l1.4 1.4M12.4 3.6L11 5M5 11l-1.4 1.4";
const SLIDERS = "M3 4.5h6M12 4.5h1M9 3v3M3 8h1M7 8h6M4 6.5v3M3 11.5h6M12 11.5h1M9 10v3";

export function StudioToolbar(p: StudioToolbarProps) {
  const settings = p.prefs.rightOpen && p.rightView === "project";
  const editor = p.prefs.rightOpen && p.rightView === "editor";
  return (
    <header className="rounded-xl border border-border bg-card shadow-card" aria-label="RTL Studio" data-testid="studio-toolbar">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
        <div className="min-w-0 leading-tight">
          <p className="text-[11px] font-semibold text-brand">Semitree Chip Lab · RTL Studio</p>
          <p className="max-w-[16rem] truncate text-sm font-semibold" title={p.projectName} data-testid="studio-project">
            {p.projectName}
          </p>
        </div>
        {p.switcher}
        <div className="flex min-w-0 flex-wrap items-center gap-2">{p.save}</div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {p.git}
          <div className="hidden items-center gap-1.5 lg:flex">
            <Button size="sm" disabled={p.running} onClick={p.onCompile} data-testid="ws-compile" title={keys("Compile the project (Ctrl+B)")}>
              Compile
            </Button>
            <Button size="sm" variant="outline" disabled={p.running} onClick={p.onSimulate} data-testid="ws-simulate" title={keys("Compile and run the testbench (Ctrl+Enter)")}>
              Run testbench
            </Button>
            {p.running && (
              <Button size="sm" variant="danger" onClick={p.onStop} data-testid="ws-stop">
                Stop
              </Button>
            )}
          </div>
          {p.small}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-1 text-xs">
        <span className="min-w-0 truncate">
          <span className="text-muted-foreground">File </span>
          <span className="font-mono" data-testid="studio-file">
            {p.activePath ?? "none open"}
          </span>
        </span>
        <span>
          <span className="text-muted-foreground">Language mode </span>
          <span className="font-medium" data-testid="studio-mode">
            {p.mode ?? "–"}
          </span>
        </span>
        <span data-testid="studio-top" data-state={p.top.kind}>
          <span className="text-muted-foreground">Top module </span>
          {p.top.name && <span className="font-mono">{p.top.name} </span>}
          <span className={cn(p.top.kind === "compiled" ? "text-success" : p.top.kind === "missing" ? "text-danger" : "text-muted-foreground")}>{p.top.name ? `(${TOP_TEXT[p.top.kind]})` : TOP_TEXT[p.top.kind]}</span>
        </span>
        <div className="ml-auto hidden items-center gap-0.5 lg:flex" role="group" aria-label="Panels and settings">
          <button type="button" className={icon} aria-pressed={p.prefs.leftOpen} onClick={() => p.onPrefs({ leftOpen: !p.prefs.leftOpen })} title="Project explorer: show or hide" aria-label="Project explorer" data-testid="studio-toggle-left">
            <Icon d={`${FRAME}M6 3v10`} />
          </button>
          <button type="button" className={icon} aria-pressed={p.prefs.consoleOpen} onClick={() => p.onPrefs({ consoleOpen: !p.prefs.consoleOpen })} title="Engineering console: show or hide" aria-label="Engineering console" data-testid="studio-toggle-console">
            <Icon d={`${FRAME}M2 9.5h12`} />
          </button>
          <button type="button" className={icon} aria-pressed={p.prefs.rightOpen} onClick={() => p.onPrefs({ rightOpen: !p.prefs.rightOpen })} title="Details panel: show or hide" aria-label="Details panel" data-testid="studio-toggle-right">
            <Icon d={`${FRAME}M10 3v10`} />
          </button>
          <span className="mx-1 h-4 w-px bg-border" aria-hidden />
          <button type="button" className={icon} aria-pressed={settings} onClick={() => p.onRightView("project")} title="Project settings" aria-label="Project settings" data-testid="studio-project-settings">
            <Icon d={GEAR} />
          </button>
          <button type="button" className={icon} aria-pressed={editor} onClick={() => p.onRightView("editor")} title="Workspace preferences: font, tabs, theme, autosave" aria-label="Workspace preferences" data-testid="studio-preferences">
            <Icon d={SLIDERS} />
          </button>
          <button type="button" className={icon} aria-pressed={p.full} onClick={p.onFull} title={p.full ? "Leave full window" : "Fill the window"} aria-label="Fill the window" data-testid="studio-full">
            <Icon d={p.full ? "M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" : "M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4"} />
          </button>
        </div>
      </div>
    </header>
  );
}
