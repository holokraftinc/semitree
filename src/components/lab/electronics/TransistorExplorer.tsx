"use client";

import { useCallback, useRef, useState } from "react";
import { applyEngineTarget, useLabLaunch } from "@/components/learn/LabLaunch";
import { createEngine, useEngineApi, useExplorer, useModelDefinition, type Engine } from "@/three";
import { LabButton } from "../engine/ui";
import { PartInspector } from "../chip/Inspector";
import { HierarchyTree, LayerControls } from "../chip/ExplorerPanels";
import { PanelHeading } from "./LabNav";
import { ThreeLab } from "./ThreeLab";
import { LabCompanion, ModelSpecs, useLesson } from "./LabCompanion";
import { TRANSISTOR_GUIDE, type TransistorAction } from "@/lib/labs/electronicsGuide";

/** The four transistor architectures of Lab 1. */
export const TRANSISTORS = [
  {
    id: "planar-mosfet",
    label: "Planar MOSFET",
    short: "Planar",
    channel: "channel",
    gateSides: "1 side (top)",
    shape: "Flat surface layer",
    era: "Mainstream until ≈ 22 nm-class nodes",
    note: "The gate controls the channel from above only, so at short lengths the drain starts to switch the channel too and leakage rises.",
  },
  {
    id: "finfet",
    label: "FinFET",
    short: "FinFET",
    channel: "fins",
    gateSides: "3 sides",
    shape: "Vertical fins",
    era: "≈ 16 nm to 3 nm-class nodes",
    note: "Standing the channel up as a fin lets the gate wrap three sides, restoring control. Drive strength comes in whole fins.",
  },
  {
    id: "gaa-nanowire",
    label: "Gate-all-around (nanowire)",
    short: "GAA nanowire",
    channel: "nanowires",
    gateSides: "All around (round)",
    shape: "Stacked round wires",
    era: "Research devices; the first gate-all-around form",
    note: "A round channel fully surrounded by the gate gives the most uniform control, but each thin wire carries little current.",
  },
  {
    id: "gaa-nanosheet",
    label: "Nanosheet (GAA)",
    short: "Nanosheet",
    channel: "nanosheets",
    gateSides: "All around (flat sheets)",
    shape: "Stacked wide sheets",
    era: "3 nm / 2 nm-class nodes onward",
    note: "Nanosheets are gate-all-around channels made wide and flat, so they carry more current than wires and their width can be tuned.",
  },
] as const;

export type TransistorId = (typeof TRANSISTORS)[number]["id"];

/** The parts the brief asks every model to expose, mapped to component ids. */
const ANATOMY = (channel: string) => [
  { label: "Source", id: "source" },
  { label: "Drain", id: "drain" },
  { label: "Gate", id: "gate" },
  { label: "Channel", id: channel },
  { label: "Gate dielectric", id: "gate-dielectric" },
  { label: "Substrate", id: "substrate" },
  { label: "Contacts", id: "source-contact" },
];

export function TransistorExplorer() {
  const [engine] = useState<Engine>(() => createEngine());
  const launch = useLabLaunch();
  // A lesson can open a given architecture, level and part (see labHref).
  const [initial] = useState<TransistorId>(() => TRANSISTORS.find((t) => t.id === launch.model)?.id ?? "finfet");
  const [arch, setArch] = useState<TransistorId>(initial);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"beginner" | "engineering">("beginner");
  const info = TRANSISTORS.find((t) => t.id === arch)!;

  const archRef = useRef(arch);
  const busyRef = useRef(false);
  const choose = useCallback(
    async (id: TransistorId) => {
      if (id === archRef.current || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      archRef.current = id;
      setArch(id);
      const levelId = engine.store.getState().model.levelId ?? "device";
      engine.store.getState().select(null);
      await engine.api.transitionTo(id, { levelId, enterScale: 1.35 });
      busyRef.current = false;
      setBusy(false);
    },
    [engine],
  );

  // Lesson steps switch architecture, explode, isolate a layer and focus a part.
  const applyLesson = useCallback(
    async (a: TransistorAction) => {
      if (a.model && a.model !== archRef.current) await choose(a.model);
      const s = engine.store.getState();
      if (a.isolate !== undefined) s.isolateLayer(a.isolate);
      if (a.explode === true) engine.api.explodeFully();
      else if (a.explode === false) engine.api.collapse();
      if (a.component) {
        const id = a.component === "channel" ? TRANSISTORS.find((t) => t.id === archRef.current)!.channel : a.component;
        engine.api.select(id);
        engine.api.focusComponent(id);
      }
    },
    [choose, engine],
  );
  const lesson = useLesson(TRANSISTOR_GUIDE, applyLesson);

  const launched = useRef(false);
  const onLoaded = useCallback(() => {
    if (launched.current) return;
    launched.current = true;
    applyEngineTarget(engine, launch);
  }, [engine, launch]);

  const picker = <ArchitecturePicker arch={arch} busy={busy} onChoose={choose} />;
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
  const anatomy = <Anatomy channel={info.channel} />;
  const specs = <ModelSpecs intro={<Comparison arch={arch} />} />;
  const companion = <LabCompanion guide={TRANSISTOR_GUIDE} nav={lesson} specs={specs} />;
  const right = (
    <div>
      {companion}
      {anatomy}
      <PartInspector mode={mode} setMode={setMode} eyebrow="Lab 1 · Transistor explorer" title={info.label} summary={info.note} />
    </div>
  );
  return (
    <ThreeLab
      lab="transistors"
      engine={engine}
      // Fixed after mount: later architecture changes go through transitionTo, not a prop change.
      modelId={initial}
      onLoaded={onLoaded}
      note="Proportions are indicative; current animations are illustrations, not simulations."
      viewportLabel={`${info.label} 3D model`}
      left={left}
      right={right}
      mobileTabs={[
        { id: "lesson", label: "Lesson", content: companion },
        { id: "type", label: "Type", content: <div className="space-y-3">{picker}<ViewLevels /></div> },
        { id: "parts", label: "Parts", content: <div className="space-y-3">{anatomy}<HierarchyTree /></div> },
        { id: "layers", label: "Layers", content: <LayerControls /> },
        { id: "info", label: "Info", content: <div><PartInspector mode={mode} setMode={setMode} title={info.label} summary={info.note} /></div> },
      ]}
    />
  );
}

function ArchitecturePicker({ arch, busy, onChoose }: { arch: TransistorId; busy: boolean; onChoose(id: TransistorId): void }) {
  return (
    <section>
      <PanelHeading>Architecture</PanelHeading>
      <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Transistor architecture">
        {TRANSISTORS.map((t) => (
          <LabButton key={t.id} role="radio" aria-checked={arch === t.id} active={arch === t.id} disabled={busy} onClick={() => onChoose(t.id)} className="h-auto min-h-8 py-1 text-[11px] leading-tight">
            {t.short}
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

function Anatomy({ channel }: { channel: string }) {
  const api = useEngineApi();
  const selected = useExplorer((s) => s.selection.selectedId);
  return (
    <section className="border-b border-border p-3" aria-label="Find a part">
      <PanelHeading>Find a part</PanelHeading>
      <div className="flex flex-wrap gap-1">
        {ANATOMY(channel).map((p) => (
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

function Comparison({ arch }: { arch: TransistorId }) {
  return (
    <section className="border-b border-border p-3" aria-label="Architecture comparison">
      <PanelHeading>Gate control compared</PanelHeading>
      <table className="w-full text-[11px]">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="pb-1 font-medium">Type</th>
            <th className="pb-1 font-medium">Gate wraps</th>
            <th className="pb-1 font-medium">Channel</th>
          </tr>
        </thead>
        <tbody>
          {TRANSISTORS.map((t) => (
            <tr key={t.id} className={t.id === arch ? "text-brand" : "text-muted-foreground"} aria-current={t.id === arch ? "true" : undefined}>
              <td className="py-0.5 pr-1 font-medium">{t.short}</td>
              <td className="py-0.5 pr-1">{t.gateSides}</td>
              <td className="py-0.5">{t.shape}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-[11px] text-muted-foreground">{TRANSISTORS.find((t) => t.id === arch)!.era}</p>
    </section>
  );
}
