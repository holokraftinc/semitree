"use client";

/**
 * The workspace's left panel: the project's files as a folder tree, each with its language and role, plus the
 * generated results (compile and simulation runs, kept in the account).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { buildTree, isHdl, isHeader, languageOf, roleOf, ROLE_LABEL, type TreeNode } from "./project-files";
import type { RunListRow } from "./run-history";

const LANG_BADGE: Record<string, { text: string; cls: string }> = {
  verilog: { text: "V", cls: "bg-info/10 text-info" },
  systemverilog: { text: "SV", cls: "bg-[rgb(var(--code-number)/0.12)] text-[rgb(var(--code-number))]" },
  vhdl: { text: "VHD", cls: "bg-warning/10 text-warning" },
  markdown: { text: "MD", cls: "bg-success/10 text-success" },
  json: { text: "{}", cls: "bg-muted text-muted-foreground" },
  tcl: { text: "TCL", cls: "bg-warning/10 text-warning" },
  text: { text: "TXT", cls: "bg-muted text-muted-foreground" },
};

/** "V", "SV", "VH" or "SVH" (headers get an H) and its colour. */
export function fileBadge(path: string) {
  const lang = languageOf(path);
  const b = LANG_BADGE[lang] ?? LANG_BADGE.text;
  const header = /\.(vh|svh)$/i.test(path);
  return { text: header ? `${b.text}H` : b.text, cls: b.cls };
}

const when = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

export interface ProjectExplorerProps {
  projectName: string;
  paths: string[];
  /** Every folder, including those that exist only because a file is in them. */
  folders: string[];
  active: string | null;
  dirty: Set<string>;
  /** Files with compile errors / warnings, for a mark in the tree. */
  problems: Record<string, "error" | "warning">;
  runs: RunListRow[] | null;
  onOpen: (path: string) => void;
  onNewFile: (folder: string) => void;
  onNewFolder: (parent: string) => void;
  onRename: (path: string, kind: "file" | "folder") => void;
  onDelete: (path: string, kind: "file" | "folder") => void;
  /** Upload files or a ZIP into a folder ("" = no folder chosen). */
  onUpload: (folder: string) => void;
  /** New files from a starter template. */
  onAddTemplate: (folder: string) => void;
  onMove: (path: string, kind: "file" | "folder") => void;
  onDuplicate: (path: string) => void;
  onDownload: (path: string, kind: "file" | "folder") => void;
  /** Checks the account for a newer copy of the project. */
  onRefresh: () => void;
  /** Source files left out of Compile and Run. */
  excluded: string[];
  onToggleExcluded: (path: string) => void;
  onOpenRun: (run: RunListRow) => void;
  /** Phase 2: the testbenches section. */
  testbenches: string[];
  selectedTestbench: string | undefined;
  running: boolean;
  onSelectTestbench: (path: string) => void;
  onRunTestbench: (path: string) => void;
  onNewTestbench: () => void;
  onTestbenchHistory: (path: string) => void;
}

const small = "rounded px-1.5 py-0.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function ProjectExplorer({ projectName, paths, folders, active, dirty, problems, runs, onOpen, onNewFile, onNewFolder, onRename, onDelete, onUpload, onAddTemplate, onMove, onDuplicate, onDownload, onRefresh, excluded, onToggleExcluded, onOpenRun, ...tb }: ProjectExplorerProps) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const found = useMemo(() => (q ? paths.filter((p) => p.toLowerCase().includes(q)) : paths), [paths, q]);
  const tree = useMemo(() => buildTree(found, q ? [] : folders), [found, folders, q]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [picked, setSelected] = useState<{ path: string; kind: "file" | "folder" } | null>(null);
  // A selection whose file or folder has since been renamed, moved or deleted counts as none.
  const selected = picked && (picked.kind === "file" ? paths.includes(picked.path) : folders.includes(picked.path)) ? picked : null;
  // A file that was just added, moved or opened is never hidden in a closed folder.
  const seen = useRef(new Set(paths));
  useEffect(() => {
    const show = paths.filter((p) => !seen.current.has(p));
    seen.current = new Set(paths);
    if (active) show.push(active);
    setClosed((s) => {
      const n = new Set([...s].filter((d) => !show.some((p) => p.startsWith(`${d}/`))));
      return n.size === s.size ? s : n;
    });
  }, [paths, active]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const p of paths) {
      const r = roleOf(p);
      if (r !== "config") c[r] = (c[r] ?? 0) + 1;
    }
    return c;
  }, [paths]);

  const toggle = (p: string) =>
    setClosed((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  const selFolder = selected?.kind === "folder" ? selected.path : selected ? (selected.path.includes("/") ? selected.path.slice(0, selected.path.lastIndexOf("/")) : "") : "";

  /** Arrow keys move through the tree; Left and Right close and open a folder; F2 renames, Delete asks to delete. */
  const onTreeKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const at = items.indexOf(e.target as HTMLButtonElement);
    if (at < 0) return;
    const now = items[at];
    const path = now.dataset.path;
    const kind = now.dataset.testid === "explorer-folder" ? "folder" : "file";
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (step !== undefined) items[Math.min(items.length - 1, Math.max(0, step))].focus();
    else if (e.key === "ArrowRight" && kind === "folder" && path && closed.has(path)) toggle(path);
    else if (e.key === "ArrowLeft" && path) {
      if (kind === "folder" && !closed.has(path)) toggle(path);
      else items.find((b) => b.dataset.testid === "explorer-folder" && b.dataset.path === path.slice(0, path.lastIndexOf("/")))?.focus();
    } else if (e.key === "F2" && path) onRename(path, kind);
    else if (e.key === "Delete" && path) onDelete(path, kind);
    else return;
    e.preventDefault();
  };

  const row = (n: TreeNode, depth: number): React.ReactNode => {
    const pad = { paddingLeft: `${0.5 + depth * 0.85}rem` };
    if (n.kind === "folder") {
      const open = !!q || !closed.has(n.path);
      const isSel = selected?.path === n.path && selected.kind === "folder";
      return (
        <li key={`d:${n.path}`}>
          <button
            type="button"
            className={cn("flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-sm hover:bg-muted/60", isSel && "bg-muted")}
            style={pad}
            onClick={() => {
              toggle(n.path);
              setSelected({ path: n.path, kind: "folder" });
            }}
            aria-expanded={open}
            data-testid="explorer-folder"
            data-path={n.path}
          >
            <span aria-hidden className="w-3 text-xs text-muted-foreground">
              {open ? "▾" : "▸"}
            </span>
            <span className="truncate font-medium">{n.name}</span>
          </button>
          {open && n.children.length > 0 && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
        </li>
      );
    }
    const b = fileBadge(n.path);
    const isActive = active === n.path;
    const prob = problems[n.path];
    return (
      <li key={`f:${n.path}`}>
        <button
          type="button"
          className={cn(
            "flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-sm hover:bg-muted/60",
            isActive && "bg-brand/10 font-medium text-foreground",
            selected?.path === n.path && !isActive && "bg-muted",
          )}
          style={pad}
          onClick={() => {
            setSelected({ path: n.path, kind: "file" });
            onOpen(n.path);
          }}
          title={`${n.path} · ${ROLE_LABEL[roleOf(n.path)]}`}
          data-testid="explorer-file"
          data-path={n.path}
          aria-current={isActive ? "true" : undefined}
        >
          <span className={cn("inline-flex h-4 min-w-[1.75rem] items-center justify-center rounded px-1 font-mono text-[10px] font-semibold", b.cls)}>{b.text}</span>
          <span className={cn("truncate", excluded.includes(n.path) && "text-muted-foreground line-through")}>{n.name}</span>
          {excluded.includes(n.path) && <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">left out</span>}
          {roleOf(n.path) === "testbench" && <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">TB</span>}
          <span className="ml-auto flex shrink-0 items-center gap-1">
            {prob && <span aria-label={prob === "error" ? "has errors" : "has warnings"} className={cn("h-2 w-2 rounded-full", prob === "error" ? "bg-danger" : "bg-warning")} />}
            {dirty.has(n.path) && (
              <span aria-label="unsaved" title="Unsaved changes" className="text-xs text-brand" data-testid="explorer-dirty">
                ●
              </span>
            )}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="flex min-h-full flex-col gap-3" data-testid="project-explorer">
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Project files</h2>
          <div className="flex text-xs">
            <button
              type="button"
              className={small}
              onClick={() => setClosed(closed.size ? new Set() : new Set(folders))}
              disabled={!folders.length}
              data-testid="explorer-toggle-all"
              title={closed.size ? "Open every folder" : "Close every folder"}
              aria-label={closed.size ? "Open every folder" : "Close every folder"}
            >
              {closed.size ? "⊞" : "⊟"}
            </button>
            <button type="button" className={small} onClick={onRefresh} data-testid="explorer-refresh" title="Check your account for a newer copy" aria-label="Refresh">
              ↻
            </button>
          </div>
        </div>
        <div className="-mx-1 flex flex-wrap text-xs">
          <button type="button" className={small} onClick={() => onNewFile(selFolder)} data-testid="explorer-new-file" title="New file">
            + File
          </button>
          <button type="button" className={small} onClick={() => onNewFolder(selFolder)} data-testid="explorer-new-folder" title="New folder">
            + Folder
          </button>
          <button type="button" className={small} onClick={() => onUpload(selFolder)} data-testid="explorer-upload" title="Upload files or a ZIP">
            ↑ Upload
          </button>
          <button type="button" className={small} onClick={() => onAddTemplate(selFolder)} data-testid="explorer-template" title="New files from a starter template">
            + Template
          </button>
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a file"
          aria-label="Find a file by name"
          className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-ring"
          data-testid="explorer-search"
        />
      </div>
      <div className="-mx-1 max-h-[60vh] min-h-[11rem] flex-1 overflow-auto" onKeyDown={onTreeKey}>
        <button
          type="button"
          className={cn("flex w-full items-center gap-1.5 rounded px-2 py-1 text-left text-sm font-semibold hover:bg-muted/60", !selected && "bg-muted/60")}
          onClick={() => setSelected(null)}
          title="Project root: new files and uploads go here unless a folder is selected"
          data-testid="explorer-root"
        >
          <span className="truncate">{projectName}</span>
        </button>
        <ul aria-label="Project files">{tree.length ? tree.map((n) => row(n, 0)) : <li className="px-2 text-sm text-muted-foreground">{q ? "No file matches." : "No files yet."}</li>}</ul>
      </div>
      {selected && (
        <div className="space-y-1 border-t border-border pt-2 text-xs" data-testid="explorer-actions">
          <p className="truncate text-muted-foreground" title={selected.path}>
            {selected.path}
          </p>
          <div className="-mx-1 flex flex-wrap">
            <button type="button" className={small} onClick={() => onRename(selected.path, selected.kind)} data-testid="explorer-rename">
              Rename
            </button>
            <button type="button" className={small} onClick={() => onMove(selected.path, selected.kind)} data-testid="explorer-move">
              Move
            </button>
            {selected.kind === "file" && (
              <button type="button" className={small} onClick={() => onDuplicate(selected.path)} data-testid="explorer-duplicate">
                Duplicate
              </button>
            )}
            <button type="button" className={small} onClick={() => onDownload(selected.path, selected.kind)} data-testid="explorer-download" title={selected.kind === "folder" ? "Download this folder as a ZIP" : "Download this file"}>
              Download
            </button>
            {selected.kind === "file" && isHdl(selected.path) && !isHeader(selected.path) && roleOf(selected.path) === "source" && (
              <button type="button" className={small} onClick={() => onToggleExcluded(selected.path)} data-testid="explorer-exclude" title="Whether Compile and Run testbench use this file">
                {excluded.includes(selected.path) ? "Use in compile" : "Leave out of compile"}
              </button>
            )}
            <button type="button" className={cn(small, "text-danger hover:bg-danger/10")} onClick={() => onDelete(selected.path, selected.kind)} data-testid="explorer-delete">
              Delete
            </button>
          </div>
        </div>
      )}
      <p className="text-[11px] leading-snug text-muted-foreground" data-testid="explorer-counts">
        {(["source", "testbench", "include", "spec", "other"] as const)
          .filter((r) => counts[r])
          .map((r) => (r === "other" ? `${counts[r]} other` : `${counts[r]} ${ROLE_LABEL[r].toLowerCase()}${counts[r] === 1 ? "" : "s"}`))
          .join(" · ") || "Empty project"}
      </p>
      <div className="border-t border-border pt-2" data-testid="testbench-panel">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Testbenches</h2>
          <button type="button" className="rounded px-1.5 py-0.5 text-xs hover:bg-muted" onClick={tb.onNewTestbench} data-testid="tb-new" title="New testbench for the design top">
            + Testbench
          </button>
        </div>
        {tb.testbenches.length === 0 ? (
          <p className="text-xs text-muted-foreground">No testbench yet. A file whose name ends in _tb (or starts with tb_) is a testbench.</p>
        ) : (
          <ul className="space-y-0.5" aria-label="Testbench to run">
            {tb.testbenches.map((p) => {
              const last = runs?.find((r) => r.kind === "simulate" && r.testbench === p);
              const sel = tb.selectedTestbench === p;
              return (
                <li key={p} className={cn("flex items-center gap-1 rounded px-1 py-0.5 text-xs", sel && "bg-brand/10")} data-testid="tb-row" data-path={p} data-selected={sel ? "true" : "false"}>
                  <input type="radio" name="ws-testbench" className="accent-[rgb(var(--brand))]" checked={sel} onChange={() => tb.onSelectTestbench(p)} aria-label={`Use ${p}`} data-testid="tb-select" />
                  <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => onOpen(p)} title={`Open ${p}`}>
                    {p}
                  </button>
                  {last && (
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", runDot(last))} title={`Last run: ${runLabel(last)}`} data-testid="tb-last" data-verdict={last.verdict ?? last.status} />
                  )}
                  <button type="button" className="shrink-0 rounded px-1 hover:bg-muted" onClick={() => tb.onTestbenchHistory(p)} title="This testbench's runs" data-testid="tb-history">
                    Runs
                  </button>
                  <button type="button" disabled={tb.running} className="shrink-0 rounded px-1 font-semibold text-brand hover:bg-muted disabled:opacity-40" onClick={() => tb.onRunTestbench(p)} title={`Run ${p}`} data-testid="tb-run">
                    ▶ Run
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="border-t border-border pt-2">
        <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Generated results</h2>
        {runs === null ? (
          <p className="text-xs text-muted-foreground">Loading…</p>
        ) : runs.length === 0 ? (
          <p className="text-xs text-muted-foreground">Compile or run a testbench: each run&apos;s log is kept here.</p>
        ) : (
          <ul className="max-h-40 space-y-0.5 overflow-auto" data-testid="explorer-runs">
            {runs.slice(0, 12).map((r) => (
              <li key={r.id}>
                <button type="button" className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs hover:bg-muted/60" onClick={() => onOpenRun(r)} data-testid="explorer-run">
                  <span className={cn("h-2 w-2 shrink-0 rounded-full", runDot(r))} aria-hidden />
                  <span className="truncate">
                    {r.kind === "compile" ? "Compile" : "Simulation"} · {runLabel(r)}
                  </span>
                  <span className="ml-auto shrink-0 text-muted-foreground">{when(r.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function runLabel(r: Pick<RunListRow, "kind" | "status" | "verdict">): string {
  if (r.kind === "simulate" && (r.status === "completed" || r.status === "limit") && r.verdict) return `${r.status === "limit" ? "limit · " : ""}${r.verdict}`;
  return RUN_STATUS_TEXT[r.status] ?? r.status;
}

export const RUN_STATUS_TEXT: Record<string, string> = {
  success: "compiled",
  "preprocess-error": "preprocessor error",
  "syntax-error": "syntax error",
  "elaboration-error": "elaboration error",
  failed: "failed",
  unsupported: "not supported",
  rejected: "not run",
  cancelled: "cancelled",
  timeout: "time limit",
  crashed: "engine stopped",
  completed: "completed",
  limit: "stopped by a limit",
  "compile-failed": "didn't compile",
};

function runDot(r: Pick<RunListRow, "kind" | "status" | "verdict">): string {
  if (r.status === "success" || (r.kind === "simulate" && r.verdict === "PASS")) return "bg-success";
  if (r.kind === "simulate" && r.verdict === "INCOMPLETE" && (r.status === "completed" || r.status === "limit")) return "bg-warning";
  if (r.status === "cancelled") return "bg-muted-foreground";
  return "bg-danger";
}
