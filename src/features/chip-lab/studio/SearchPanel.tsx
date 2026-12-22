"use client";

import { useDeferredValue, useEffect, useMemo, useRef } from "react";
import { cn } from "@/lib/utils/cn";
import { baseName, folderOf } from "../workspace/project-files";
import { searchProject, type SearchHit, type SearchOptions } from "./navigation";

/** Uses of a name, or its possible declarations, shown in place of a text search. */
export interface PlaceList {
  title: string;
  hits: SearchHit[];
  note?: string;
}

const LIMIT = 500;
const toggle = "rounded border px-1.5 py-0.5 text-[11px] font-medium";

/** Search across every file of the project (unsaved edits included), and the lists that navigation makes. */
export function SearchPanel({
  files,
  query,
  onQuery,
  options,
  onOptions,
  places,
  onClearPlaces,
  onJump,
  focusTick,
}: {
  files: Record<string, string>;
  query: string;
  onQuery: (q: string) => void;
  options: SearchOptions;
  onOptions: (o: SearchOptions) => void;
  places: PlaceList | null;
  onClearPlaces: () => void;
  onJump: (hit: SearchHit) => void;
  /** Changes when the search box should take the focus. */
  focusTick: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!focusTick) return;
    input.current?.focus();
    input.current?.select();
  }, [focusTick]);
  const q = useDeferredValue(query);
  const found = useMemo(() => (places ? null : searchProject(files, q, options, LIMIT)), [places, files, q, options]);
  const hits = useMemo(() => places?.hits ?? found?.hits ?? [], [places, found]);
  const groups = useMemo(() => {
    const m = new Map<string, SearchHit[]>();
    for (const h of hits) m.set(h.path, [...(m.get(h.path) ?? []), h]);
    return [...m];
  }, [hits]);
  const count = `${hits.length} result${hits.length === 1 ? "" : "s"} in ${groups.length} file${groups.length === 1 ? "" : "s"}`;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2" data-testid="studio-search">
      <div className="space-y-1.5">
        <input
          ref={input}
          type="search"
          value={query}
          onChange={(e) => {
            onClearPlaces();
            onQuery(e.target.value);
          }}
          placeholder="Search in all files"
          aria-label="Search in all files"
          spellCheck={false}
          className="w-full rounded-md border border-border bg-background px-2 py-1 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring"
          data-testid="studio-search-input"
        />
        <div className="flex gap-1">
          {(
            [
              ["matchCase", "Match case"],
              ["wholeWord", "Whole word"],
            ] as const
          ).map(([k, text]) => (
            <button
              key={k}
              type="button"
              aria-pressed={options[k]}
              className={cn(toggle, options[k] ? "border-brand bg-brand/10 text-foreground" : "border-border text-muted-foreground hover:text-foreground")}
              onClick={() => onOptions({ ...options, [k]: !options[k] })}
              data-testid={`studio-search-${k}`}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      {places && (
        <div className="flex items-start gap-2 text-xs">
          <h3 className="min-w-0 flex-1 break-words font-semibold" data-testid="studio-places-title">
            {places.title}
          </h3>
          <button type="button" className="rounded px-1.5 py-0.5 hover:bg-muted" onClick={onClearPlaces}>
            Clear
          </button>
        </div>
      )}
      {(places || q) && (
        <p className="text-[11px] text-muted-foreground" role="status" data-testid="studio-search-count">
          {hits.length ? count : "No results."}
          {found?.more && ` Only the first ${LIMIT} are shown.`}
          {places?.note && ` ${places.note}`}
        </p>
      )}
      {!places && !q && <p className="text-xs text-muted-foreground">Finds text in every file of the project, including changes you haven&apos;t saved yet.</p>}
      <div className="-mx-1 min-h-0 flex-1 overflow-auto">
        {groups.map(([path, list]) => (
          <section key={path} className="mb-2">
            <h3 className="sticky top-0 truncate bg-card px-1 py-0.5 text-xs font-semibold" title={path}>
              {baseName(path)} <span className="font-normal text-muted-foreground">{folderOf(path)}</span>
            </h3>
            <ul>
              {list.map((h) => (
                <li key={h.at}>
                  <button type="button" className="flex w-full gap-2 rounded px-1 py-0.5 text-left font-mono text-[11px] hover:bg-muted" onClick={() => onJump(h)} data-testid="studio-search-hit" data-path={h.path} data-line={h.line}>
                    <span className="w-8 shrink-0 text-right text-muted-foreground">{h.line}</span>
                    <span className="min-w-0 truncate whitespace-pre">
                      {h.text.slice(0, h.from)}
                      <mark className="rounded-sm bg-warning/25 text-foreground">{h.text.slice(h.from, h.to)}</mark>
                      {h.text.slice(h.to)}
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
