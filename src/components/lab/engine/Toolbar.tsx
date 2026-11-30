"use client";

import { listModels, useEngineApi, useEngineRuntime, useExplorer, useModelDefinition } from "@/three";
import { LabButton, Segmented } from "./ui";

export function Toolbar({ onModelChange }: { onModelChange: (id: string) => void }) {
  const api = useEngineApi();
  const def = useModelDefinition();
  const modelId = useExplorer((s) => s.model.id);
  const levelId = useExplorer((s) => s.model.levelId);
  const projection = useExplorer((s) => s.camera.projection);
  const preset = useExplorer((s) => s.camera.activePreset);
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const labels = useExplorer((s) => s.visualization.labels);
  const measurements = useExplorer((s) => s.visualization.measurements);
  const setLabels = useExplorer((s) => s.setLabels);
  const setMeasurements = useExplorer((s) => s.setMeasurements);
  const fullscreen = useEngineRuntime((s) => s.fullscreen);

  return (
    <div className="pointer-events-auto flex max-w-full flex-nowrap items-center gap-2 overflow-x-auto rounded-lg [&>*]:shrink-0 md:flex-wrap md:overflow-visible border border-slate-700/70 bg-slate-900/85 p-2 shadow-xl backdrop-blur">
      <label className="sr-only" htmlFor="engine-model">Model</label>
      <select
        id="engine-model"
        value={modelId ?? ""}
        onChange={(e) => onModelChange(e.target.value)}
        className="h-8 rounded-md border border-slate-600/60 bg-slate-800 px-2 text-xs text-slate-100"
      >
        {listModels().map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </select>
      {def && def.levels.length > 1 && (
        <Segmented
          label="Exploration level"
          value={levelId ?? def.levels[0].id}
          options={def.levels.map((l) => ({ value: l.id, label: l.name }))}
          onChange={(id) => api.setLevel(id)}
        />
      )}
      <span className="mx-1 hidden h-6 w-px bg-slate-700 sm:block" aria-hidden />
      {def && (
        <>
          <label className="sr-only" htmlFor="engine-preset">Camera preset</label>
          <select
            id="engine-preset"
            value={preset ?? ""}
            onChange={(e) => e.target.value && api.applyPreset(e.target.value)}
            className="h-8 rounded-md border border-slate-600/60 bg-slate-800 px-2 text-xs text-slate-100"
          >
            <option value="">View…</option>
            {def.cameraPresets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </>
      )}
      <Segmented
        label="Projection"
        value={projection}
        options={[
          { value: "perspective", label: "Persp" },
          { value: "orthographic", label: "Ortho" },
        ]}
        onChange={(p) => api.setProjection(p)}
      />
      <LabButton onClick={() => api.zoomOut()} aria-label="Zoom out" title="Zoom out (−)">−</LabButton>
      <LabButton onClick={() => api.zoomIn()} aria-label="Zoom in" title="Zoom in (+)">+</LabButton>
      <LabButton onClick={() => api.focusSelected()} disabled={!selectedId} title="Focus selected (F)">Focus</LabButton>
      <LabButton onClick={() => api.frameAll()} title="Frame everything visible">Frame</LabButton>
      <LabButton onClick={() => api.resetCamera()} title="Reset camera (R)">Reset</LabButton>
      <LabButton active={labels} onClick={() => setLabels(!labels)} title="Toggle labels (L)">Labels</LabButton>
      <LabButton active={measurements} onClick={() => setMeasurements(!measurements)}>Measure</LabButton>
      <LabButton active={fullscreen} onClick={() => api.toggleFullscreen()} aria-label="Toggle fullscreen">
        {fullscreen ? "Exit full" : "Fullscreen"}
      </LabButton>
    </div>
  );
}
