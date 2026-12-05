"use client";

import { useCallback, useState, type ReactNode } from "react";
import { useModelDefinition } from "@/three";
import type { LabGuide } from "@/lib/labs/electronicsGuide";
import { cn } from "@/lib/utils/cn";
import { LabButton } from "../engine/ui";
import { FIDELITY } from "../engine/ComponentInfoPanel";
import { PanelHeading } from "./LabNav";

/**
 * Lesson navigation, examples and specifications for one electronics lab
 * (the "Learn Arduino" pattern of the Phase 4 brief): the workspace stays in
 * the middle, this panel walks through it.
 */

export interface LessonNav {
  index: number;
  /** Whether the current step's action has been applied yet. */
  applied: boolean;
  go(index: number): void;
}

/** Lesson position. Moving to a step applies its action; the first step waits for "Show me" so a lesson link's view is kept. */
export function useLesson<A>(guide: LabGuide<A>, apply: (action: A) => void): LessonNav {
  const [index, setIndex] = useState(0);
  const [applied, setApplied] = useState(false);
  const go = useCallback(
    (i: number) => {
      const k = Math.max(0, Math.min(guide.lessons.length - 1, i));
      setIndex(k);
      setApplied(true);
      apply(guide.lessons[k].action);
    },
    [guide, apply],
  );
  return { index, applied, go };
}

export interface CompanionTab {
  id: string;
  label: string;
  content: ReactNode;
}

export function LabCompanion<A>({
  guide,
  nav,
  specs,
  extraTabs = [],
  className,
}: {
  guide: LabGuide<A>;
  nav: LessonNav;
  specs: ReactNode;
  extraTabs?: CompanionTab[];
  className?: string;
}) {
  const [tab, setTab] = useState("lesson");
  const tabs: CompanionTab[] = [
    { id: "lesson", label: "Lesson", content: <LessonView guide={guide} nav={nav} /> },
    ...extraTabs,
    { id: "examples", label: "Examples", content: <Examples guide={guide} /> },
    { id: "specs", label: "Specs", content: specs },
  ];
  return (
    <section className={cn("border-b border-border", className)} data-testid="lab-companion" aria-label="Lesson, examples and specifications">
      <div role="tablist" aria-label="Lab guide" className="flex gap-0.5 border-b border-border px-2 pt-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            data-testid={`companion-tab-${t.id}`}
            onClick={() => setTab(t.id)}
            className={cn("-mb-px rounded-t-md border-b-2 px-2 py-1 text-xs", tab === t.id ? "border-brand font-semibold text-brand" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="p-3" data-testid={`companion-panel-${tab}`}>
        {tabs.find((t) => t.id === tab)?.content}
      </div>
    </section>
  );
}

function LessonView<A>({ guide, nav }: { guide: LabGuide<A>; nav: LessonNav }) {
  const n = guide.lessons.length;
  const step = guide.lessons[nav.index];
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-brand" data-testid="lesson-count">
          Step {nav.index + 1} of {n}
        </p>
        <ol className="flex gap-0.5" aria-label="Lesson steps">
          {guide.lessons.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                aria-label={`Step ${i + 1}: ${s.title}`}
                aria-current={i === nav.index ? "step" : undefined}
                onClick={() => nav.go(i)}
                className={cn("block h-1.5 w-3 rounded-full", i === nav.index ? "bg-brand" : i < nav.index ? "bg-brand/40" : "bg-muted")}
              />
            </li>
          ))}
        </ol>
      </div>
      <h3 className="text-sm font-semibold text-foreground" data-testid="lesson-title">
        {step.title}
      </h3>
      <p className="leading-relaxed text-foreground/85" data-testid="lesson-body">
        {step.body}
      </p>
      {step.tryIt && (
        <p className="rounded-md border border-brand/25 bg-brand/5 px-2 py-1.5 text-foreground/85">
          <span className="font-semibold text-brand">Try: </span>
          {step.tryIt}
        </p>
      )}
      <div className="flex gap-1 pt-1">
        <LabButton className="h-7 px-2 text-[11px]" disabled={nav.index === 0} onClick={() => nav.go(nav.index - 1)} data-testid="lesson-prev">
          Previous
        </LabButton>
        {!nav.applied && (
          <LabButton className="h-7 px-2 text-[11px]" onClick={() => nav.go(nav.index)} data-testid="lesson-show">
            Show me
          </LabButton>
        )}
        <LabButton className="ml-auto h-7 border-brand/60 px-2 text-[11px]" disabled={nav.index === n - 1} onClick={() => nav.go(nav.index + 1)} data-testid="lesson-next">
          Next
        </LabButton>
      </div>
    </div>
  );
}

function Examples<A>({ guide }: { guide: LabGuide<A> }) {
  return (
    <ul className="space-y-3 text-xs" data-testid="examples">
      {guide.examples.map((e) => (
        <li key={e.title}>
          <p className="font-semibold text-foreground">{e.title}</p>
          <p className="mt-0.5 leading-relaxed text-foreground/85">{e.body}</p>
        </li>
      ))}
    </ul>
  );
}

/** A label/value table for the Specs tab. */
export function SpecTable({ rows, note }: { rows: Array<[string, ReactNode]>; note?: ReactNode }) {
  return (
    <div className="space-y-2" data-testid="specs">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {rows.map(([k, v], i) => (
          <div key={`${k}-${i}`} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-right text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
      {note && <p className="text-[11px] leading-relaxed text-muted-foreground">{note}</p>}
    </div>
  );
}

/** Specifications of the loaded 3D model, read from its component facts. */
export function ModelSpecs({ intro }: { intro?: ReactNode }) {
  const def = useModelDefinition();
  if (!def) return <p className="text-xs text-muted-foreground">Loading…</p>;
  const rows: Array<[string, ReactNode]> = [["Accuracy", FIDELITY[def.fidelity].label]];
  for (const c of def.components) for (const f of c.facts ?? []) rows.push([`${c.name}: ${f.label}`, f.value]);
  return (
    <div className="space-y-2">
      {intro}
      <PanelHeading>{def.name}</PanelHeading>
      <SpecTable rows={rows} note={def.fidelityNote} />
    </div>
  );
}
