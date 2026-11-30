"use client";

import { materialInfo, useEngine, useEngineApi, useExplorer, useModelDefinition, type Fidelity } from "@/three";
import { LabButton } from "./ui";

const FIDELITY: Record<Fidelity, string> = {
  schematic: "Schematic — arrangement is right, proportions are not",
  proportional: "Proportions indicative, not exact",
  "to-scale": "Dimensions to scale for the stated device class",
  computed: "Values computed from a named model",
};

/** Educational information panel for the selected component. */
export function InfoPanel() {
  const def = useModelDefinition();
  const api = useEngineApi();
  const a = useEngine().store.getState();
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const isolated = useExplorer((s) => s.visualization.isolatedComponentId);
  if (!def || !selectedId) return null;
  const meta = def.components.find((c) => c.id === selectedId);
  if (!meta) return null;
  const parent = meta.parentId ? def.components.find((c) => c.id === meta.parentId) : undefined;
  const children = def.components.filter((c) => c.parentId === meta.id);
  const layer = def.layers.find((l) => l.id === meta.layerId);
  const mat = materialInfo(meta.material);

  return (
    <div className="space-y-3 text-xs" data-testid="info-panel">
      <div>
        <p className="text-[11px] uppercase tracking-wider text-teal-300/80">{meta.category.replace("-", " ")}</p>
        <h3 className="text-sm font-semibold text-slate-50">{meta.name}</h3>
      </div>
      <p className="leading-relaxed text-slate-300">{meta.description}</p>
      <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-slate-300">
        <dt className="text-slate-500">Material</dt>
        <dd>
          {mat.legend} <span className="text-slate-500">({mat.composition})</span>
        </dd>
        <dt className="text-slate-500">Layer</dt>
        <dd>{layer?.name}</dd>
        {meta.facts?.map((f) => (
          <div key={f.label} className="contents">
            <dt className="text-slate-500">{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
        {meta.fidelity && (
          <>
            <dt className="text-slate-500">Accuracy</dt>
            <dd className="text-amber-200/90">{FIDELITY[meta.fidelity]}</dd>
          </>
        )}
      </dl>
      {(parent || children.length > 0) && (
        <div className="space-y-1">
          {parent && (
            <p>
              <span className="text-slate-500">Part of </span>
              <button type="button" className="text-teal-300 underline-offset-2 hover:underline" onClick={() => a.select(parent.id)}>
                {parent.name}
              </button>
            </p>
          )}
          {children.length > 0 && (
            <p className="flex flex-wrap gap-x-2 gap-y-1">
              <span className="text-slate-500">Contains</span>
              {children.map((c) => (
                <button key={c.id} type="button" className="text-teal-300 underline-offset-2 hover:underline" onClick={() => a.select(c.id)}>
                  {c.name}
                </button>
              ))}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <LabButton onClick={() => api.focusSelected()}>Focus camera</LabButton>
        <LabButton active={isolated === meta.id} onClick={() => a.isolateComponent(isolated === meta.id ? null : meta.id)}>
          {isolated === meta.id ? "Show others" : "Isolate"}
        </LabButton>
        <LabButton onClick={() => a.hideComponent(meta.id)}>Hide</LabButton>
        <LabButton onClick={() => a.select(null)}>Close</LabButton>
      </div>
    </div>
  );
}
