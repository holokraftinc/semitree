"use client";

import { BookmarkToggle } from "@/components/auth/BookmarkToggle";
import { getModel, materialInfo, useEngine, useEngineApi, useExplorer, useModelDefinition, type Fidelity } from "@/three";
import { cn } from "@/lib/utils/cn";
import { LabButton, Segmented } from "../engine/ui";
import { useChipExplorer } from "./explorerContext";
import { journeyLevel } from "./journey";
import { CHIP_INFO_TABS, ComponentInfoPanel, type InfoTab } from "../engine/ComponentInfoPanel";
import { IndiaConnection } from "./IndiaConnection";

export const FIDELITY_TEXT: Record<Fidelity, { label: string; detail: string }> = {
  schematic: { label: "Schematic", detail: "Arrangement is right; sizes and proportions are not to scale." },
  proportional: { label: "Proportions indicative", detail: "Roughly the right proportions for this kind of part, not an exact product." },
  "to-scale": { label: "To scale", detail: "Dimensions to scale for the stated device class." },
  computed: { label: "Computed", detail: "Values computed from a named physical model." },
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{children}</dd>
    </>
  );
}

/** Right panel of the chip explorer: the selected component, explained for beginners or engineers. */
export function Inspector() {
  const { mode, setMode, journey } = useChipExplorer();
  const level = journeyLevel(journey);
  return (
    <PartInspector
      mode={mode}
      setMode={setMode}
      eyebrow={`Level ${level.n} of 6`}
      title={level.title}
      summary={level.summary}
      tabs={CHIP_INFO_TABS}
      renderIndia={(modelId, componentId) => <IndiaConnection modelId={modelId} componentId={componentId} />}
    />
  );
}

/**
 * Generic inspector for any lab: the selected component's education text,
 * facts and actions, or (with nothing selected) a summary of the view.
 */
export function PartInspector({
  mode,
  setMode,
  eyebrow,
  title,
  summary,
  tabs,
  renderIndia,
}: {
  /** When set, a selected part is shown in the tabbed ComponentInfoPanel with these tabs. */
  tabs?: Array<{ id: InfoTab; label: string }>;
  renderIndia?: (modelId: string, componentId: string) => React.ReactNode;
  mode: "beginner" | "engineering";
  setMode(m: "beginner" | "engineering"): void;
  eyebrow?: string;
  title?: string;
  summary?: React.ReactNode;
}) {
  const def = useModelDefinition();
  const api = useEngineApi();
  const engine = useEngine();
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const isolated = useExplorer((s) => s.visualization.isolatedComponentId);

  if (!def) return null;
  const comps = getModel(def.id)?.components;
  const meta = selectedId ? comps?.get(selectedId) : undefined;

  if (!meta) {
    const fid = FIDELITY_TEXT[def.fidelity];
    return (
      <div className="space-y-3 p-3 text-xs" data-testid="inspector-empty">
        <div>
          {eyebrow && <p className="text-[11px] uppercase tracking-wider text-brand/80">{eyebrow}</p>}
          <h2 className="text-sm font-semibold text-foreground">{title ?? def.name}</h2>
        </div>
        <p className="leading-relaxed text-foreground/85">{summary ?? def.description}</p>
        <p className="rounded-md border border-border bg-muted/50 p-2 text-muted-foreground">
          Click any part in the view, or a name in the component list, to see what it is, what it&apos;s made of and how it&apos;s made.
        </p>
        <p className="text-[11px] text-muted-foreground">
          <span className="font-medium text-warning/90">{fid.label}.</span> {def.fidelityNote}
        </p>
      </div>
    );
  }

  if (tabs) {
    return (
      <div className="p-3">
        <BookmarkToggle type="model_component" id={`${def.id}:${meta.id}`} title={meta.name} noun="part" compact className="mb-2" />
        <ComponentInfoPanel mode={mode} setMode={setMode} tabs={tabs} renderIndia={renderIndia} onClose={() => api.select(null)} />
      </div>
    );
  }

  const edu = meta.edu;
  const mat = materialInfo(meta.material);
  const layer = def.layers.find((l) => l.id === meta.layerId);
  const parent = meta.parentId ? comps?.get(meta.parentId) : undefined;
  const children = meta.childIds.map((id) => comps?.get(id)).filter(Boolean);
  const related = (edu?.related ?? []).map((id) => comps?.get(id)).filter(Boolean);
  const fidelity = FIDELITY_TEXT[meta.fidelity ?? def.fidelity];

  return (
    <div className="space-y-3 p-3 text-xs" data-testid="info-panel">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-brand/80">{meta.category.replace("-", " ")}</p>
          <h2 className="text-sm font-semibold text-foreground">{meta.name}</h2>
        </div>
        <LabButton className="h-6 shrink-0 px-2" aria-label="Close details" onClick={() => api.select(null)}>
          ✕
        </LabButton>
      </div>

      <BookmarkToggle type="model_component" id={`${def.id}:${meta.id}`} title={meta.name} noun="part" compact />

      <Segmented
        label="Explanation level"
        value={mode}
        options={[
          { value: "beginner", label: "Beginner" },
          { value: "engineering", label: "Engineering" },
        ]}
        onChange={setMode}
      />

      {edu ? (
        <>
          <p className="leading-relaxed text-foreground" data-testid="explanation">{mode === "beginner" ? edu.beginner : edu.engineering}</p>
          <dl className="grid grid-cols-[5.5rem,1fr] gap-x-2 gap-y-1.5">
            <Row label="Purpose">{edu.purpose}</Row>
            {edu.function !== edu.purpose && <Row label="Function">{edu.function}</Row>}
            <Row label="Material">
              {mat.legend} <span className="text-muted-foreground">({mat.composition})</span>
            </Row>
            {edu.dimensions && <Row label="Size">{edu.dimensions}</Row>}
            {edu.process && <Row label="Made by">{edu.process}</Row>}
            {meta.facts?.map((f) => (
              <Row key={f.label} label={f.label}>
                {f.value}
              </Row>
            ))}
            {layer && <Row label="Layer">{layer.name}</Row>}
            <Row label="Accuracy">
              <span className={cn(meta.fidelity === "to-scale" ? "text-success" : "text-warning")}>{fidelity.label}</span>
            </Row>
          </dl>
        </>
      ) : (
        <p className="leading-relaxed text-foreground/85">{meta.description}</p>
      )}

      {(parent || children.length > 0 || related.length > 0) && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Related components</p>
          <div className="flex flex-wrap gap-1">
            {parent && (
              <LabButton className="h-6 px-2 text-[11px]" onClick={() => api.select(parent.id)}>
                ↑ {parent.name}
              </LabButton>
            )}
            {[...children, ...related.filter((r) => r!.id !== parent?.id && !meta.childIds.includes(r!.id))].map((c) => (
              <LabButton key={c!.id} className="h-6 px-2 text-[11px]" onClick={() => api.select(c!.id)}>
                {c!.name}
              </LabButton>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 border-t border-border pt-2">
        <LabButton onClick={() => api.focusComponent(meta.id)}>Focus</LabButton>
        <LabButton
          active={isolated === meta.id}
          onClick={() => engine.store.getState().isolateComponent(isolated === meta.id ? null : meta.id)}
        >
          {isolated === meta.id ? "Show all" : "Isolate"}
        </LabButton>
        <LabButton onClick={() => engine.store.getState().hideComponent(meta.id)}>Hide</LabButton>
      </div>
    </div>
  );
}
