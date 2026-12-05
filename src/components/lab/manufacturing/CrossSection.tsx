"use client";

import { useMemo, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { SLICE_Z, WIDTH, sliceRects, topography, type FabState, type RenderMaterial } from "@/lib/lab/fab/process";

/** 2D colours and names for the cross-section. They follow the 3D material colours. */
export const SECTION_MATERIALS: Array<{ id: RenderMaterial; label: string; color: string; group: string }> = [
  /* eslint-disable no-restricted-syntax -- data colours: one per material, the same in both themes */
  { id: "substrate", label: "p-type silicon", color: "#b85a5a", group: "Silicon" },
  { id: "n-plus", label: "n⁺ silicon (source/drain)", color: "#4a78c8", group: "Silicon" },
  { id: "oxide", label: "Thermal oxide (SiO₂)", color: "#c9dcea", group: "Oxide" },
  { id: "resist", label: "Photoresist", color: "#d9467a", group: "Photoresist" },
  { id: "resist-exposed", label: "Exposed photoresist", color: "#f7b3cc", group: "Photoresist" },
  { id: "gate-dielectric", label: "Gate dielectric (HfO₂)", color: "#e6b450", group: "Deposited films" },
  { id: "poly", label: "Polysilicon", color: "#8c8379", group: "Deposited films" },
  { id: "spacer", label: "Silicon nitride", color: "#7fa88f", group: "Deposited films" },
  { id: "ild", label: "Deposited oxide (PMD)", color: "#7fa6c4", group: "Deposited films" },
  { id: "imd", label: "Low-k dielectric (IMD)", color: "#a9c9d9", group: "Deposited films" },
  { id: "liner", label: "Ti/TiN liner", color: "#c9a24a", group: "Metals" },
  { id: "tungsten", label: "Tungsten", color: "#9aa3ad", group: "Metals" },
  { id: "barrier", label: "TaN/Ta barrier", color: "#5d6878", group: "Metals" },
  { id: "copper", label: "Copper", color: "#c77a48", group: "Metals" },
/* eslint-enable no-restricted-syntax */
];
const COLOR = Object.fromEntries(SECTION_MATERIALS.map((m) => [m.id, m.color])) as Record<RenderMaterial, string>;
export const MATERIAL_LABEL = Object.fromEntries(SECTION_MATERIALS.map((m) => [m.id, m.label])) as Record<RenderMaterial, string>;
const LABEL = Object.fromEntries(SECTION_MATERIALS.map((m) => [m.id, m.label])) as Record<RenderMaterial, string>;

export function useMaterialToggles() {
  const [hidden, setHidden] = useState<Set<RenderMaterial>>(() => new Set());
  const toggle = (m: RenderMaterial) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(m)) n.delete(m);
      else n.add(m);
      return n;
    });
  return { hidden, toggle, showAll: () => setHidden(new Set()) };
}

/** Materials present in any of the given states, in legend order. */
export function presentMaterials(states: FabState[]): RenderMaterial[] {
  const seen = new Set<RenderMaterial>();
  for (const s of states) for (const r of sliceRects(s)) seen.add(r.m);
  return SECTION_MATERIALS.map((m) => m.id).filter((m) => seen.has(m));
}

/**
 * One cross-section through the device (a cut at z = 300 nm, through the
 * source and drain contacts). Vertical and horizontal scales are equal.
 */
export function CrossSectionView({
  state,
  hidden,
  label,
  yRange,
  testId,
  highlightChange,
  onPick,
  picked,
}: {
  state: FabState;
  hidden: Set<RenderMaterial>;
  label?: string;
  /** [bottom, top] in nm; shared between before and after so they line up. */
  yRange: [number, number];
  testId?: string;
  /** Outline regions that differ from this state (for the "after" view). */
  highlightChange?: FabState;
  /** Make regions clickable (used by quiz questions); called with the material clicked. */
  onPick?(m: RenderMaterial): void;
  /** Material to outline as picked. */
  picked?: RenderMaterial | null;
}) {
  const rects = useMemo(() => sliceRects(state), [state]);
  const [y0, y1] = yRange;
  const h = y1 - y0;
  const Y = (y: number) => y1 - y;
  const shown = rects.filter((r) => !hidden.has(r.m));
  const changed = useMemo(() => {
    if (!highlightChange) return [];
    const before = new Set(sliceRects(highlightChange).map((r) => `${r.m}|${r.x0}|${r.x1}|${r.y0}|${r.y1}`));
    return rects.filter((r) => !before.has(`${r.m}|${r.x0}|${r.x1}|${r.y0}|${r.y1}`) && !hidden.has(r.m));
  }, [highlightChange, rects, hidden]);
  const desc = [...new Set(shown.map((r) => LABEL[r.m]))].join(", ");
  return (
    <figure className="space-y-1" data-testid={testId}>
      {label && <figcaption className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</figcaption>}
      <svg viewBox={`0 0 ${WIDTH} ${h}`} className="w-full rounded border border-border bg-background" role="img" aria-label={`Cross-section${label ? ` ${label.toLowerCase()}` : ""}: ${desc || "nothing shown"}`} data-materials={[...new Set(shown.map((r) => r.m))].join(" ")}>
        {shown.map((r, k) => (
          <rect
            key={k}
            x={r.x0}
            y={Y(r.y1)}
            width={r.x1 - r.x0}
            height={Math.max(0.5, r.y1 - r.y0)}
            fill={COLOR[r.m]}
            fillOpacity={picked && picked !== r.m ? 0.55 : 1}
            shapeRendering="crispEdges"
            data-m={r.m}
            onClick={onPick ? () => onPick(r.m) : undefined}
            className={onPick ? "cursor-pointer" : undefined}
          />
        ))}
        {picked &&
          shown
            .filter((r) => r.m === picked)
            .map((r, k) => <rect key={`p${k}`} x={r.x0} y={Y(r.y1)} width={r.x1 - r.x0} height={Math.max(0.5, r.y1 - r.y0)} fill="none" stroke="rgb(var(--brand))" strokeWidth={5} pointerEvents="none" />)}
        {changed.map((r, k) => (
          // eslint-disable-next-line no-restricted-syntax -- highlight for the step being changed, the same in both themes
          <rect key={`c${k}`} x={r.x0} y={Y(r.y1)} width={r.x1 - r.x0} height={Math.max(0.5, r.y1 - r.y0)} fill="none" stroke="#fde047" strokeWidth={4} strokeDasharray="10 6" />
        ))}
        {/* Original surface and a 200 nm scale bar. */}
        <line x1={0} x2={WIDTH} y1={Y(0)} y2={Y(0)} stroke="rgb(var(--foreground))" strokeOpacity={0.35} strokeDasharray="12 10" strokeWidth={3} />
        <g transform={`translate(${WIDTH - 260}, ${h - 40})`}>
          <rect x={-10} y={-34} width={250} height={56} rx={8} fill="rgb(var(--card))" fillOpacity={0.75} />
          <line x1={0} x2={200} y1={0} y2={0} stroke="rgb(var(--foreground))" strokeWidth={6} />
          <text x={100} y={-10} fill="rgb(var(--foreground))" fontSize={30} textAnchor="middle">
            200 nm
          </text>
        </g>
      </svg>
    </figure>
  );
}

/** Shared vertical range for a set of states. */
export function sectionRange(states: FabState[]): [number, number] {
  let top = 300;
  let bottom = 0;
  for (const s of states) {
    const t = topography(s);
    top = Math.max(top, t.max + 140);
    bottom = Math.min(bottom, Math.min(...Array.from(s.si)) - 320);
  }
  return [bottom, top];
}

/** Toggle buttons for the materials in the section. */
export function MaterialToggles({ materials, hidden, toggle, showAll }: { materials: RenderMaterial[]; hidden: Set<RenderMaterial>; toggle(m: RenderMaterial): void; showAll(): void }) {
  return (
    <div>
      <ul className="grid grid-cols-1 gap-0.5 sm:grid-cols-2" aria-label="Materials in the cross-section">
        {materials.map((m) => (
          <li key={m}>
            <button
              type="button"
              aria-pressed={!hidden.has(m)}
              onClick={() => toggle(m)}
              data-testid={`toggle-${m}`}
              className={cn("flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11px]", hidden.has(m) ? "text-muted-foreground line-through" : "text-foreground hover:bg-muted")}
            >
              <span className="inline-block h-3 w-3 shrink-0 rounded-sm border border-border" style={{ background: hidden.has(m) ? "transparent" : COLOR[m] }} />
              {LABEL[m]}
            </button>
          </li>
        ))}
      </ul>
      {hidden.size > 0 && (
        <button type="button" onClick={showAll} className="mt-1 text-[11px] text-brand underline underline-offset-2">
          Show all materials
        </button>
      )}
      <p className="mt-1 text-[11px] text-muted-foreground">Cut at z = {SLICE_Z} nm, through the source and drain contacts. Dashed line: the original silicon surface.</p>
    </div>
  );
}
