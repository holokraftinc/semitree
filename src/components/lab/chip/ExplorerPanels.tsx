"use client";

import { useMemo, useState } from "react";
import { getModel, layerViews, useEngine, useEngineApi, useExplorer, useModelDefinition, type ResolvedComponentMeta } from "@/three";
import { cn } from "@/lib/utils/cn";
import { LabButton } from "../engine/ui";
import { useChipExplorer } from "./explorerContext";
import { ARCHITECTURES, JOURNEY } from "./journey";

function Section({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-border last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
      >
        {title}
        <span aria-hidden className="text-muted-foreground">{open ? "−" : "+"}</span>
      </button>
      {open && <div className="px-3 pb-3">{children}</div>}
    </section>
  );
}

/** The six exploration levels, with sub-views of the current model. */
export function LevelsList() {
  const { journey, goTo, busy, architecture, setArchitecture, setGate } = useChipExplorer();
  const api = useEngineApi();
  const def = useModelDefinition();
  const levelId = useExplorer((s) => s.model.levelId);
  return (
    <ol className="space-y-1">
      {JOURNEY.map((l) => {
        const current = l.n === journey;
        return (
          <li key={l.id}>
            <button
              type="button"
              data-guide={`level-${l.n}`}
              onClick={() => goTo(l.n)}
              disabled={busy}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors disabled:opacity-60",
                current ? "bg-brand/15 text-brand" : "text-foreground/85 hover:bg-muted",
              )}
            >
              <span className={cn("mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10px] font-semibold", current ? "bg-brand text-brand-foreground" : "bg-muted text-muted-foreground")}>{l.n}</span>
              <span>
                <span className="block font-medium">{l.title}</span>
                <span className="block text-[11px] text-muted-foreground">{l.scaleHint}</span>
              </span>
            </button>
            {current && l.n === 4 && def && (
              <div className="ml-9 mt-1 flex flex-wrap gap-1">
                {def.levels.map((v) => (
                  <LabButton key={v.id} className="h-6 px-2 text-[11px]" active={levelId === v.id} onClick={() => api.setLevel(v.id)}>
                    {v.name}
                  </LabButton>
                ))}
              </div>
            )}
            {current && l.n === 5 && (
              <div className="ml-9 mt-1 flex flex-wrap gap-1" role="radiogroup" aria-label="Transistor architecture" data-guide="architecture">
                {ARCHITECTURES.map((a) => (
                  <LabButton key={a.id} role="radio" aria-checked={architecture === a.id} className="h-6 px-2 text-[11px]" active={architecture === a.id} disabled={busy} onClick={() => setArchitecture(a.id)}>
                    {a.short}
                  </LabButton>
                ))}
              </div>
            )}
            {current && l.n === 6 && (
              <div className="ml-9 mt-1 flex gap-1" role="radiogroup" aria-label="Gate voltage" data-guide="gate-toggle">
                <LabButton role="radio" aria-checked={levelId === "on"} className="h-6 px-2 text-[11px]" active={levelId === "on"} onClick={() => setGate(true)}>
                  Gate on
                </LabButton>
                <LabButton role="radio" aria-checked={levelId === "off"} className="h-6 px-2 text-[11px]" active={levelId === "off"} onClick={() => setGate(false)}>
                  Gate off
                </LabButton>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Component hierarchy as a tree: select, show / hide. */
export function HierarchyTree() {
  const def = useModelDefinition();
  const engine = useEngine();
  const api = useEngineApi();
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const hidden = useExplorer((s) => s.visualization.hiddenComponentIds);
  const comps = useMemo(() => (def ? getModel(def.id)?.components : undefined), [def]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  if (!def || !comps) return null;
  const roots = def.components.filter((c) => c.parentId === null);
  const row = (c: ResolvedComponentMeta, depth: number): React.ReactNode => {
    const isHidden = hidden.includes(c.id);
    const hasKids = c.childIds.length > 0;
    const open = !collapsed.has(c.id);
    return (
      <li key={c.id}>
        <div className={cn("group flex items-center gap-1 rounded px-1 py-0.5", selectedId === c.id ? "bg-brand/15" : "hover:bg-muted/70")} style={{ paddingLeft: 4 + depth * 12 }}>
          {hasKids ? (
            <button
              type="button"
              aria-label={`${open ? "Collapse" : "Expand"} ${c.name}`}
              aria-expanded={open}
              onClick={() => setCollapsed((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })}
              className="h-4 w-4 shrink-0 text-[10px] text-muted-foreground"
            >
              {open ? "▾" : "▸"}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          <button
            type="button"
            data-guide={`part-${c.id}`}
            onClick={() => api.select(c.id)}
            onDoubleClick={() => api.focusComponent(c.id)}
            className={cn("min-w-0 flex-1 truncate text-left text-xs", isHidden ? "text-muted-foreground line-through" : selectedId === c.id ? "text-brand" : "text-foreground/85")}
            title={c.description}
          >
            {c.name}
          </button>
          <button
            type="button"
            aria-label={`${isHidden ? "Show" : "Hide"} ${c.name}`}
            onClick={() => (isHidden ? engine.store.getState().showComponent(c.id) : engine.store.getState().hideComponent(c.id))}
            className="shrink-0 rounded px-1 text-[10px] text-muted-foreground opacity-70 hover:text-foreground group-hover:opacity-100"
          >
            {isHidden ? "show" : "hide"}
          </button>
        </div>
        {hasKids && open && <ul>{c.childIds.map((id) => comps.get(id)).filter(Boolean).map((k) => row(k!, depth + 1))}</ul>}
      </li>
    );
  };
  return (
    <ul className="max-h-[34dvh] overflow-y-auto overscroll-contain pr-1" aria-label="Component hierarchy">
      {roots.map((r) => row(comps.get(r.id)!, 0))}
    </ul>
  );
}

/** Layer visibility, solo and opacity. */
export function LayerControls() {
  const def = useModelDefinition();
  const engine = useEngine();
  const layers = useExplorer((s) => s.layers);
  if (!def) return null;
  const a = engine.store.getState();
  const views = layerViews(def, layers);
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1">
        {views.map((l) => (
          <li key={l.id} className="rounded-md bg-muted/50 px-2 py-1.5">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                data-guide={`layer-${l.id}`}
                checked={l.visible}
                onChange={(e) => a.setLayerVisible(l.id, e.target.checked)}
                aria-label={`Show ${l.name}`}
                className="h-3.5 w-3.5 accent-brand"
              />
              <span className={cn("flex-1 truncate text-xs", l.visible ? "text-foreground" : "text-muted-foreground")}>{l.name}</span>
              <button
                type="button"
                onClick={() => a.isolateLayer(layers.isolatedLayerId === l.id ? null : l.id)}
                aria-pressed={layers.isolatedLayerId === l.id}
                title="Show only this layer"
                className={cn("rounded px-1.5 text-[10px]", layers.isolatedLayerId === l.id ? "bg-brand/30 text-brand" : "text-muted-foreground hover:text-foreground")}
              >
                Solo
              </button>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={l.opacity}
              onChange={(e) => a.setLayerOpacity(l.id, Number(e.target.value))}
              aria-label={`${l.name} opacity`}
              className="mt-1 h-1 w-full accent-brand"
            />
          </li>
        ))}
      </ul>
      <LabButton className="h-7 w-full text-[11px]" onClick={() => a.restoreLayers(def)}>
        Restore all layers
      </LabButton>
    </div>
  );
}

export function LeftPanel() {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain">
      <Section title="Exploration levels">
        <LevelsList />
      </Section>
      <Section title="Components">
        <HierarchyTree />
      </Section>
      <Section title="Layers">
        <LayerControls />
      </Section>
    </div>
  );
}
