"use client";

import { layerViews, useEngine, useExplorer, useModelDefinition } from "@/three";
import { cn } from "@/lib/utils/cn";
import { LabButton } from "./ui";

export function LayersPanel() {
  const def = useModelDefinition();
  const layers = useExplorer((s) => s.layers);
  const hidden = useExplorer((s) => s.visualization.hiddenComponentIds);
  const isolatedComponent = useExplorer((s) => s.visualization.isolatedComponentId);
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const separated = useExplorer((s) => s.animation.layerExplosion);
  const a = useEngine().store.getState();
  if (!def) return null;
  const views = layerViews(def, layers);

  return (
    <div className="space-y-2">
      <ul className="space-y-1.5">
        {views.map((l) => (
          <li
            key={l.id}
            className={cn(
              "rounded-md border px-2 py-1.5",
              l.selected ? "border-brand/60 bg-brand/10" : "border-border bg-muted/50",
            )}
          >
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                aria-label={`Show ${l.name}`}
                checked={l.visible}
                onChange={(e) => a.setLayerVisible(l.id, e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              <button
                type="button"
                onClick={() => a.selectLayer(l.selected ? null : l.id)}
                className={cn("flex-1 text-left text-xs", l.effectiveVisible ? "text-foreground" : "text-muted-foreground")}
                aria-pressed={l.selected}
              >
                {l.name}
              </button>
              <LabButton
                className="h-6 px-1.5 text-[11px]"
                active={l.isolated}
                onClick={() => a.isolateLayer(l.isolated ? null : l.id)}
                title="Show only this layer"
              >
                Solo
              </LabButton>
              <LabButton
                className="h-6 px-1.5 text-[11px]"
                active={l.highlighted}
                onClick={() => a.setLayerHighlighted(l.id, !l.highlighted)}
                title="Highlight this layer"
              >
                Hi
              </LabButton>
              <LabButton
                className="h-6 px-1.5 text-[11px]"
                active={(separated[l.id] ?? 0) > 0}
                onClick={() => a.setLayerExplosion(l.id, (separated[l.id] ?? 0) > 0 ? null : 1)}
                title="Pull this layer out on its own"
                aria-label={`Separate ${l.name}`}
              >
                Out
              </LabButton>
            </div>
            <label className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
              <span className="w-12">Opacity</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={l.opacity}
                aria-label={`${l.name} opacity`}
                onChange={(e) => a.setLayerOpacity(l.id, Number(e.target.value))}
                className="flex-1 accent-brand"
              />
              <span className="w-8 text-right font-mono">{Math.round(l.opacity * 100)}%</span>
            </label>
            {l.selected && (
              <ul className="mt-1.5 space-y-0.5 border-t border-border pt-1.5">
                {l.componentIds.map((id) => {
                  const meta = def.components.find((c) => c.id === id)!;
                  const isHidden = hidden.includes(id);
                  return (
                    <li key={id} className="flex items-center gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => (isHidden ? a.showComponent(id) : a.hideComponent(id))}
                        className="w-10 rounded border border-border px-1 text-foreground/85 hover:bg-muted"
                        aria-label={`${isHidden ? "Show" : "Hide"} ${meta.name}`}
                      >
                        {isHidden ? "Show" : "Hide"}
                      </button>
                      <button
                        type="button"
                        onClick={() => a.select(id)}
                        className={cn("flex-1 truncate text-left", selectedId === id ? "text-brand" : "text-foreground/85", meta.parentId && "pl-2")}
                      >
                        {meta.name}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <LabButton onClick={() => a.restoreLayers(def)}>Restore default visibility</LabButton>
        {(hidden.length > 0 || isolatedComponent) && <LabButton onClick={() => a.showAllComponents()}>Show all parts</LabButton>}
        {Object.keys(separated).length > 0 && <LabButton onClick={() => a.resetExplosion()}>Put layers back</LabButton>}
      </div>
    </div>
  );
}
