"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { openProjectFiles, showInWorkspace } from "@/features/chip-lab/platform/device";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import { saveOpenTabs, loadOpenTabs } from "@/features/chip-lab/workspace/studio-preferences";
import { cn } from "@/lib/utils/cn";
import { call, goTo } from "../lib/bridge";
import { pick, readQuery, type Target } from "../lib/quick-open";
import { useDesktop } from "./Shell";

interface Recent {
  project: string;
  project_name: string;
  path: string;
}
const KIND = { file: "", recent: "Recent file", project: "Project" };

/** ⌘P: any file of the open project, a recent file of another one, or a project, by a few letters of its name. */
export function QuickOpen({ openId, onClose }: { openId: string | null; onClose: () => void }) {
  const { projects } = useDesktop();
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const [recent, setRecent] = useState<Recent[]>([]);
  // As it is when it opens: the files can't change while it is in front.
  const [files] = useState(() => openProjectFiles() ?? []);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  useEffect(() => {
    dialog.current?.showModal();
    void call<Recent[]>("recent_files").then(setRecent, () => {});
  }, []);
  const { text, line } = readQuery(typed);
  const targets = useMemo<Target[]>(
    () => [
      ...files.map((name): Target => ({ kind: "file", name, project: openId ?? "" })),
      ...recent.filter((r) => r.project !== openId).map((r): Target => ({ kind: "recent", name: r.path, project: r.project, about: r.project_name })),
      ...(projects ?? []).filter((p) => p.id !== openId).map((p): Target => ({ kind: "project", name: p.name, project: p.id })),
    ],
    [files, recent, projects, openId],
  );
  const found = useMemo(() => pick(targets, text), [targets, text]);
  const active = Math.min(at, found.length - 1);
  useEffect(() => list.current?.children[active]?.scrollIntoView({ block: "nearest" }), [active]);

  const go = (t: Target | undefined) => {
    const here = !text && line ? loadOpenTabs(openId ?? "")?.active : null;
    onClose();
    if (here) return void showInWorkspace({ file: here, line: line! });
    if (!t) return;
    if (t.kind === "file") return void showInWorkspace({ file: t.name, line: line ?? undefined });
    if (t.kind === "recent") {
      // The project comes up with its files as they were, and this one in front.
      const tabs = loadOpenTabs(t.project);
      saveOpenTabs({ id: t.project, open: [...new Set([...(tabs?.open ?? []), t.name])], active: t.name });
    }
    goTo(designHref(t.project));
  };
  return (
    <dialog ref={dialog} onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()} aria-label="Quick Open" data-testid="quick-open" className="m-0 mx-auto mt-[12vh] w-full max-w-xl rounded-xl border border-border bg-card p-2 text-foreground shadow-xl backdrop:bg-black/30">
      <input
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the dialog is only this field
        autoFocus
        type="text"
        role="combobox"
        aria-expanded
        aria-controls={`${id}-list`}
        aria-activedescendant={found.length ? `${id}-${active}` : undefined}
        aria-label="File or project"
        placeholder={files.length ? "File, file:line, or project" : "Project or recent file"}
        spellCheck={false}
        autoComplete="off"
        value={typed}
        onChange={(e) => (setTyped(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
          if (step) {
            e.preventDefault();
            setAt(Math.max(0, Math.min(found.length - 1, active + step)));
          } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            go(found[active]);
          }
        }}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid="quick-open-input"
      />
      <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Results" className="mt-2 max-h-[50vh] overflow-y-auto text-sm">
        {found.map((t, i) => (
          // The keyboard is handled by the field above, which keeps the focus.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <li key={`${t.kind}-${t.project}-${t.name}`} id={`${id}-${i}`} role="option" aria-selected={i === active} onClick={() => go(t)} className={cn("flex cursor-pointer items-baseline justify-between gap-3 rounded px-2 py-1", i === active ? "bg-brand/10 text-brand" : "hover:bg-muted")} data-testid="quick-open-result" data-name={t.name}>
            <span className={cn("break-all", t.kind !== "project" && "font-mono text-xs")}>{t.name}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{t.about ? `${KIND[t.kind]}, ${t.about}` : KIND[t.kind]}</span>
          </li>
        ))}
      </ul>
      {!found.length && <p className="px-2 py-1 text-sm text-muted-foreground">{!text && line ? `Press Enter to go to line ${line}.` : "Nothing has that name."}</p>}
    </dialog>
  );
}
