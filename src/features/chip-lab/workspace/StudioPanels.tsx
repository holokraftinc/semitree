"use client";

/** RTL Studio's side-panel views (search, outline, editor preferences), the panel dividers and the snippet list. */
import { useDeferredValue, useMemo, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { keys, place } from "@/features/chip-lab/platform/words";
import { MAX_HITS, searchProject, type HdlSymbol, type HdlUnit, type ProjectIndex, type SearchHit, type SymbolKind } from "./hdl-index";
import { resolveInclude } from "./project-build";
import { plainSnippet, snippetsFor, snippetText, type HdlSnippet } from "./hdl-snippets";
import { AUTOSAVE_DELAYS, clamp, DEFAULT_PREFERENCES, EDITOR_FONTS, type IndentStyle, FONT_SIZES, TAB_SIZES, type StudioPreferences, type StudioTheme } from "./studio-preferences";
import { useCursor, type CursorStore } from "./studio-cursor";

const field = "w-full rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
/** "<=" stays two characters, as in the editor. */
const code = "font-mono [font-variant-ligatures:none]";
const heading = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

// ---------------------------------------------------------------------------------------------- dividers

/**
 * A divider between two panels: drag it, or focus it and use the arrow keys (Home and End for the limits). While it
 * moves, only the CSS size changes (`onMove`); the choice is stored when it stops (`onDone`).
 */
export function Divider({ axis, label, size, limits, invert, onMove, onDone, onReset, testId }: { axis: "x" | "y"; label: string; size: number; limits: readonly [number, number]; /** The panel is after the divider, so moving forward makes it smaller. */ invert?: boolean; onMove: (px: number) => void; onDone: (px: number) => void; onReset: () => void; testId: string }) {
  const drag = useRef<{ from: number; size: number; now: number } | null>(null);
  const at = (e: React.PointerEvent) => (axis === "x" ? e.clientX : e.clientY);
  const step = (d: number) => {
    const next = clamp(size + d, limits);
    onMove(next);
    onDone(next);
  };
  const end = () => {
    if (!drag.current) return;
    onDone(drag.current.now);
    drag.current = null;
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-valuenow={size}
      aria-valuemin={limits[0]}
      aria-valuemax={limits[1]}
      title={`${label}: drag, or use the arrow keys. Double-click for the usual size.`}
      className={cn("group hidden shrink-0 touch-none items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:flex", axis === "x" ? "w-3 cursor-col-resize" : "h-3 cursor-row-resize")}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus();
        drag.current = { from: at(e), size, now: size };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.now = clamp(d.size + (at(e) - d.from) * (invert ? -1 : 1), limits);
        onMove(d.now);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const back = axis === "x" ? "ArrowLeft" : "ArrowUp";
        const fwd = axis === "x" ? "ArrowRight" : "ArrowDown";
        const s = invert ? -16 : 16;
        if (e.key === back) step(-s);
        else if (e.key === fwd) step(s);
        else if (e.key === "Home") step(-1e5);
        else if (e.key === "End") step(1e5);
        else return;
        e.preventDefault();
      }}
      data-testid={testId}
    >
      <span className={cn("rounded-full bg-border group-hover:bg-ring group-focus-visible:bg-ring", axis === "x" ? "h-10 w-1" : "h-1 w-10")} aria-hidden />
    </div>
  );
}

/** The buttons that switch a side panel between its views. */
export function PanelTabs<T extends string>({ value, options, onChange, label, testId }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string; testId: string }) {
  return (
    <div className="mb-3 flex gap-1 border-b border-border" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          className={cn("-mb-px border-b-2 px-2 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", value === o.id ? "border-brand text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          onClick={() => onChange(o.id)}
          data-testid={`${testId}-${o.id}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- search

/** Places shown instead of a text search: a name's uses, or its several declarations. */
export interface FoundPlaces {
  title: string;
  hits: SearchHit[];
}

export function SearchPanel({ texts, inputRef, query, onQuery, found, onClearFound, onJump }: { texts: Record<string, string>; inputRef: RefObject<HTMLInputElement | null>; query: string; onQuery: (q: string) => void; found: FoundPlaces | null; onClearFound: () => void; onJump: (h: SearchHit) => void }) {
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const q = useDeferredValue(query);
  const result = useMemo(() => (found ? { hits: found.hits, more: false, files: new Set(found.hits.map((h) => h.file)).size } : searchProject(texts, q, { matchCase, wholeWord })), [texts, q, matchCase, wholeWord, found]);
  const groups = useMemo(() => {
    const g = new Map<string, SearchHit[]>();
    for (const h of result.hits) g.set(h.file, [...(g.get(h.file) ?? []), h]);
    return [...g];
  }, [result]);
  const n = result.hits.length;
  return (
    <div className="flex h-full flex-col gap-2" data-testid="studio-search">
      <label className={heading} htmlFor="studio-search-input">
        Search all files
      </label>
      <input id="studio-search-input" ref={inputRef} type="search" className={field} value={query} placeholder="Text to find" spellCheck={false} onChange={(e) => onQuery(e.target.value)} data-testid="studio-search-input" />
      <div className="flex flex-wrap gap-x-3 text-xs">
        <label className="flex items-center gap-1">
          <input type="checkbox" className="accent-[rgb(var(--brand))]" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} data-testid="studio-search-case" />
          Match case
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" className="accent-[rgb(var(--brand))]" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} data-testid="studio-search-word" />
          Whole word
        </label>
      </div>
      {found && (
        <p className="flex items-start justify-between gap-2 rounded bg-muted/60 px-2 py-1 text-xs" data-testid="studio-found">
          <span>{found.title}</span>
          <button type="button" className="underline" onClick={onClearFound}>
            Clear
          </button>
        </p>
      )}
      <p className="text-xs text-muted-foreground" role="status" data-testid="studio-search-count">
        {!found && !q ? "Finds text in every file of the project, unsaved changes included." : n === 0 ? "Nothing found." : `${result.more ? `The first ${MAX_HITS}` : n} place${n === 1 ? "" : "s"} in ${result.files} file${result.files === 1 ? "" : "s"}`}
      </p>
      <div className="-mx-1 min-h-0 flex-1 overflow-auto">
        {groups.map(([file, hits]) => (
          <section key={file} className="mb-2" aria-label={file}>
            <h3 className="truncate px-1 font-mono text-xs font-semibold" title={file}>
              {file} <span className="font-sans font-normal text-muted-foreground">({hits.length})</span>
            </h3>
            <ul>
              {hits.map((h) => (
                <li key={h.at}>
                  <button type="button" className="flex w-full gap-2 rounded px-1 py-0.5 text-left font-mono text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onJump(h)} data-testid="studio-hit" data-path={h.file} data-line={h.line}>
                    <span className="w-8 shrink-0 text-right text-muted-foreground">{h.line}</span>
                    <span className={cn(code, "truncate whitespace-pre")}>
                      {h.preview.slice(0, h.from)}
                      <mark className="rounded bg-warning/30 text-inherit">{h.preview.slice(h.from, h.from + h.length)}</mark>
                      {h.preview.slice(h.from + h.length)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- outline

const GROUPS: { title: string; kinds: SymbolKind[] }[] = [
  { title: "Parameters", kinds: ["parameter", "localparam"] },
  { title: "Ports", kinds: ["port"] },
  { title: "Types", kinds: ["type", "enum value"] },
  { title: "Signals", kinds: ["signal", "genvar"] },
  { title: "Functions and tasks", kinds: ["function", "task"] },
  { title: "Modports", kinds: ["modport"] },
];
const row = "flex w-full items-baseline gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function OutlinePanel({ index, active, onGo, onOpen, onDefinition, onReferences }: { index: ProjectIndex; active: string | null; onGo: (s: { file: string; at: number; name: string }) => void; onOpen: (path: string) => void; onDefinition: () => void; onReferences: () => void }) {
  const f = active ? index.files[active] : undefined;
  const byName = useMemo(() => new Map(index.units.map((u) => [u.name, u])), [index]);
  const symbol = (s: HdlSymbol) => (
    <li key={s.at}>
      <button type="button" className={row} onClick={() => onGo(s)} data-testid="outline-symbol" data-kind={s.kind} data-name={s.name}>
        <span className="font-mono">{s.name}</span>
        <span className="min-w-0 truncate text-muted-foreground">{s.detail}</span>
      </button>
    </li>
  );
  const unit = (u: HdlUnit) => (
    <details key={u.at} open className="border-b border-border pb-2 last:border-0">
      <summary className="cursor-pointer text-sm">
        <span className="text-xs text-muted-foreground">{u.kind}</span>{" "}
        <button type="button" className="font-mono font-semibold hover:underline" onClick={() => onGo(u)} data-testid="outline-unit" data-name={u.name}>
          {u.name}
        </button>
      </summary>
      <div className="mt-1 space-y-1.5 pl-2">
        {GROUPS.map((g) => {
          const list = u.symbols.filter((s) => g.kinds.includes(s.kind));
          return list.length ? (
            <div key={g.title}>
              <h3 className="text-[11px] font-medium text-muted-foreground">{g.title}</h3>
              <ul>{list.map(symbol)}</ul>
            </div>
          ) : null;
        })}
        {u.instances.length > 0 && (
          <div>
            <h3 className="text-[11px] font-medium text-muted-foreground">Instances</h3>
            <ul>
              {u.instances.map((i) => {
                const target = byName.get(i.of);
                return (
                  <li key={i.at} className="flex items-baseline">
                    <button type="button" className={row} onClick={() => onGo(i)} data-testid="outline-instance" data-name={i.name}>
                      <span className="font-mono">{i.name}</span>
                    </button>
                    {target ? (
                      <button type="button" className="shrink-0 px-1 font-mono text-xs text-brand hover:underline" onClick={() => onGo(target)} title={`Open ${i.of} (${target.file}:${target.line})`} data-testid="outline-instance-of">
                        {i.of}
                      </button>
                    ) : (
                      <span className="shrink-0 px-1 text-xs text-warning" title="No file in this project declares it">
                        {i.of}: not in project
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
  return (
    <div className="space-y-3 text-sm" data-testid="studio-outline">
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" disabled={!f} onClick={onDefinition} title="Go to the declaration of the name at the cursor (F12, or Ctrl+click it)" data-testid="studio-definition">
          Go to declaration
        </Button>
        <Button size="sm" variant="outline" disabled={!f} onClick={onReferences} title="List every use of the name at the cursor (Shift+F12)" data-testid="studio-references">
          Find uses
        </Button>
      </div>
      <h2 className={heading}>In this file</h2>
      {!f ? (
        <p className="text-xs text-muted-foreground">{active ? "The outline is for Verilog and SystemVerilog files." : "Open a file to see what it declares."}</p>
      ) : (
        <>
          {f.includes.length > 0 && (
            <ul>
              {f.includes.map((i) => {
                const target = resolveInclude(index.texts, f.path, i.name, index.includeDirs);
                return (
                  <li key={i.at} className="text-xs">
                    <span className="text-muted-foreground">include </span>
                    {target ? (
                      <button type="button" className="font-mono text-brand hover:underline" onClick={() => onOpen(target)} data-testid="outline-include">
                        {i.name}
                      </button>
                    ) : (
                      <span className="font-mono text-warning">{i.name}: not found</span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {f.units.map(unit)}
          {[...f.macros, ...f.loose].length > 0 && <ul>{[...f.macros, ...f.loose].map(symbol)}</ul>}
          {!f.units.length && !f.macros.length && !f.loose.length && !f.includes.length && <p className="text-xs text-muted-foreground">Nothing declared yet. Insert a snippet, or start with a module.</p>}
        </>
      )}
      <h2 className={cn(heading, "border-t border-border pt-3")}>In this project</h2>
      {index.units.length ? (
        <ul data-testid="outline-project">
          {index.units.map((u) => (
            <li key={`${u.file}:${u.at}`}>
              <button type="button" className={row} onClick={() => onGo(u)} title={`${u.file}:${u.line}`} data-testid="outline-project-unit" data-name={u.name}>
                <span className="font-mono">{u.name}</span>
                <span className="min-w-0 truncate text-muted-foreground">
                  {u.kind} · {u.file}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">No modules yet.</p>
      )}
      <p className="text-[11px] leading-snug text-muted-foreground">Found by reading the text. Macros, hierarchical names and names made by generate blocks aren&apos;t followed; Compile has the last word.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- preferences

const SHORTCUTS: [string, string][] = [
  ["Ctrl+S", "save"],
  ["Ctrl+F", "find and replace in this file"],
  ["F3 / Shift+F3", "next / previous match"],
  ["Ctrl+Shift+F", "search all files"],
  ...(place.offline ? ([["Ctrl+P", "Quick Open: any file or project, or file:line"], ["Ctrl+L", "go to a line"], ["Ctrl+W", "close the file"]] as [string, string][]) : []),
  ["F12 / Shift+F12", "go to declaration / find uses"],
  ["Ctrl+Space", "suggestions"],
  ["Alt+click, Ctrl+D", "add a cursor, add the next match"],
  ["Ctrl+/", "comment or uncomment"],
  ["Tab / Shift+Tab", "indent / outdent"],
  ["Shift+Alt+F", "format (indentation only)"],
  ["Alt+PageDown / PageUp", "next / previous file"],
  ["Ctrl+B / Ctrl+Enter", "compile / run testbench"],
  ["F8", "next problem"],
  place.offline ? ["Shift+Alt+M", "let Tab leave the editor"] : ["Ctrl+M", "let Tab leave the editor (Shift+Alt+M on a Mac)"],
];

export function PreferencesPanel({ prefs, onChange, autosave }: { prefs: StudioPreferences; onChange: (p: Partial<StudioPreferences>) => void; autosave: boolean }) {
  const pick = <T extends string | number>(id: string, label: string, value: T, options: [T, string][], set: (v: T) => void) => (
    <div>
      <label htmlFor={id} className="mb-0.5 block text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <select id={id} className={field} value={value} onChange={(e) => set(options.find(([v]) => String(v) === e.target.value)![0])} data-testid={id}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
  const check = (id: string, label: string, value: boolean, set: (v: boolean) => void) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={value} onChange={(e) => set(e.target.checked)} data-testid={id} />
      {label}
    </label>
  );
  const { fontSize, font, tabSize, indent, wordWrap, theme, suggestions, autosaveDelay } = DEFAULT_PREFERENCES;
  return (
    <div className="space-y-3" data-testid="studio-preferences-panel">
      <h2 className={heading}>Editor</h2>
      {pick("pref-font", "Font size", prefs.fontSize, FONT_SIZES.map((n) => [n, `${n} px`]), (v) => onChange({ fontSize: v }))}
      {pick("pref-family", "Font", prefs.font, EDITOR_FONTS, (v) => onChange({ font: v }))}
      {pick<IndentStyle>("pref-indent", "Indent with", prefs.indent, [["auto", "What the file already uses"], ["spaces", "Spaces"], ["tabs", "Tabs"]], (v) => onChange({ indent: v }))}
      {pick("pref-tab", "Tab size (spaces per indent)", prefs.tabSize, TAB_SIZES.map((n) => [n, String(n)]), (v) => onChange({ tabSize: v }))}
      {pick<StudioTheme>("pref-theme", "Editor colours", prefs.theme, [["auto", place.sameColours], ["light", "Light"], ["dark", "Dark"]], (v) => onChange({ theme: v }))}
      {check("pref-wrap", "Wrap long lines", prefs.wordWrap, (v) => onChange({ wordWrap: v }))}
      {check("pref-suggest", "Suggest while typing", prefs.suggestions, (v) => onChange({ suggestions: v }))}
      <h2 className={cn(heading, "border-t border-border pt-3")}>Saving</h2>
      {pick("pref-autosave", "Autosave after no typing for", prefs.autosaveDelay, AUTOSAVE_DELAYS.map((n) => [n, `${n} seconds`]), (v) => onChange({ autosaveDelay: v }))}
      {!autosave && <p className="text-xs text-warning">Autosave is off for now (the Autosave box above the workspace).</p>}
      <Button size="sm" variant="outline" onClick={() => onChange({ fontSize, font, tabSize, indent, wordWrap, theme, suggestions, autosaveDelay })} data-testid="pref-reset">
        Use the defaults
      </Button>
      <p className="text-[11px] leading-snug text-muted-foreground">Kept {place.draftsIn}. They never change your files.</p>
      <h2 className={cn(heading, "border-t border-border pt-3")}>Keyboard</h2>
      <dl className="space-y-1 text-xs">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k}>
            <dt className="font-mono font-semibold">{keys(k)}</dt>
            <dd className="text-muted-foreground">{v}</dd>
          </div>
        ))}
      </dl>
      {!place.offline && <p className="text-[11px] text-muted-foreground">On a Mac, use Cmd for Ctrl.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------- small pieces

/** Line, column and selection in the status bar. */
export function CursorText({ store }: { store: CursorStore }) {
  const c = useCursor(store);
  return (
    <span data-testid="ws-cursor">
      Ln {c.line}, Col {c.col}
      {c.cursors > 1 ? ` · ${c.cursors} cursors` : c.selected ? ` · ${c.selected.toLocaleString()} selected` : ""} · {c.lines.toLocaleString()} lines
    </span>
  );
}

export function FileSize({ store }: { store: CursorStore }) {
  const c = useCursor(store);
  return (
    <>
      {c.lines.toLocaleString()} lines · {c.chars.toLocaleString()} characters
    </>
  );
}

export function SnippetList({ sv, onPick }: { sv: boolean; onPick: (s: HdlSnippet) => void }) {
  return (
    <ul className="max-h-[60vh] space-y-2 overflow-auto" data-testid="ws-snippet-list">
      {snippetsFor(sv).map((s) => (
        <li key={s.id}>
          <button type="button" className="w-full rounded-md border border-border p-2 text-left hover:border-ring hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onPick(s)} data-testid="ws-snippet" data-id={s.id}>
            <span className="text-sm font-medium">{s.title}</span>
            {s.place === "item" && <span className="ml-2 text-xs text-muted-foreground">goes inside a module</span>}
            <pre className={cn(code, "mt-1 max-h-24 overflow-hidden text-[11px] leading-snug text-muted-foreground")}>{plainSnippet(snippetText(s, sv)!)}</pre>
          </button>
        </li>
      ))}
    </ul>
  );
}
