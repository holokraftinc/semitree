"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DesignList, designHref } from "@/features/chip-lab/projects/DesignList";
import type { DesignListRow } from "@/features/chip-lab/projects/DesignRepository";
import { saveOpenTabs } from "@/features/chip-lab/workspace/studio-preferences";
import { cn } from "@/lib/utils/cn";
import { callAccount, failureMessage, syncText } from "../lib/account";
import { call, goTo, messageOf } from "../lib/bridge";
import type { LocalRow } from "../lib/local-store";
import { CloudProjects } from "./CloudProjects";
import { useDesktop } from "./Shell";

type View = "recent" | "pinned" | "all" | "local" | "folder" | "imported" | "modified" | "cloud" | "archived";
const VIEWS: { id: View; label: string; empty: string; has: (r: LocalRow) => boolean }[] = [
  { id: "recent", label: "Recent", empty: "No projects yet. Make a new one, start from a template, or drop a folder of Verilog files on this window.", has: (r) => !r.archived_at },
  { id: "pinned", label: "Pinned", empty: "Pin a project to keep it here.", has: (r) => !!r.pinned_at && !r.archived_at },
  { id: "all", label: "All", empty: "No projects yet.", has: (r) => !r.archived_at },
  { id: "local", label: "In Chip Lab", empty: "Projects made here or imported as a copy show here.", has: (r) => !r.folder && !r.archived_at },
  { id: "folder", label: "In their own folder", empty: "Folders and files opened in place show here.", has: (r) => !!r.folder && !r.archived_at },
  { id: "imported", label: "Imported", empty: "Projects copied in from a folder or a ZIP show here.", has: (r) => r.origin === "import" && !r.archived_at },
  { id: "modified", label: "Recently modified", empty: "No projects yet.", has: (r) => !r.archived_at },
  { id: "cloud", label: "In your account", empty: "", has: () => false },
  { id: "archived", label: "Archived", empty: "Archived projects are kept here, out of the way.", has: (r) => !!r.archived_at },
];
const RECENT = 8;

/** The projects on this Mac, by kind, with a search over all of them. */
export function Library({ start = "recent", onChanged }: { start?: View; onChanged?: () => void }) {
  const { projects, loadError, reload, sync, account } = useDesktop();
  const [view, setView] = useState<View>(start);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const changed = () => {
    reload();
    onChanged?.();
  };
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!projects) return [];
    if (q) return projects.filter((r) => [r.name, r.description, r.folder ?? "", r.top_module ?? ""].some((t) => t.toLowerCase().includes(q)));
    const found = projects.filter(VIEWS.find((v) => v.id === view)!.has);
    if (view === "recent") return [...found].sort((a, b) => Number(!!b.pinned_at) - Number(!!a.pinned_at)).slice(0, RECENT);
    return view === "modified" ? [...found].sort((a, b) => b.updated_at.localeCompare(a.updated_at)) : found;
  }, [projects, query, view]);
  const act = (work: Promise<unknown>) => void work.then(changed, (e) => setError(messageOf(e)));
  const local = (r: DesignListRow) => r as LocalRow;

  return (
    <div className="space-y-3">
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search projects by name, description, folder or top module"
        aria-label="Search projects"
        data-testid="library-search"
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {!query.trim() && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Which projects">
          {VIEWS.map((v) => {
            const n = projects?.filter(v.has).length ?? 0;
            return (
              <button
                key={v.id}
                type="button"
                aria-pressed={view === v.id}
                onClick={() => setView(v.id)}
                data-testid={`library-${v.id}`}
                className={cn("rounded-full border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", view === v.id ? "border-brand bg-brand/10 font-medium text-brand" : "border-border hover:bg-muted")}
              >
                {v.label}
                {!["recent", "all", "modified", "cloud"].includes(v.id) && n > 0 && <span className="ml-1 text-muted-foreground">{n}</span>}
              </button>
            );
          })}
        </div>
      )}
      {(loadError || error) && <Alert variant="danger">{loadError ?? error}</Alert>}
      {view === "cloud" && !query.trim() ? (
        <CloudProjects signedOutText />
      ) : projects === null ? (
        <p className="text-sm text-muted-foreground">Loading your projects…</p>
      ) : rows.length === 0 ? (
        !loadError && (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground" data-testid="recent-empty">
            {query.trim() ? <>No project matches &ldquo;{query}&rdquo;.</> : VIEWS.find((v) => v.id === view)!.empty}
          </p>
        )
      ) : (
        <DesignList
          rows={rows}
          search={false}
          onChanged={changed}
          about={(row) => {
            const r = local(row);
            return (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                {r.pinned_at && <Badge>Pinned</Badge>}
                {r.archived_at && <Badge>Archived</Badge>}
                {account?.account && !sync[r.id] && <Badge>On this Mac only</Badge>}
                {sync[r.id]?.keepOffline && <Badge>Always kept here</Badge>}
                {sync[r.id] && (
                  <span data-testid="sync-badge" data-status={sync[r.id].paused ? "paused" : sync[r.id].status}>
                    <Badge>{syncText(sync[r.id], account?.state === "online")}</Badge>
                  </span>
                )}
                {r.origin === "import" && <Badge>Imported copy</Badge>}
                <span>{r.file_count === 1 ? "1 file" : `${r.file_count} files`}</span>
                {r.folder && (
                  <span className="min-w-0 truncate" title={r.folder}>
                    · {r.single_files ? "file in" : "in place,"} {r.folder}
                  </span>
                )}
              </div>
            );
          }}
          actions={(row) => {
            const r = local(row);
            return (
              <>
                {!r.archived_at && (
                  <Button size="sm" variant="ghost" onClick={() => act(call("mark_project", { id: r.id, mark: "pinned", on: !r.pinned_at }))} data-testid="design-pin">
                    {r.pinned_at ? "Unpin" : "Pin"}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => act(call("mark_project", { id: r.id, mark: "archived", on: !r.archived_at }))} data-testid="design-archive">
                  {r.archived_at ? "Take out of archive" : "Archive"}
                </Button>
                {account?.account && (!sync[r.id] || sync[r.id].paused) && (
                  <Button size="sm" variant="ghost" title="Keeps this project in your Semitree account too, and the same on every device" onClick={() => act(callAccount("sync_link", { id: r.id }).then((a) => a.failure && Promise.reject(new Error(failureMessage(a.failure)))))} data-testid="design-sync">
                    Turn on Sync
                  </Button>
                )}
                <ExportButton id={r.id} />
                <Button size="sm" variant="ghost" onClick={() => act(call("show_project", { id: r.id }))} data-testid="design-reveal">
                  Show in Finder
                </Button>
              </>
            );
          }}
        />
      )}
    </div>
  );
}

function ExportButton({ id }: { id: string }) {
  const { exportProject } = useDesktop();
  return (
    <Button size="sm" variant="ghost" onClick={() => exportProject(id)} data-testid="design-export-row">
      Export
    </Button>
  );
}

interface RecentFile {
  project: string;
  project_name: string;
  path: string;
  opened_at: string;
}

/** The files worked on last, across projects. */
export function RecentFiles() {
  const { projects } = useDesktop();
  const [files, setFiles] = useState<RecentFile[]>([]);
  useEffect(() => void call<RecentFile[]>("recent_files").then(setFiles, () => {}), [projects]);
  if (!files.length) return null;
  const open = async (f: RecentFile) => {
    const tabs = (await call<{ tabs: { open: string[] } | null } | null>("get_project", { id: f.project }).catch(() => null))?.tabs?.open ?? [];
    saveOpenTabs({ id: f.project, open: tabs.includes(f.path) ? tabs : [...tabs, f.path], active: f.path });
    goTo(designHref(f.project));
  };
  return (
    <section aria-labelledby="recent-files-title">
      <h2 id="recent-files-title" className="mb-3 text-lg font-semibold tracking-tight">
        Recent files
      </h2>
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2" data-testid="recent-files">
        {files.slice(0, 8).map((f) => (
          <li key={`${f.project}/${f.path}`}>
            <button type="button" onClick={() => void open(f)} className="flex w-full items-baseline justify-between gap-3 rounded-md px-2 py-1 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="recent-file">
              <span className="truncate font-mono text-xs">{f.path}</span>
              <span className="shrink-0 truncate text-xs text-muted-foreground">{f.project_name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
