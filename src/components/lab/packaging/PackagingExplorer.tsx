"use client";

import { useCallback, useRef, useState } from "react";
import { applyEngineTarget, useLabLaunch } from "@/components/learn/LabLaunch";
import { createEngine, useEngineApi, useExplorer, useModelDefinition, type Engine } from "@/three";
import { LabButton } from "../engine/ui";
import { PartInspector } from "../chip/Inspector";
import { HierarchyTree, LayerControls } from "../chip/ExplorerPanels";
import { PanelHeading } from "../electronics/LabNav";
import { ThreeLab } from "../electronics/ThreeLab";
import { PACKAGING_SECTION } from "./labs";

/**
 * Packaging lab: the two package models that already exist in the engine
 * (src/three/models/packaging/flipChipBga, src/three/models/chip/processorPackage),
 * with the same panels as the transistor explorer.
 */
export const PACKAGES = [
  {
    id: "flip-chip-bga",
    label: "Flip-chip BGA",
    short: "Flip-chip BGA",
    note: "The die is flipped face down and joined to the substrate by small solder bumps; solder balls underneath connect the package to the board. Many processors are packaged this way.",
    parts: [
      { label: "Lid", id: "lid" },
      { label: "Thermal interface", id: "tim" },
      { label: "Die", id: "die" },
      { label: "Bumps", id: "c4-bumps" },
      { label: "Underfill", id: "underfill" },
      { label: "Substrate", id: "substrate" },
    ],
  },
  {
    id: "processor-package",
    label: "2.5D processor package",
    short: "2.5D package",
    note: "A compute die and memory stacks sit side by side on a silicon interposer, which wires them together far more densely than a normal substrate can.",
    parts: [
      { label: "Interposer", id: "interposer" },
      { label: "Bumps", id: "c4-bumps" },
      { label: "Substrate", id: "substrate" },
      { label: "Routing", id: "substrate-routing" },
      { label: "Solder balls", id: "bga-balls" },
      { label: "Board", id: "pcb" },
    ],
  },
] as const;

export type PackageId = (typeof PACKAGES)[number]["id"];

export function PackagingExplorer() {
  const [engine] = useState<Engine>(() => createEngine());
  const launch = useLabLaunch();
  const [initial] = useState<PackageId>(() => PACKAGES.find((p) => p.id === launch.model)?.id ?? "flip-chip-bga");
  const [pkg, setPkg] = useState<PackageId>(initial);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"beginner" | "engineering">("beginner");
  const info = PACKAGES.find((p) => p.id === pkg)!;

  const choose = useCallback(
    async (id: PackageId) => {
      if (id === pkg || busy) return;
      setBusy(true);
      setPkg(id);
      engine.store.getState().select(null);
      await engine.api.transitionTo(id, { levelId: "package", enterScale: 1.2 });
      setBusy(false);
    },
    [pkg, busy, engine],
  );

  const launched = useRef(false);
  const onLoaded = useCallback(() => {
    if (launched.current) return;
    launched.current = true;
    applyEngineTarget(engine, launch);
  }, [engine, launch]);

  const picker = <PackagePicker pkg={pkg} busy={busy} onChoose={choose} />;
  const parts = <FindPart pkg={pkg} />;
  const left = (
    <div className="space-y-4">
      {picker}
      <ViewLevels />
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
  const right = (
    <div>
      {parts}
      <PartInspector mode={mode} setMode={setMode} eyebrow="Packaging lab" title={info.label} summary={info.note} />
    </div>
  );
  return (
    <ThreeLab
      lab="packaging"
      section={PACKAGING_SECTION}
      engine={engine}
      // Fixed after mount: later package changes go through transitionTo.
      modelId={initial}
      onLoaded={onLoaded}
      note="Proportions are indicative and some layers are thickened so they can be seen; heat and signal flows are illustrations."
      viewportLabel={`${info.label} 3D model`}
      left={left}
      right={right}
      mobileTabs={[
        { id: "type", label: "Package", content: <div className="space-y-3">{picker}<ViewLevels /></div> },
        { id: "parts", label: "Parts", content: <div className="space-y-3">{parts}<HierarchyTree /></div> },
        { id: "layers", label: "Layers", content: <LayerControls /> },
        { id: "info", label: "Info", content: <PartInspector mode={mode} setMode={setMode} title={info.label} summary={info.note} /> },
      ]}
    />
  );
}

function PackagePicker({ pkg, busy, onChoose }: { pkg: PackageId; busy: boolean; onChoose(id: PackageId): void }) {
  return (
    <section>
      <PanelHeading>Package</PanelHeading>
      <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Package type">
        {PACKAGES.map((p) => (
          <LabButton key={p.id} role="radio" aria-checked={pkg === p.id} active={pkg === p.id} disabled={busy} onClick={() => onChoose(p.id)} className="h-auto min-h-8 py-1 text-[11px] leading-tight">
            {p.short}
          </LabButton>
        ))}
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
        {def.levels.map((l) => (
          <LabButton key={l.id} className="h-7 px-2 text-[11px]" active={levelId === l.id} title={l.description} onClick={() => api.setLevel(l.id)}>
            {l.name}
          </LabButton>
        ))}
      </div>
    </section>
  );
}

function FindPart({ pkg }: { pkg: PackageId }) {
  const api = useEngineApi();
  const selected = useExplorer((s) => s.selection.selectedId);
  const parts = PACKAGES.find((p) => p.id === pkg)!.parts;
  return (
    <section className="border-b border-border p-3" aria-label="Find a part">
      <PanelHeading>Find a part</PanelHeading>
      <div className="flex flex-wrap gap-1">
        {parts.map((p) => (
          <LabButton
            key={p.label}
            data-testid={`find-${p.label.toLowerCase().replace(/\s+/g, "-")}`}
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
