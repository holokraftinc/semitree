"use client";

/**
 * The workspace's left panel: the project's files as a folder tree, each with its language and role, plus the
 * generated results (compile and simulation runs, kept in the account).
 */
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { buildTree, languageOf, roleOf, ROLE_LABEL, type TreeNode } from "./project-files";
import type { RunListRow } from "./run-history";

const LANG_BADGE: Record<string, { text: string; cls: string }> = {
  verilog: { text: "V", cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  systemverilog: { text: "SV", cls: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  vhdl: { text: "VHD", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  markdown: { text: "MD", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  json: { text: "{}", cls: "bg-muted text-muted-foreground" },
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
  paths: string[];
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

export function ProjectExplorer({ paths, folders, active, dirty, problems, runs, onOpen, onNewFile, onNewFolder, onRename, onDelete, onOpenRun, ...tb }: ProjectExplorerProps) {
  const tree = useMemo(() => buildTree(paths, folders), [paths, folders]);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<{ path: string; kind: "file" | "folder" } | null>(null);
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

  const row = (n: TreeNode, depth: number): React.ReactNode => {
    const pad = { paddingLeft: `${0.5 + depth * 0.85}rem` };
    if (n.kind === "folder") {
      const open = !closed.has(n.path);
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
          <span className="truncate">{n.name}</span>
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
    <div className="flex h-full flex-col gap-3" data-testid="project-explorer">
      <div className="flex items-center justify-between gap-1">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Project files</h2>
        <div className="flex gap-1">
          <button type="button" className="rounded px-1.5 py-0.5 text-xs hover:bg-muted" onClick={() => onNewFile(selFolder)} data-testid="explorer-new-file" title="New file">
            + File
          </button>
          <button type="button" className="rounded px-1.5 py-0.5 text-xs hover:bg-muted" onClick={() => onNewFolder(selFolder)} data-testid="explorer-new-folder" title="New folder">
            + Folder
          </button>
        </div>
      </div>
      <ul className="-mx-1 min-h-[6rem] flex-1 overflow-auto" role="tree" aria-label="Project files">
        {tree.length ? tree.map((n) => row(n, 0)) : <li className="px-2 text-sm text-muted-foreground">No files yet.</li>}
      </ul>
      {selected && (
        <div className="flex flex-wrap items-center gap-1 border-t border-border pt-2 text-xs">
          <span className="mr-auto truncate text-muted-foreground" title={selected.path}>
            {selected.path}
          </span>
          <button type="button" className="rounded px-1.5 py-0.5 hover:bg-muted" onClick={() => onRename(selected.path, selected.kind)} data-testid="explorer-rename">
            Rename
          </button>
          <button
            type="button"
            className="rounded px-1.5 py-0.5 text-danger hover:bg-danger/10"
            onClick={() => {
              onDelete(selected.path, selected.kind);
              setSelected(null);
            }}
            data-testid="explorer-delete"
          >
            Delete
          </button>
        </div>
      )}
      <p className="text-[11px] leading-snug text-muted-foreground" data-testid="explorer-counts">
        {(["source", "testbench", "include", "spec"] as const)
          .filter((r) => counts[r])
          .map((r) => `${counts[r]} ${ROLE_LABEL[r].toLowerCase()}${counts[r] === 1 ? "" : "s"}`)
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
          <ul className="space-y-0.5" role="radiogroup" aria-label="Testbench to run">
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
