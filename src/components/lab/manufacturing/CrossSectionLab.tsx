"use client";

import { useMemo, useRef, useState } from "react";
import { useLabLaunch } from "@/components/learn/LabLaunch";
import { ALL_STEPS, FlowRunner, STAGES, defaultValues } from "@/lib/lab/fab/flow";
import { LabButton } from "../engine/ui";
import { LabNav, PanelHeading } from "../electronics/LabNav";
import { CrossSectionView, MaterialToggles, presentMaterials, sectionRange, useMaterialToggles } from "./CrossSection";
import { DopingProfile } from "./DopingProfile";
import { MANUFACTURING_SECTION } from "./labs";

/** Steps that change the cross-section (stages 3 to 9), in flow order. */
const FAB_STEPS = ALL_STEPS.map((s, i) => ({ ...s, i })).filter((s) => s.step.fab);

/**
 * The example flow as a 2D cross-section: scrub through every step that
 * changes the wafer and switch individual materials on and off.
 */
export function CrossSectionLab() {
  const runner = useRef(new FlowRunner(128));
  const values = useMemo(() => defaultValues(), []);
  // A lesson can open a given step (see labHref).
  const launch = useLabLaunch();
  const [k, setK] = useState(() => Math.max(0, FAB_STEPS.findIndex((s) => s.step.id === launch.step)));
  const toggles = useMaterialToggles();
  const cur = FAB_STEPS[k];
  const before = useMemo(() => runner.current.after(values, cur.i - 1), [values, cur.i]);
  const after = useMemo(() => runner.current.after(values, cur.i), [values, cur.i]);
  // One shared vertical range for the whole flow, so nothing jumps while scrubbing.
  const all = useMemo(() => FAB_STEPS.map((s) => runner.current.after(values, s.i)), [values]);
  const range = useMemo(() => sectionRange([all[0], ...all]), [all]);
  const materials = useMemo(() => presentMaterials(all), [all]);
  const doping = cur.i >= ALL_STEPS.findIndex((s) => s.step.level === "implant");

  return (
    <div className="min-h-[calc(100dvh-4rem)] bg-background text-foreground">
      <LabNav current="cross-section" section={MANUFACTURING_SECTION} note="A simplified 2.5-D process emulator, not a TCAD simulation." />
      <div className="mx-auto grid max-w-6xl gap-4 p-4 lg:grid-cols-[1fr_18rem]">
        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-card/60 p-3">
            <p className="text-[11px] uppercase tracking-wider text-brand/80">
              Stage {cur.stage.n} · {cur.stage.short} · step {k + 1} of {FAB_STEPS.length}
            </p>
            <h2 className="text-base font-semibold text-foreground" data-testid="xs-title">
              {cur.step.title}
            </h2>
            <label htmlFor="xs-scrub" className="mt-2 block text-xs text-muted-foreground">
              Step through the flow
            </label>
            <input id="xs-scrub" type="range" min={0} max={FAB_STEPS.length - 1} step={1} value={k} onChange={(e) => setK(Number(e.target.value))} className="w-full accent-brand" data-testid="xs-scrub" aria-valuetext={cur.step.title} />
            <div className="mt-1 flex flex-wrap gap-1" aria-label="Jump to a stage">
              {STAGES.filter((st) => FAB_STEPS.some((s) => s.stage.n === st.n)).map((st) => (
                <LabButton key={st.id} className="h-6 px-2 text-[11px]" active={cur.stage.n === st.n} onClick={() => setK(FAB_STEPS.findIndex((s) => s.stage.n === st.n))}>
                  {st.n} {st.short}
                </LabButton>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <LabButton onClick={() => setK(Math.max(0, k - 1))} disabled={k === 0} data-testid="xs-prev">
                ‹ Back
              </LabButton>
              <LabButton onClick={() => setK(Math.min(FAB_STEPS.length - 1, k + 1))} disabled={k === FAB_STEPS.length - 1} data-testid="xs-next" active>
                Next ›
              </LabButton>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-foreground/85" data-testid="xs-change">{cur.step.change}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <CrossSectionView state={before} hidden={toggles.hidden} label="Before this step" yRange={range} testId="xs-before" />
            <CrossSectionView state={after} hidden={toggles.hidden} label="After this step" yRange={range} testId="xs-after" highlightChange={before} />
          </div>
          <p className="text-[11px] text-muted-foreground">Yellow dashes outline what this step added or reshaped.</p>
        </div>
        <aside className="space-y-4" aria-label="Materials">
          <section>
            <PanelHeading>Materials</PanelHeading>
            <MaterialToggles materials={materials} {...toggles} />
          </section>
          {doping && <DopingProfile state={after} />}
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            The cut is 1.6 µm wide and drawn at equal horizontal and vertical scale. Films thinner than 8 nm are drawn at 8 nm so they stay visible. Only one
            example device is built; open the process explorer to change the settings of each step.
          </p>
        </aside>
      </div>
    </div>
  );
}
