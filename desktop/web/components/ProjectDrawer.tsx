"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { showInWorkspace } from "@/features/chip-lab/platform/device";
import { cn } from "@/lib/utils/cn";
import { call, messageOf, onAppEvent } from "../lib/bridge";
import { GitPanel } from "./GitPanel";
import { size } from "./ImportPreview";
import { RunsPanel } from "./RunsPanel";
import { SyncPanel } from "./SyncPanel";

export type DrawerPart = "account" | "runs" | "git" | "files" | "activity";
const PARTS: { id: DrawerPart; label: string }[] = [
  { id: "account", label: "Sync" },
  { id: "runs", label: "Runs" },
  { id: "git", label: "Git" },
  { id: "files", label: "Files" },
  { id: "activity", label: "Activity" },
];

/** Beside an open project: its repository, the files the editor doesn't hold, and what happened to it. */
export function ProjectDrawer({ id, part, onPart, onClose }: { id: string; part: DrawerPart; onPart: (p: DrawerPart) => void; onClose: () => void }) {
  return (
    <aside aria-label="Project" className="flex w-[23rem] shrink-0 flex-col border-l border-border bg-card" data-testid="project-drawer">
      <div className="flex items-center gap-1 border-b border-border p-2" role="tablist">
        {PARTS.map((p) => (
          <button key={p.id} type="button" role="tab" aria-selected={p.id === part} onClick={() => onPart(p.id)} data-testid={`drawer-${p.id}`} className={cn("rounded-md px-2.5 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", p.id === part ? "bg-brand/10 font-medium text-brand" : "hover:bg-muted")}>
            {p.label}
          </button>
        ))}
        <button type="button" onClick={onClose} aria-label="Close" className="ml-auto rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">{part === "account" ? <SyncPanel id={id} /> : part === "runs" ? <RunsPanel id={id} /> : part === "git" ? <GitPanel id={id} /> : part === "files" ? <OtherFiles id={id} /> : <Activity id={id} />}</div>
    </aside>
  );
}

/** Reads again when the project's folder changes. */
function useFolder<T>(id: string, command: string): { data: T | null; error: string | null } {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const read = useCallback(() => void call<T>(command, { id }).then((data) => setState({ data, error: null }), (e) => setState({ data: null, error: messageOf(e) })), [command, id]);
  useEffect(() => {
    read();
    return onAppEvent((e) => (e === "files-changed" || e === "folder-changed" || e === "sync") && read());
  }, [read]);
  return state;
}

function OtherFiles({ id }: { id: string }) {
  const { data, error } = useFolder<{ path: string; bytes: number }[]>(id, "other_files");
  const [shown, setShown] = useState<{ path: string; text: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const open = async (path: string) => {
    setProblem(null);
    if (/\.fst$/i.test(path)) return setProblem("Chip Lab can't read FST waveforms. Most simulators can also write VCD, which opens here.");
    try {
      if (/\.vcd$/i.test(path)) {
        // Its bytes go to the waveform worker as they are: a long simulation's file is far larger than any text here.
        const bytes = new Uint8Array(await call<ArrayBuffer>("read_wave_file", { id, path }));
        if (showInWorkspace({ wave: path, bytes })) return;
      }
      const text = await call<string | null>("read_other_file", { id, path });
      if (text === null) return setProblem(`${path} isn't text, so it can't be shown here. Show it in Finder to open it with another app.`);
      setShown({ path, text });
    } catch (e) {
      setProblem(messageOf(e));
    }
  };
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted-foreground">Files in the project&apos;s folder that the editor doesn&apos;t hold. Text can be read here, and a VCD opens as a waveform. A tool&apos;s output folders are not listed.</p>
      {(error || problem) && <p className="text-warning">{error ?? problem}</p>}
      {data?.length === 0 && <p className="text-muted-foreground">There are none.</p>}
      <ul data-testid="other-files">
        {data?.slice(0, 500).map((f) => (
          <li key={f.path}>
            <button type="button" onClick={() => void open(f.path)} className="flex w-full items-baseline justify-between gap-2 rounded px-1 py-0.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="other-file">
              <span className="break-all font-mono text-xs">{f.path}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{size(f.bytes)}</span>
            </button>
          </li>
        ))}
      </ul>
      <Button size="sm" variant="outline" onClick={() => void call("show_project", { id }).catch((e) => setProblem(messageOf(e)))}>
        Show in Finder
      </Button>
      <Dialog open={!!shown} onClose={() => setShown(null)} title={shown?.path ?? ""} wide testId="other-file-text">
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 font-mono text-xs">{shown?.text.slice(0, 500_000)}</pre>
        {shown && shown.text.length > 500_000 && <p className="mt-2 text-sm text-muted-foreground">Only the beginning is shown.</p>}
      </Dialog>
    </div>
  );
}

interface Entry {
  at: string;
  kind: "file" | "project";
  change: string;
  what: string;
  previous: string | null;
  source: string | null;
  commit: string | null;
}
const BY: Record<string, string> = { app: "in Chip Lab", outside: "by another app", restore: "by restoring a version", git: "by Git", cloud: "on another device" };
const DONE: Record<string, string> = {
  created: "Project created",
  imported: "Imported",
  duplicated: "Made as a copy",
  "opened-in-place": "Opened in place",
  moved: "The folder moved",
  renamed: "Project renamed, from",
  exported: "Exported to",
  archived: "Archived",
  unarchived: "Taken out of the archive",
  "to-trash": "Moved to the trash",
  "from-trash": "Restored from the trash",
  "git-started": "Git repository started",
  committed: "Committed",
  switched: "Switched to branch",
  merged: "Merged",
  "sync-on": "Sync turned on",
  "sync-off": "Sync paused",
  "from-account": "Copied from your Semitree account",
};

function Activity({ id }: { id: string }) {
  const { data, error } = useFolder<Entry[]>(id, "project_activity");
  if (error) return <p className="text-sm text-warning">{error}</p>;
  return (
    <ol className="space-y-2 text-sm" data-testid="activity">
      {data?.map((e, i) => (
        <li key={i} data-testid="activity-row" data-source={e.source ?? "project"} data-change={e.change}>
          {e.kind === "file" ? (
            <span className="break-words">
              <span className="font-mono text-xs">{e.previous ? `${e.previous} → ${e.what}` : e.what}</span> {e.source === "import" ? "there from the start" : `${e.change} ${BY[e.source ?? "app"] ?? ""}`}
              {e.commit && <span className="text-muted-foreground">, in commit {e.commit.slice(0, 7)}</span>}
            </span>
          ) : (
            <span className="break-words">
              {DONE[e.change] ?? e.change} {e.what}
            </span>
          )}
          <span className="block text-xs text-muted-foreground">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span>
        </li>
      ))}
    </ol>
  );
}
