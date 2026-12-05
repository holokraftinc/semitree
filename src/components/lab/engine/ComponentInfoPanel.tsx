"use client";

import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { getModel, materialInfo, useEngine, useEngineApi, useExplorer, useModelDefinition, type Fidelity } from "@/three";
import { cn } from "@/lib/utils/cn";
import { useContentLinks } from "../contentLinks";
import { LabButton, Segmented } from "./ui";

export type ExplanationMode = "beginner" | "engineering";
export type InfoTab =
  | "overview"
  | "structure"
  | "specs"
  | "how"
  | "related"
  | "function"
  | "material"
  | "manufacturing"
  | "engineering"
  | "india";

/** Default tabs (engine sandbox and other labs). */
export const INFO_TABS: Array<{ id: InfoTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "structure", label: "Structure" },
  { id: "specs", label: "Specifications" },
  { id: "how", label: "How It Works" },
  { id: "related", label: "Related" },
];

/** Tabs of the Inside a Chip lab: what, why, made of, how made, how it works, India. */
export const CHIP_INFO_TABS: Array<{ id: InfoTab; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "function", label: "Function" },
  { id: "material", label: "Material" },
  { id: "manufacturing", label: "Manufacturing" },
  { id: "engineering", label: "Engineering" },
  { id: "india", label: "India" },
];

export const FIDELITY: Record<Fidelity, { label: string; detail: string }> = {
  schematic: { label: "Schematic", detail: "The arrangement is right; sizes and proportions are not to scale." },
  proportional: { label: "Proportions indicative", detail: "Roughly the right proportions for this kind of part, not an exact product." },
  "to-scale": { label: "To scale", detail: "Dimensions to scale for the stated device class." },
  computed: { label: "Computed", detail: "Values computed from a named physical model." },
};

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{children}</dd>
    </>
  );
}

const chip = "h-6 px-2 text-[11px]";

/**
 * Reusable information panel for the selected component of any engine model:
 * five tabs (Overview, Structure, Specifications, How It Works, Related
 * Concepts) and a beginner / engineering switch. Content comes from the
 * component metadata (`description`, `edu`, `facts`, `content`); lesson and
 * glossary links come from ContentLinksProvider.
 */
export function ComponentInfoPanel({
  mode: modeProp,
  setMode: setModeProp,
  actions = true,
  className,
  tabs = INFO_TABS,
  renderIndia,
  onClose,
}: {
  /** Which tabs to show, in order. */
  tabs?: Array<{ id: InfoTab; label: string }>;
  /** Content of the "india" tab. */
  renderIndia?: (modelId: string, componentId: string) => ReactNode;
  /** Shows a close button in the header. */
  onClose?: () => void;
  mode?: ExplanationMode;
  setMode?: (m: ExplanationMode) => void;
  /** Show Focus / Isolate / Hide actions. */
  actions?: boolean;
  className?: string;
}) {
  const def = useModelDefinition();
  const api = useEngineApi();
  const engine = useEngine();
  const links = useContentLinks();
  const selectedId = useExplorer((s) => s.selection.selectedId);
  const isolated = useExplorer((s) => s.visualization.isolatedComponentId);
  const [ownMode, setOwnMode] = useState<ExplanationMode>("beginner");
  const [tabState, setTab] = useState<InfoTab>(tabs[0]?.id ?? "overview");
  const tab = tabs.some((t) => t.id === tabState) ? tabState : tabs[0]?.id ?? "overview";
  const uid = useId();
  const mode = modeProp ?? ownMode;
  const setMode = setModeProp ?? setOwnMode;

  if (!def || !selectedId) return null;
  const comps = getModel(def.id)?.components;
  const meta = comps?.get(selectedId);
  if (!meta) return null;

  const edu = meta.edu;
  const mat = materialInfo(meta.material);
  const layer = def.layers.find((l) => l.id === meta.layerId);
  const parent = meta.parentId ? comps?.get(meta.parentId) : undefined;
  const children = meta.childIds.map((id) => comps?.get(id)).filter((c): c is NonNullable<typeof c> => Boolean(c));
  const related = (edu?.related ?? [])
    .map((id) => comps?.get(id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const connections = (meta.connections ?? []).map((k) => ({ ...k, to: comps?.get(k.toId) })).filter((k) => k.to);
  const lessons = (meta.content?.lessons ?? []).map((r) => ({ ref: r, link: links.lessons[r] })).filter((l) => l.link);
  const glossary = (meta.content?.glossary ?? []).map((g) => ({ id: g, link: links.glossary[g] })).filter((g) => g.link);
  const fidelity = FIDELITY[meta.fidelity ?? def.fidelity];
  const engineering = mode === "engineering";

  const made = edu?.process;
  const body: Record<InfoTab, ReactNode> = {
    function: (
      <dl className="grid grid-cols-[5.5rem,1fr] gap-x-2 gap-y-1.5" data-testid="function">
        <Row label="Why it exists">{edu?.purpose ?? meta.description}</Row>
        {edu && edu.function !== edu.purpose && <Row label="What it does">{edu.function}</Row>}
        {connections.map((k) => (
          <Row key={k.toId} label={k.label}>
            <button type="button" className="text-brand underline-offset-2 hover:underline" onClick={() => api.select(k.toId)}>
              {k.to!.name}
            </button>
          </Row>
        ))}
      </dl>
    ),
    material: (
      <dl className="grid grid-cols-[5.5rem,1fr] gap-x-2 gap-y-1.5" data-testid="material">
        <Row label="Made of">{mat.legend}</Row>
        <Row label="Composition">{mat.composition}</Row>
        {layer && <Row label="Layer">{layer.name}</Row>}
        {parent && (
          <Row label="Part of">
            <button type="button" className="text-brand underline-offset-2 hover:underline" onClick={() => api.select(parent.id)}>
              {parent.name}
            </button>
          </Row>
        )}
        <p className="col-span-2 text-[11px] text-muted-foreground">Colours in the model are a material legend, not the real appearance.</p>
      </dl>
    ),
    manufacturing: (
      <div className="space-y-2" data-testid="manufacturing">
        <p className="leading-relaxed text-foreground">{made ?? "How this part is made is not described yet."}</p>
      </div>
    ),
    engineering: (
      <div className="space-y-2" data-testid="engineering">
        {edu && <p className="leading-relaxed text-foreground">{edu.engineering}</p>}
        <dl className="grid grid-cols-[5.5rem,1fr] gap-x-2 gap-y-1.5">
          {meta.facts?.map((f) => (
            <Row key={f.label} label={f.label}>
              {f.value}
            </Row>
          ))}
          {edu?.dimensions && <Row label="Size">{edu.dimensions}</Row>}
          <Row label="Accuracy">
            <span className={meta.fidelity === "to-scale" ? "text-success" : "text-warning"}>{fidelity.label}.</span>{" "}
            <span className="text-muted-foreground">{fidelity.detail}</span>
          </Row>
        </dl>
      </div>
    ),
    india: <div data-testid="india">{renderIndia ? renderIndia(def.id, meta.id) : null}</div>,
    overview: (
      <div className="space-y-2">
        <p className="leading-relaxed text-foreground" data-testid="explanation">
          {edu ? (engineering ? edu.engineering : edu.beginner) : meta.description}
        </p>
        {edu && (
          <dl className="grid grid-cols-[5.5rem,1fr] gap-x-2 gap-y-1.5">
            <Row label="What it is">{meta.description}</Row>
            <Row label="Why it exists">{edu.purpose}</Row>
          </dl>
        )}
      </div>
    ),
    structure: (
      <div className="space-y-2">
        <dl className="grid grid-cols-[5.5rem,1fr] gap-x-2 gap-y-1.5">
          <Row label="Type">{meta.category.replace(/-/g, " ")}</Row>
          {layer && <Row label="Layer">{layer.name}</Row>}
          <Row label="Material">
            {mat.legend} <span className="text-muted-foreground">({mat.composition})</span>
          </Row>
          {engineering && <Row label="Id">{meta.id}</Row>}
        </dl>
        {parent && (
          <p className="flex flex-wrap items-center gap-1">
            <span className="text-muted-foreground">Part of</span>
            <LabButton className={chip} onClick={() => api.select(parent.id)}>
              ↑ {parent.name}
            </LabButton>
          </p>
        )}
        {children.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-muted-foreground">Contains</span>
            {children.map((c) => (
              <LabButton key={c.id} className={chip} onClick={() => api.select(c.id)}>
                {c.name}
              </LabButton>
            ))}
          </div>
        )}
        {layer && (
          <LabButton className={chip} onClick={() => engine.store.getState().setLayerExplosion(layer.id, 1)}>
            Pull this layer out
          </LabButton>
        )}
      </div>
    ),
    specs: (
      <dl className="grid grid-cols-[5.5rem,1fr] gap-x-2 gap-y-1.5" data-testid="specs">
        {meta.facts?.map((f) => (
          <Row key={f.label} label={f.label}>
            {f.value}
          </Row>
        ))}
        {edu?.dimensions && <Row label="Size">{edu.dimensions}</Row>}
        <Row label="Material">{mat.composition}</Row>
        <Row label="Accuracy">
          <span className={meta.fidelity === "to-scale" ? "text-success" : "text-warning"}>{fidelity.label}.</span>{" "}
          <span className="text-muted-foreground">{fidelity.detail}</span>
        </Row>
        {!meta.facts?.length && !edu?.dimensions && (
          <p className="col-span-2 text-muted-foreground">No measured values are given for this part; the model shows its arrangement.</p>
        )}
      </dl>
    ),
    how: (
      <div className="space-y-2">
        {edu ? (
          <>
            <p className="leading-relaxed text-foreground">{edu.function}</p>
            {engineering && edu.engineering !== edu.function && <p className="leading-relaxed text-foreground/85">{edu.engineering}</p>}
            {edu.process && (
              <dl className="grid grid-cols-[5.5rem,1fr] gap-x-2 gap-y-1.5">
                <Row label="How it's made">{edu.process}</Row>
              </dl>
            )}
          </>
        ) : (
          <p className="leading-relaxed text-foreground/85">{meta.description}</p>
        )}
        {connections.length > 0 && (
          <ul className="space-y-1">
            {connections.map((k) => (
              <li key={k.toId}>
                <span className="text-muted-foreground">{k.label}: </span>
                <button type="button" className="text-brand underline-offset-2 hover:underline" onClick={() => api.select(k.toId)}>
                  {k.to!.name}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    ),
    related: (
      <div className="space-y-3" data-testid="related">
        {related.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Related parts</p>
            <div className="flex flex-wrap gap-1">
              {related.map((c) => (
                <LabButton key={c.id} className={chip} onClick={() => api.select(c.id)}>
                  {c.name}
                </LabButton>
              ))}
            </div>
          </div>
        )}
        {lessons.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Lessons</p>
            <ul className="space-y-1">
              {lessons.map((l) => (
                <li key={l.ref}>
                  <Link href={l.link!.href} className="font-medium text-brand underline-offset-2 hover:underline">
                    {l.link!.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {glossary.length > 0 && (
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Glossary</p>
            <p className="flex flex-wrap gap-x-3 gap-y-1">
              {glossary.map((g) => (
                <Link key={g.id} href={g.link!.href} className="text-brand underline-offset-2 hover:underline">
                  {g.link!.title}
                </Link>
              ))}
            </p>
          </div>
        )}
        {related.length + lessons.length + glossary.length === 0 && (
          <p className="text-muted-foreground">No related lessons are linked to this part yet.</p>
        )}
      </div>
    ),
  };

  return (
    <div className={cn("space-y-3 text-xs", className)} data-testid="info-panel" data-tab={tab}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-brand/80">{meta.category.replace(/-/g, " ")}</p>
          <h3 className="text-sm font-semibold text-foreground">{meta.name}</h3>
        </div>
        {onClose && (
          <LabButton className="h-6 shrink-0 px-2" aria-label="Close details" onClick={onClose}>
            ✕
          </LabButton>
        )}
      </div>

      <Segmented
        label="Explanation level"
        value={mode}
        options={[
          { value: "beginner", label: "Beginner" },
          { value: "engineering", label: "Engineering" },
        ]}
        onChange={setMode}
      />

      <div role="tablist" aria-label="Component information" className="flex flex-wrap gap-1 border-b border-border pb-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`${uid}-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`${uid}-panel`}
            onClick={() => setTab(t.id)}
            className={cn(
              "rounded-md px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              tab === t.id ? "bg-brand/10 text-brand" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-tab-${tab}`}>
        {body[tab]}
      </div>

      {actions && (
        <div className="flex flex-wrap gap-1.5 border-t border-border pt-2">
          <LabButton onClick={() => api.focusComponent(meta.id)}>Focus camera</LabButton>
          <LabButton
            active={isolated === meta.id}
            onClick={() => engine.store.getState().isolateComponent(isolated === meta.id ? null : meta.id)}
          >
            {isolated === meta.id ? "Show others" : "Isolate"}
          </LabButton>
          <LabButton onClick={() => engine.store.getState().hideComponent(meta.id)}>Hide</LabButton>
        </div>
      )}
    </div>
  );
}
