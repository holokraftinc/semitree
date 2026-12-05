"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { applyEngineTarget, useLabLaunch } from "@/components/learn/LabLaunch";
import { createEngine, useEngineApi, useExplorer, useModelDefinition, type Engine } from "@/three";
import { waferLayout } from "@/three/models/fab/waferLayout";
import { FILM_DRAWN, WAFER_NOMINAL, type WaferSize } from "@/three/models/fab/wafer.meta";
import { diePerWafer } from "@/lib/calculations/semi/manufacturing";
import { LabButton, Segmented, Slider } from "../engine/ui";
import { PartInspector } from "../chip/Inspector";
import { HierarchyTree, LayerControls } from "../chip/ExplorerPanels";
import { PanelHeading } from "../electronics/LabNav";
import { ThreeLab } from "../electronics/ThreeLab";
import { MANUFACTURING_SECTION } from "./labs";

const SIZES: WaferSize[] = [150, 200, 300];
const EXAGGERATION = ["1", "5", "10", "25"] as const;
/** Levels of the wafer model that belong to the explorer (the rest are used by the test stage). */
const EXPLORE_LEVELS = ["overview", "surface", "dies", "edge", "notch", "thickness", "layers"];

const PARTS = [
  { label: "Die", id: "die-featured" },
  { label: "Scribe lines", id: "scribe-lines" },
  { label: "Partial dies", id: "partial-dies" },
  { label: "Edge", id: "wafer-edge" },
  { label: "Edge exclusion", id: "edge-exclusion" },
  { label: "Notch / flat", id: "notch" },
  { label: "Surface layers", id: "surface-films" },
  { label: "Silicon", id: "substrate" },
];

export interface WaferSettings {
  d: WaferSize;
  dieW: number;
  dieH: number;
  scribe: number;
  edgeExclusion: number;
  exaggeration: number;
}

const initial = (d: WaferSize): WaferSettings => ({ d, dieW: 10, dieH: 10, scribe: 0.1, edgeExclusion: WAFER_NOMINAL[d].edgeExclusion, exaggeration: 10 });

export function WaferExplorer() {
  const [engine] = useState<Engine>(() => createEngine());
  const launch = useLabLaunch();
  // A lesson can open a given size (model wafer-150/200/300), level and part.
  const [startSize] = useState<WaferSize>(() => (launch.model === "wafer-150" ? 150 : launch.model === "wafer-200" ? 200 : 300));
  const [s, setS] = useState<WaferSettings>(() => initial(startSize));
  const launched = useRef(false);
  const onLoaded = () => {
    if (launched.current) return;
    launched.current = true;
    applyEngineTarget(engine, launch);
  };
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"beginner" | "engineering">("beginner");
  const modelId = `wafer-${s.d}`;

  // Push the settings to the model, a little after the last slider move.
  useEffect(() => {
    if (busy) return;
    const t = window.setTimeout(() => engine.api.setModelParams({ dieW: s.dieW, dieH: s.dieH, scribe: s.scribe, edgeExclusion: s.edgeExclusion, exaggeration: s.exaggeration, mode: "explore" }, modelId), 120);
    return () => window.clearTimeout(t);
  }, [engine, s, modelId, busy]);

  const chooseSize = async (d: WaferSize) => {
    if (d === s.d || busy) return;
    setBusy(true);
    // Keep the die settings; edge exclusion goes to the new size's typical value.
    const next = { ...s, d, edgeExclusion: WAFER_NOMINAL[d].edgeExclusion };
    setS(next);
    engine.api.setModelParams({ dieW: next.dieW, dieH: next.dieH, scribe: next.scribe, edgeExclusion: next.edgeExclusion, exaggeration: next.exaggeration, mode: "explore" }, `wafer-${d}`);
    const levelId = engine.store.getState().model.levelId ?? "overview";
    engine.store.getState().select(null);
    await engine.api.transitionTo(`wafer-${d}`, { levelId, enterScale: 1.2 });
    setBusy(false);
  };

  const controls = <WaferControls s={s} setS={setS} busy={busy} onSize={chooseSize} />;
  const levels = <ViewLevels />;
  const left = (
    <div className="space-y-4">
      {controls}
      {levels}
      <section>
        <PanelHeading>Components</PanelHeading>
        <HierarchyTree />
      </section>
      <section>
        <PanelHeading>Layers</PanelHeading>
        <LayerControls />
      </section>
    </div>
  );
  const facts = <WaferFacts s={s} />;
  const right = (
    <div>
      <FindPart />
      {facts}
      <PartInspector mode={mode} setMode={setMode} eyebrow="Lab 1 · Wafer explorer" title={`${s.d} mm wafer`} summary="Rotate, zoom and click any part. Change the size, the die and the thickness exaggeration on the left; the table below keeps the real dimensions next to what is drawn." />
    </div>
  );
  return (
    <ThreeLab
      lab="wafer"
      section={MANUFACTURING_SECTION}
      engine={engine}
      modelId={`wafer-${startSize}`}
      onLoaded={onLoaded}
      note="Diameter, die layout and edge exclusion are to scale; thickness and surface layers are exaggerated."
      viewportLabel={`${s.d} mm wafer 3D model`}
      left={left}
      right={right}
      mobileTabs={[
        { id: "wafer", label: "Wafer", content: <div className="space-y-3">{controls}{levels}</div> },
        { id: "facts", label: "Sizes", content: facts },
        { id: "parts", label: "Parts", content: <div className="space-y-3"><FindPart /><HierarchyTree /></div> },
        { id: "info", label: "Info", content: <PartInspector mode={mode} setMode={setMode} title={`${s.d} mm wafer`} /> },
      ]}
    />
  );
}

function WaferControls({ s, setS, busy, onSize }: { s: WaferSettings; setS(f: (s: WaferSettings) => WaferSettings): void; busy: boolean; onSize(d: WaferSize): void }) {
  const set = <K extends keyof WaferSettings>(k: K, v: WaferSettings[K]) => setS((o) => ({ ...o, [k]: v }));
  return (
    <section className="space-y-3">
      <div>
        <PanelHeading>Wafer size</PanelHeading>
        <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Wafer diameter">
          {SIZES.map((d) => (
            <LabButton key={d} role="radio" aria-checked={s.d === d} active={s.d === d} disabled={busy} onClick={() => onSize(d)} data-testid={`size-${d}`}>
              {d} mm
            </LabButton>
          ))}
        </div>
      </div>
      <div className="space-y-2">
        <PanelHeading>Die and layout</PanelHeading>
        <Slider id="die-w" label="Die width" min={2} max={30} step={0.5} value={s.dieW} onChange={(v) => set("dieW", v)} format={(v) => `${v.toFixed(1)} mm`} />
        <Slider id="die-h" label="Die height" min={2} max={30} step={0.5} value={s.dieH} onChange={(v) => set("dieH", v)} format={(v) => `${v.toFixed(1)} mm`} />
        <Slider id="scribe" label="Scribe line width" min={0.05} max={0.3} step={0.01} value={s.scribe} onChange={(v) => set("scribe", v)} format={(v) => `${(v * 1000).toFixed(0)} µm`} />
        <Slider id="edge-ex" label="Edge exclusion" min={1} max={8} step={0.5} value={s.edgeExclusion} onChange={(v) => set("edgeExclusion", v)} format={(v) => `${v.toFixed(1)} mm`} />
      </div>
      <div>
        <PanelHeading>Thickness drawn</PanelHeading>
        <Segmented label="Thickness exaggeration" value={String(s.exaggeration) as (typeof EXAGGERATION)[number]} onChange={(v) => set("exaggeration", Number(v))} options={EXAGGERATION.map((v) => ({ value: v, label: v === "1" ? "True" : `${v}×` }))} />
        <p className="mt-1 text-[11px] text-muted-foreground">At true scale a 300 mm wafer is thinner, relative to its size, than a sheet of paper is to an A4 page.</p>
      </div>
    </section>
  );
}

function ViewLevels() {
  const def = useModelDefinition();
  const api = useEngineApi();
  const levelId = useExplorer((s) => s.model.levelId);
  if (!def) return null;
  return (
    <section>
      <PanelHeading>View</PanelHeading>
      <div className="flex flex-wrap gap-1">
        {def.levels
          .filter((l) => EXPLORE_LEVELS.includes(l.id))
          .map((l) => (
            <LabButton key={l.id} className="h-7 px-2 text-[11px]" active={levelId === l.id} title={l.description} onClick={() => api.setLevel(l.id)} data-testid={`level-${l.id}`}>
              {l.name}
            </LabButton>
          ))}
      </div>
    </section>
  );
}

function FindPart() {
  const api = useEngineApi();
  const selected = useExplorer((s) => s.selection.selectedId);
  return (
    <section className="border-b border-border p-3" aria-label="Find a part">
      <PanelHeading>Find a part</PanelHeading>
      <div className="flex flex-wrap gap-1">
        {PARTS.map((p) => (
          <LabButton
            key={p.id}
            data-testid={`find-${p.id}`}
            className="h-6 px-2 text-[11px]"
            active={selected === p.id}
            onClick={() => {
              api.select(p.id);
              api.focusComponent(p.id);
            }}
          >
            {p.label}
          </LabButton>
        ))}
      </div>
    </section>
  );
}

/** Nominal (real) dimensions next to what the 3D view draws, and die counts. */
export function WaferFacts({ s }: { s: WaferSettings }) {
  const nom = WAFER_NOMINAL[s.d];
  const layout = useMemo(
    () => waferLayout({ diameter: s.d, dieW: s.dieW, dieH: s.dieH, scribe: s.scribe, edgeExclusion: s.edgeExclusion, flatLength: nom.flatLength }),
    [s.d, s.dieW, s.dieH, s.scribe, s.edgeExclusion, nom.flatLength],
  );
  const dv = diePerWafer({ waferDiameter: s.d / 1000, dieArea: (s.dieW * s.dieH) / 1e6 });
  const f = s.exaggeration / 10;
  const filmsDrawnMm = (Math.max(0.04, FILM_DRAWN.device * f) + Math.max(0.05, FILM_DRAWN.interconnect * f) + Math.max(0.03, FILM_DRAWN.passivation * f)).toFixed(2);
  const rows: Array<[string, string, string]> = [
    ["Diameter", `${s.d} mm`, `${s.d} mm`],
    ["Thickness", `${nom.thicknessUm} µm`, s.exaggeration === 1 ? `${nom.thicknessUm} µm` : `${((nom.thicknessUm * s.exaggeration) / 1000).toFixed(2)} mm (${s.exaggeration}×)`],
    [nom.mark === "notch" ? "Notch" : "Flat", nom.mark === "notch" ? "1 mm deep, 90°" : `${nom.flatLength} mm long`, nom.mark === "notch" ? "1 mm, plus a marker" : `${nom.flatLength} mm`],
    ["Edge exclusion", `${nom.edgeExclusion} mm typical`, `${s.edgeExclusion} mm`],
    ["Surface layers", "≈ 10–15 µm", `${filmsDrawnMm} mm`],
    ["Die", `${s.dieW} × ${s.dieH} mm`, `${s.dieW} × ${s.dieH} mm`],
  ];
  return (
    <section className="border-b border-border p-3" aria-label="Wafer dimensions" data-testid="wafer-facts">
      <PanelHeading>Real and drawn</PanelHeading>
      <table className="w-full text-[11px]">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="pb-1 font-medium" />
            <th className="pb-1 font-medium">Nominal</th>
            <th className="pb-1 font-medium">Drawn</th>
          </tr>
        </thead>
        <tbody className="text-foreground/85">
          {rows.map(([k, a, b]) => (
            <tr key={k}>
              <td className="py-0.5 pr-1 text-muted-foreground">{k}</td>
              <td className="py-0.5 pr-1">{a}</td>
              <td className={b === a ? "py-0.5" : "py-0.5 text-warning"}>{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[11px] text-muted-foreground">Nominal values follow SEMI M1. Amber: drawn differently from real so it can be seen.</p>
      <PanelHeading>Dies on this wafer</PanelHeading>
      <dl className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px]">
        <dt className="text-muted-foreground">Complete dies</dt>
        <dd className="text-right font-mono text-foreground" data-testid="dies-complete">{layout.complete}</dd>
        <dt className="text-muted-foreground">Partial (edge) dies</dt>
        <dd className="text-right font-mono text-foreground/85" data-testid="dies-partial">{layout.partial}</dd>
        <dt className="text-muted-foreground">de Vries estimate</dt>
        <dd className="text-right font-mono text-foreground/85">{dv.ok ? dv.value.diePerWafer : "–"}</dd>
      </dl>
      <p className="mt-1 text-[11px] text-muted-foreground">The count comes from the actual grid drawn (best of four offsets), inside the edge exclusion. The de Vries formula is a quick estimate that ignores scribe lines and edge exclusion.</p>
    </section>
  );
}
