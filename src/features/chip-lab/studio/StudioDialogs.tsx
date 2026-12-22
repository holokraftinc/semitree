"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { Dialog } from "../projects/Dialog";
import { TEMPLATES } from "../templates/template-registry";
import { baseName, freePath, isHdl } from "../workspace/project-files";
import { fileBadge } from "../workspace/ProjectExplorer";
import { snippetsFor, snippetText, type HdlSnippet } from "./hdl-snippets";
import { indexOf } from "./navigation";

const field = "w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm";

interface Target {
  path: string;
  name: string;
  detail: string;
  at: number;
  end: number;
  file: boolean;
}

/** Ctrl+P: type part of a name, press Enter. Lists every file, then every module, package and interface. */
export function QuickOpen({ open, onClose, files, onGo }: { open: boolean; onClose: () => void; files: Record<string, string>; onGo: (path: string, at: number | null, end: number) => void }) {
  return (
    <Dialog open={open} onClose={onClose} title="Go to a file or module" testId="studio-quick-open">
      <QuickOpenList files={files} onGo={onGo} />
    </Dialog>
  );
}
function QuickOpenList({ files, onGo }: { files: Record<string, string>; onGo: (path: string, at: number | null, end: number) => void }) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const all = useMemo(() => {
    const paths = Object.keys(files).sort();
    const out: Target[] = paths.map((p) => ({ path: p, name: baseName(p), detail: p, at: 0, end: 0, file: true }));
    for (const p of paths.filter(isHdl)) for (const u of indexOf(p, files[p]).units) out.push({ path: p, name: u.name, detail: `${u.kind} in ${p}`, at: u.at, end: u.at + u.name.length, file: false });
    return out;
  }, [files]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const list = all.filter((t) => words.every((w) => `${t.name} ${t.detail}`.toLowerCase().includes(w))).slice(0, 50);
  const pick = Math.min(at, list.length - 1);
  const go = (t: Target | undefined) => t && onGo(t.path, t.file ? null : t.at, t.end);
  return (
    <div className="space-y-2">
      <input
        autoFocus
        className={cn(field, "font-mono")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (list.length) setAt((pick + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length);
          } else if (e.key === "Enter") {
            e.preventDefault();
            go(list[pick]);
          }
        }}
        role="combobox"
        aria-expanded="true"
        aria-controls="studio-quick-list"
        aria-activedescendant={list.length ? `studio-quick-${pick}` : undefined}
        aria-label="File or module name"
        placeholder="alu"
        spellCheck={false}
        data-testid="studio-quick-input"
      />
      <ul id="studio-quick-list" role="listbox" aria-label="Files and modules" className="max-h-72 overflow-auto">
        {list.map((t, i) => (
          <li key={`${t.path}:${t.at}:${t.file}`} id={`studio-quick-${i}`} role="option" aria-selected={i === pick} className={cn("flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted", i === pick && "bg-brand/10")} onClick={() => go(t)} data-testid="studio-quick-item">
            <span className={cn("shrink-0 rounded px-1 font-mono text-[10px] font-semibold", fileBadge(t.path).cls)}>{fileBadge(t.path).text}</span>
            <span className="shrink-0 font-medium">{t.name}</span>
            <span className="truncate text-xs text-muted-foreground">{t.detail}</span>
          </li>
        ))}
        {!list.length && <li className="px-2 py-1 text-sm text-muted-foreground">Nothing matches.</li>}
      </ul>
    </div>
  );
}

/** The snippets for the open file's language, each with its text. */
export function SnippetDialog({ open, onClose, lang, onInsert }: { open: boolean; onClose: () => void; lang: "verilog" | "systemverilog"; onInsert: (s: HdlSnippet) => void }) {
  const list = snippetsFor(lang);
  const [id, setId] = useState("");
  const chosen = list.find((s) => s.id === id) ?? list[0];
  return (
    <Dialog open={open} onClose={onClose} title={`Insert a ${lang === "verilog" ? "Verilog" : "SystemVerilog"} snippet`} wide testId="studio-snippets">
      <div className="grid gap-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
        <ul className="max-h-80 overflow-auto" aria-label="Snippets">
          {list.map((s) => (
            <li key={s.id}>
              <button type="button" aria-pressed={s === chosen} className={cn("w-full rounded px-2 py-1 text-left text-sm hover:bg-muted", s === chosen && "bg-brand/10 font-medium")} onClick={() => setId(s.id)} data-testid="studio-snippet" data-snippet={s.id}>
                {s.title}
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0 space-y-3">
          <pre className="max-h-64 overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs leading-relaxed" data-testid="studio-snippet-text">
            {snippetText(chosen.body)}
          </pre>
          <p className="text-xs text-muted-foreground">
            {chosen.place === "file" ? (chosen.label === "ports" ? "Goes inside a module's port list." : "Goes at the top level of a file.") : "Goes inside a module."} Press Tab to move through the names to fill in. You can also type <span className="font-mono">{chosen.label}</span> in the editor.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => onInsert(chosen)} data-testid="studio-snippet-insert">
              Insert
            </Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** New project files from a starter template. The template itself is only read. */
export function TemplateFilesDialog({ open, onClose, paths, folders, folder, onAdd }: { open: boolean; onClose: () => void; paths: string[]; folders: string[]; folder: string; onAdd: (files: Record<string, string>) => string | null }) {
  return (
    <Dialog open={open} onClose={onClose} title="Add files from a starter template" testId="studio-templates">
      <TemplateFilesForm paths={paths} folders={folders} folder={folder} onClose={onClose} onAdd={onAdd} />
    </Dialog>
  );
}
function TemplateFilesForm({ paths, folders, folder, onClose, onAdd }: { paths: string[]; folders: string[]; folder: string; onClose: () => void; onAdd: (files: Record<string, string>) => string | null }) {
  const [id, setId] = useState(TEMPLATES[0].id);
  const [to, setTo] = useState(folder);
  const [bench, setBench] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const t = TEMPLATES.find((x) => x.id === id)!;
  const free = (name: string, text: string): [string, string] => {
    const p = to ? `${to}/${name}` : name;
    const taken = [...paths, ...folders];
    return [taken.some((x) => x.toLowerCase() === p.toLowerCase()) ? freePath(p, taken) : p, text];
  };
  const files = Object.fromEntries([free(`${t.top}.v`, t.design), ...(bench ? [free(`${t.top}_tb.v`, t.testbench)] : [])]);
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(onAdd(files));
      }}
    >
      <label className="block text-sm">
        <span className="mb-1 block text-xs font-medium text-muted-foreground">Template</span>
        <select autoFocus className={field} value={id} onChange={(e) => setId(e.target.value)} data-testid="studio-template-pick">
          {TEMPLATES.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">{t.summary}</p>
      <label className="block text-sm">
        <span className="mb-1 block text-xs font-medium text-muted-foreground">In folder</span>
        <select className={field} value={to} onChange={(e) => setTo(e.target.value)} data-testid="studio-template-folder">
          <option value="">(project root)</option>
          {folders.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={bench} onChange={(e) => setBench(e.target.checked)} data-testid="studio-template-bench" />
        Add its testbench too
      </label>
      <p className="text-xs">
        Adds <span className="font-mono">{Object.keys(files).join(", ")}</span>. The template itself never changes.
      </p>
      {error && (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" data-testid="studio-template-add">
          Add
        </Button>
      </div>
    </form>
  );
}
