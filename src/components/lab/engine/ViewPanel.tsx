"use client";

import { useEngine, useEngineRuntime, useExplorer, useModelDefinition, type CutawayAxis, type CutawayStyle, type VisualizationMode } from "@/three";
import { LabButton, Segmented, Slider, Toggle } from "./ui";

export function ViewPanel() {
  const def = useModelDefinition();
  const a = useEngine().store.getState();
  const mode = useExplorer((s) => s.visualization.mode);
  const cut = useExplorer((s) => s.visualization.cutaway);
  const explosion = useExplorer((s) => s.animation.explosion);
  const separatedCount = useExplorer((s) => Object.keys(s.animation.layerExplosion).length);
  const duration = useExplorer((s) => s.animation.explosionDuration);
  const electronFlow = useExplorer((s) => s.animation.electronFlow);
  const quality = useEngineRuntime((s) => s.quality);
  const dpr = useEngineRuntime((s) => s.dpr);
  if (!def) return null;
  const hasFlow = def.effects?.some((e) => e.kind === "electron-flow");
  const modes: Array<{ value: VisualizationMode; label: string }> = [
    { value: "solid", label: "Solid" },
    { value: "xray", label: "X-ray" },
    { value: "wireframe", label: "Wireframe" },
  ];

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Rendering</p>
        <Segmented
          label="Visualization mode"
          value={mode}
          options={modes.map((m) => ({ ...m, disabled: !def.supportedModes.includes(m.value) }))}
          onChange={(m) => a.setMode(m)}
        />
      </div>

      <div className="space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Exploded view</p>
        <Slider id="explode" label="Separation" value={explosion} onChange={(v) => a.setExplosion(v)} format={(v) => `${Math.round(v * 100)}%`} />
        <div className="flex gap-2">
          <LabButton onClick={() => a.resetExplosion()} disabled={explosion === 0 && separatedCount === 0}>Assemble</LabButton>
          <LabButton onClick={() => a.setExplosion(0.5)}>Partial</LabButton>
          <LabButton onClick={() => a.setExplosion(1)} disabled={explosion === 1}>Full separation</LabButton>
        </div>
        <Slider id="explode-duration" label="Animation time" value={duration} min={0} max={3} step={0.1} onChange={(v) => a.setExplosionDuration(v)} format={(v) => `${v.toFixed(1)} s`} />
        <p className="text-[11px] text-muted-foreground">
          {separatedCount > 0 ? `Separated on their own: ${separatedCount}. ` : ""}Use “Out” on the Layers tab to separate one layer.
        </p>
      </div>

      {def.supportsCutaway && (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Cutaway</p>
          <Toggle id="cut-on" label="Cut the model open" checked={cut.enabled} onChange={(v) => a.setCutaway({ enabled: v })} />
          {cut.enabled && (
            <>
              <Segmented<CutawayStyle>
                label="Cut style"
                value={cut.style}
                options={[
                  { value: "cut", label: "Cutaway" },
                  { value: "section", label: "Cross-section" },
                ]}
                onChange={(style) => a.setCutaway({ style })}
              />
              <Segmented<CutawayAxis>
                label="Cut axis"
                value={cut.axis}
                options={[
                  { value: "x", label: "X" },
                  { value: "y", label: "Y" },
                  { value: "z", label: "Z" },
                ]}
                onChange={(axis) => a.setCutaway({ axis })}
              />
              <Slider id="cut-offset" label="Plane position" value={cut.offset} onChange={(v) => a.setCutaway({ offset: v })} format={(v) => `${Math.round(v * 100)}%`} />
              {cut.style === "section" ? (
                <Slider id="cut-thickness" label="Slice thickness" value={cut.thickness} min={0.01} max={0.5} onChange={(v) => a.setCutaway({ thickness: v })} format={(v) => `${Math.round(v * 100)}%`} />
              ) : (
                <Toggle id="cut-flip" label="Keep the other side" checked={cut.flip} onChange={(v) => a.setCutaway({ flip: v })} />
              )}
            </>
          )}
        </div>
      )}

      {hasFlow && (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Effects</p>
          <Toggle id="flow" label="Electron flow (illustrative)" checked={electronFlow} onChange={(v) => a.setElectronFlow(v)} />
        </div>
      )}

      <p className="text-[11px] text-muted-foreground">
        Render quality: {quality}, pixel ratio {dpr.toFixed(2)} (adjusts automatically).
      </p>
    </div>
  );
}
