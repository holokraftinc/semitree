"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils/cn";
import { isHdl } from "../workspace/project-files";
import type { HdlSymbol, HdlUnit, SymbolKind } from "./hdl-index";
import { findUnits, indexOf, parametersOf, portsOf, topSymbols } from "./navigation";

type Jump = (path: string, at: number, end: number) => void;
const row = "flex w-full items-baseline gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-muted";
const heading = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
const GROUPS: [string, SymbolKind[]][] = [
  ["Parameters", ["parameter", "localparam"]],
  ["Ports", ["port"]],
  ["Types", ["typedef", "enum value"]],
  ["Signals", ["signal", "genvar"]],
  ["Functions and tasks", ["function", "task"]],
  ["Modports", ["modport"]],
  ["Named blocks", ["block"]],
];
const MAX_NODES = 200;

/** The project as the text describes it: the hierarchy below the top module, and what the open file declares. */
export function OutlinePanel({ files, active, top, onJump }: { files: Record<string, string>; active: string | null; top?: string; onJump: Jump }) {
  const index = active && isHdl(active) ? indexOf(active, files[active] ?? "") : null;
  const topUnits = useMemo(() => (top ? findUnits({ files, includeDirs: [] }, top).filter((u) => u.unit.kind === "module") : []), [files, top]);
  const topUnit = topUnits[0];
  const p = useMemo(() => ({ files, includeDirs: [] }), [files]);

  let nodes = 0;
  const tree = (path: string, unit: HdlUnit, trail: string[]): React.ReactNode =>
    unit.instances.length > 0 && (
      <ul className="ml-2 border-l border-border pl-1.5">
        {unit.instances.map((i) => {
          if (++nodes > MAX_NODES) return null;
          const found = findUnits(p, i.module);
          const child = found[0];
          const loop = trail.includes(i.module);
          return (
            <li key={`${i.at}`}>
              <button type="button" className={row} onClick={() => (child ? onJump(child.path, child.unit.at, child.unit.at + child.unit.name.length) : onJump(path, i.moduleAt, i.moduleAt + i.module.length))} title={child ? `Open ${i.module} in ${child.path}` : `${i.module} isn't declared in the project's files`} data-testid="outline-node" data-module={i.module} data-found={child ? "true" : "false"}>
                <span className="truncate font-mono">{i.name}</span>
                <span className={cn("truncate", child ? "text-muted-foreground" : "text-warning")}>{child ? i.module : `${i.module} (not in project)`}</span>
                {found.length > 1 && <span className="shrink-0 text-warning">declared {found.length} times</span>}
              </button>
              {child && !loop && trail.length < 12 && tree(child.path, child.unit, [...trail, i.module])}
            </li>
          );
        })}
      </ul>
    );

  const symbol = (s: HdlSymbol) => (
    <li key={`${s.at}:${s.name}`}>
      <button type="button" className={row} onClick={() => onJump(active!, s.at, s.at + s.name.length)} title={s.detail} data-testid="outline-symbol" data-kind={s.kind} data-name={s.name}>
        <span className="shrink-0 font-mono">{s.name}</span>
        <span className="truncate text-muted-foreground">{s.detail}</span>
      </button>
    </li>
  );

  return (
    <div className="space-y-4 text-sm" data-testid="studio-outline">
      <section className="space-y-1.5" data-testid="outline-top">
        <h2 className={heading}>Top module</h2>
        {topUnit ? (
          <>
            <button type="button" className={cn(row, "font-semibold")} onClick={() => onJump(topUnit.path, topUnit.unit.at, topUnit.unit.at + topUnit.unit.name.length)} data-testid="outline-top-module">
              <span className="font-mono">{topUnit.unit.name}</span>
              <span className="truncate font-normal text-muted-foreground">{topUnit.path}</span>
            </button>
            <p className="px-1 text-xs text-muted-foreground">
              {portsOf(topUnit.unit).length} ports, {parametersOf(topUnit.unit).length} parameters
              {topUnits.length > 1 ? `. Declared ${topUnits.length} times in the project.` : ""}
            </p>
            {topUnit.unit.instances.length ? tree(topUnit.path, topUnit.unit, [topUnit.unit.name]) : <p className="px-1 text-xs text-muted-foreground">It uses no other modules.</p>}
            {nodes > MAX_NODES && <p className="px-1 text-xs text-muted-foreground">Only the first {MAX_NODES} instances are shown.</p>}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{top ? `No file in the project declares ${top}.` : "No module found yet."}</p>
        )}
      </section>

      <section className="space-y-1.5 border-t border-border pt-3" data-testid="outline-file">
        <h2 className={heading}>This file</h2>
        {!index ? (
          <p className="text-xs text-muted-foreground">{active ? "Outlines are made for Verilog and SystemVerilog files." : "Open a file to see its outline."}</p>
        ) : (
          <>
            {!index.units.length && !index.macros.length && !index.includes.length && <p className="text-xs text-muted-foreground">Nothing is declared here yet.</p>}
            {index.includes.length > 0 && (
              <>
                <h3 className="px-1 text-xs font-medium">Included files</h3>
                <ul>
                  {index.includes.map((i) => (
                    <li key={i.from}>
                      <button type="button" className={cn(row, "font-mono")} onClick={() => onJump(active!, i.from, i.to)} data-testid="outline-include">
                        {i.name}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {index.macros.length > 0 && (
              <>
                <h3 className="px-1 text-xs font-medium">Macros</h3>
                <ul>{index.macros.map(symbol)}</ul>
              </>
            )}
            {index.units.map((u) => {
              const own = topSymbols(u);
              return (
                <div key={u.at} className="rounded-md border border-border" data-testid="outline-unit" data-name={u.name}>
                  <h3>
                    <button type="button" className={row} onClick={() => onJump(active!, u.at, u.at + u.name.length)}>
                      <span className="text-muted-foreground">{u.kind}</span>
                      <span className="truncate font-mono font-semibold">{u.name}</span>
                    </button>
                  </h3>
                  <div className="space-y-1.5 px-1 pb-1.5">
                    {GROUPS.map(([title, kinds]) => {
                      const list = own.filter((s) => kinds.includes(s.kind));
                      return list.length ? (
                        <div key={title}>
                          <h4 className="px-1 text-[11px] text-muted-foreground">{title}</h4>
                          <ul>{list.map(symbol)}</ul>
                        </div>
                      ) : null;
                    })}
                    {u.instances.length > 0 && (
                      <div>
                        <h4 className="px-1 text-[11px] text-muted-foreground">Instances</h4>
                        <ul>{u.instances.map((i) => symbol({ name: i.name, kind: "instance", at: i.at, detail: i.module, from: 0, to: 0 }))}</ul>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </section>
      <p className="border-t border-border pt-2 text-[11px] leading-snug text-muted-foreground">
        Read from the text of your files, not from a compile. Modules made by macros aren&apos;t found.
        {index?.conditional && " This file has `ifdef sections: both sides are listed."}
      </p>
    </div>
  );
}
