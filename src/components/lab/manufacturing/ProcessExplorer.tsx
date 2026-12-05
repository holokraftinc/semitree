"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyEngineTarget, useLabLaunch } from "@/components/learn/LabLaunch";
import { createEngine, useExplorer, type Engine, type ModelParams } from "@/three";
import { WAFER_NOMINAL } from "@/three/models/fab/wafer.meta";
import { cn } from "@/lib/utils/cn";
import { ALL_STEPS, FlowRunner, STAGES, context, defaultValues, formatSci, stepIndex, type FlowValues, type ParamSpec, type ParamValue, type ProcessStep, type Stage } from "@/lib/lab/fab/flow";
import { MASKS, toBoxes, type FabState } from "@/lib/lab/fab/process";
import { BINS, DEFECT_TYPES, classifyWafer, type Bin, type DefectType, type WaferTestResult } from "@/lib/lab/fab/waferTest";
import type { WaferDiameter } from "@/lib/lab/fab/physics";
import { LabButton, Segmented, Slider } from "../engine/ui";
import { PartInspector } from "../chip/Inspector";
import { LayerControls } from "../chip/ExplorerPanels";
import { PanelHeading } from "../electronics/LabNav";
import { ThreeLab } from "../electronics/ThreeLab";
import { CrossSectionView, MaterialToggles, presentMaterials, sectionRange, useMaterialToggles } from "./CrossSection";
import { DopingProfile } from "./DopingProfile";
import { MANUFACTURING_SECTION } from "./labs";
import { FAB_MODULES, LITHO_TARGETS, fabModule, fabModuleHref, type FabModule } from "@/lib/labs/fabModules";
import { withLocalRecord } from "@/lib/labs/quizRecords";
import { LearningRecorderProvider, QuizPlayer, useLearningRecorder } from "@/components/learn/platform/QuizPlayer";

type View = "before" | "after";
type Mode = "beginner" | "engineering";

const BIN_CHAR: Record<Bin, string> = { pass: "p", defect: "f", parametric: "m", edge: "e" };
const DEFECT_ORDER = Object.keys(DEFECT_TYPES) as DefectType[];
const PLAY_FRAMES = 12;
const PLAY_MS = 220;

export const diameterOf = (values: FlowValues) => Number(context(values, "melt").str("diameter")) as WaferDiameter;

/** The wafer test result for the current settings of stage 10 (deterministic). */
export function testResult(values: FlowValues): WaferTestResult {
  return classifyWafer({ diameter: diameterOf(values), die: context(values, "probe").num("die"), density: context(values, "inspect").num("density"), seed: 7 });
}

/** Which 3D model, parameters and level show a step at a given progress. */
export function viewFor(step: ProcessStep, values: FlowValues, cell: FabState | null, progress: number, test: WaferTestResult | null): { modelId: string; params: ModelParams; levelId: string } {
  const d = diameterOf(values);
  if (step.model === "crystal-growth") return { modelId: `crystal-growth-${d}`, params: { d, phase: step.level, progress }, levelId: step.level };
  if (step.model === "wafer-prep")
    return {
      modelId: `wafer-prep-${d}`,
      params: { d, phase: step.level, progress, kerf: context(values, "slice").num("kerf"), thickness: WAFER_NOMINAL[d].thicknessUm },
      levelId: step.level,
    };
  if (step.model === "process-cell") {
    const s = cell!;
    const mask = s.mask ? { rects: MASKS[s.mask].clear.flat(), invert: !!MASKS[s.mask].invert, shift: s.maskShift } : null;
    return { modelId: "process-cell", params: { boxes: toBoxes(s) as unknown as ModelParams[string], mask, pad: step.level === "cmp" && progress > 0 && progress < 1 }, levelId: step.level };
  }
  // Inspection and test on the whole wafer.
  const t = test!;
  const die = context(values, "probe").num("die");
  const n = t.layout.dies.length;
  let bins = "u".repeat(n);
  let probe = -1;
  let inspected = 1;
  if (step.level === "inspect") inspected = progress;
  if (step.level === "probe") {
    // Dies are tested one after another; reveal bins up to the probe position.
    const order = t.layout.dies.map((_, i) => i).filter((i) => t.layout.dies[i].complete);
    const upto = Math.round(order.length * progress);
    const shown = new Set(order.slice(0, upto));
    bins = t.bins.map((b, i) => (shown.has(i) ? BIN_CHAR[b] : "u")).join("");
    probe = order[Math.min(order.length - 1, Math.max(0, upto - 1))] ?? -1;
  }
  if (step.level === "bins") bins = t.bins.map((b) => BIN_CHAR[b]).join("");
  const defects = t.defects.flatMap((f) => [f.x, f.z, DEFECT_ORDER.indexOf(f.type)]);
  return {
    modelId: `wafer-${d}`,
    params: { d, dieW: die, dieH: die, scribe: 0.1, edgeExclusion: WAFER_NOMINAL[d].edgeExclusion, exaggeration: 10, mode: "test", bins, defects, inspected, probe, head: step.level === "inspect" },
    levelId: step.level,
  };
}

/** Step indices a lesson covers (the whole flow when there is no lesson). */
const scopeOf = (lesson?: FabModule) => (lesson ? lesson.steps.map((id) => stepIndex(id)) : ALL_STEPS.map((_, i) => i));

/**
 * The manufacturing flow explorer. With `lesson`, it is one of the fourteen
 * lessons of /labs/manufacturing: navigation stays inside the lesson's steps,
 * the knowledge panel describes the lesson, and finishing opens its knowledge check.
 */
export function ProcessExplorer({ moduleId }: { moduleId?: string } = {}) {
  const lesson = moduleId ? fabModule(moduleId) : undefined;
  const [values, setValues] = useState<FlowValues>(() => defaultValues());
  const scope = useMemo(() => scopeOf(lesson), [lesson]);
  // A lesson can open a given step (see labHref); otherwise start at the first.
  const launch = useLabLaunch();
  const [start] = useState(() => {
    const asked = launch.step ? stepIndex(launch.step) : -1;
    return scope.includes(asked) ? asked : scope[0];
  });
  const runner = useRef(new FlowRunner());
  const [startView] = useState(() => {
    const v = defaultValues();
    const st = ALL_STEPS[start].step;
    return viewFor(st, v, st.model === "process-cell" ? runner.current.after(v, start) : null, 1, st.model === "wafer-test" ? testResult(v) : null);
  });
  const [engine] = useState<Engine>(() => {
    const e = createEngine();
    e.api.setModelParams(startView.params, startView.modelId);
    return e;
  });
  const [index, setIndex] = useState(start);
  const [view, setView] = useState<View>("after");
  const [progress, setProgress] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [mode, setMode] = useState<Mode>("beginner");
  const [visited, setVisited] = useState<Set<number>>(() => new Set([start]));
  const [done, setDone] = useState(false);
  const [ready, setReady] = useState(false);
  const [switching, setSwitching] = useState(false);
  const toggles = useMaterialToggles();
  const launched = useRef(false);

  const { stage, step } = ALL_STEPS[index];
  const isCell = step.model === "process-cell";
  const shownProgress = view === "before" ? 0 : progress;

  // Cross-section states before the step, partway (while playing) and after it.
  const before = useMemo(() => runner.current.after(values, index - 1), [values, index]);
  const after = useMemo(() => runner.current.after(values, index), [values, index]);
  const current = useMemo(() => (shownProgress >= 1 ? after : shownProgress <= 0 ? before : runner.current.during(values, index, shownProgress)), [values, index, shownProgress, before, after]);
  const test = useMemo(() => (step.model === "wafer-test" ? testResult(values) : null), [values, step.model]);
  const target = useMemo(() => viewFor(step, values, isCell ? current : null, shownProgress, test), [step, values, isCell, current, shownProgress, test]);

  // Apply the target view to the engine; one model change at a time, always ending on the latest target.
  const want = useRef(target);
  const pumping = useRef(false);
  // The level last applied by this explorer (the engine marks the first level current on load without applying it).
  const applied = useRef("");
  const pump = useCallback(async () => {
    if (pumping.current) return;
    pumping.current = true;
    try {
      for (;;) {
        const t = want.current;
        const cur = engine.store.getState().model;
        engine.api.setModelParams(t.params, t.modelId);
        if (cur.id === t.modelId) {
          if (applied.current !== `${t.modelId}|${t.levelId}`) engine.api.setLevel(t.levelId);
        } else {
          setSwitching(true);
          engine.store.getState().select(null);
          await engine.api.transitionTo(t.modelId, { levelId: t.levelId, enterScale: 1.2 });
          setSwitching(false);
        }
        applied.current = `${t.modelId}|${t.levelId}`;
        if (want.current === t) break;
      }
    } finally {
      pumping.current = false;
    }
  }, [engine]);
  useEffect(() => {
    want.current = target;
    if (ready) void pump();
  }, [target, ready, pump]);

  // Play: run the step from start to finish in a few rebuilds.
  useEffect(() => {
    if (!playing) return;
    let k = 0;
    setProgress(0);
    const id = window.setInterval(() => {
      k++;
      setProgress(Math.min(1, k / PLAY_FRAMES));
      if (k >= PLAY_FRAMES) {
        window.clearInterval(id);
        setPlaying(false);
      }
    }, PLAY_MS);
    return () => window.clearInterval(id);
  }, [playing]);

  const go = (i: number) => {
    if (i < scope[0]) return;
    if (i > scope[scope.length - 1]) {
      setDone(true);
      return;
    }
    setPlaying(false);
    setProgress(1);
    setView("after");
    setIndex(i);
    setVisited((v) => new Set(v).add(i));
  };
  const setParam = (id: string, v: ParamValue) => setValues((o) => ({ ...o, [step.id]: { ...o[step.id], [id]: v } }));
  const resetParams = () => setValues((o) => ({ ...o, [step.id]: defaultValues()[step.id] }));

  const ctx = context(values, step.id);
  const readouts = step.readouts?.(ctx, isCell ? after : undefined, isCell ? before : undefined) ?? [];
  const range = useMemo(() => sectionRange([before, after]), [before, after]);
  const materials = useMemo(() => presentMaterials([before, after]), [before, after]);

  const stepList = lesson ? <ModuleStepList lesson={lesson} index={index} visited={visited} go={go} openCheck={() => setDone(true)} /> : <StepList stage={stage} index={index} visited={visited} go={go} />;
  const params = <StepParams step={step} values={values} setParam={setParam} reset={resetParams} disabled={playing} />;
  const explain = <Explanation stage={stage} step={step} mode={mode} setMode={setMode} readouts={readouts} eyebrow={lesson ? `Lesson ${lesson.n} · ${lesson.short}` : undefined} />;
  const section = isCell ? (
    <section className="space-y-2 border-b border-border p-3" aria-label="Cross-section before and after">
      <PanelHeading>How the wafer changed</PanelHeading>
      <p className="text-[11px] leading-relaxed text-foreground/85" data-testid="step-change">{step.change}</p>
      <CrossSectionView state={before} hidden={toggles.hidden} label="Before this step" yRange={range} testId="section-before" />
      <CrossSectionView state={current} hidden={toggles.hidden} label={shownProgress < 1 ? `During (${Math.round(shownProgress * 100)} %)` : "After this step"} yRange={range} testId="section-after" highlightChange={before} />
      <p className="text-[11px] text-muted-foreground">Yellow dashes outline what this step added or reshaped.</p>
      <MaterialToggles materials={materials} {...toggles} />
      {(step.level === "implant" || step.level === "anneal") && <DopingProfile state={current} />}
    </section>
  ) : (
    <section className="space-y-2 border-b border-border p-3" aria-label="What changed">
      <PanelHeading>How the wafer changed</PanelHeading>
      <p className="text-[11px] leading-relaxed text-foreground/85" data-testid="step-change">{step.change}</p>
      <p className="text-[11px] text-muted-foreground">{step.model === "wafer-test" ? "Testing does not change the wafer; it measures it." : "There is no device cross-section yet. The layered views start at stage 3, when the first film grows on the polished wafer."}</p>
      {test && <TestSummary test={test} step={step} />}
    </section>
  );
  const knowledge = lesson ? <ModuleKnowledge lesson={lesson} /> : <Knowledge stage={stage} />;
  const litho = lesson?.id === "photolithography" ? <LithoInspect engine={engine} index={index} go={go} /> : null;

  const left = (
    <div className="space-y-4">
      {stepList}
      {params}
      <section>
        <PanelHeading>Layers</PanelHeading>
        <LayerControls />
      </section>
    </div>
  );
  const right = (
    <div>
      {litho}
      {explain}
      {section}
      {knowledge}
      <PartInspector mode={mode} setMode={setMode} eyebrow={`Stage ${stage.n} · ${stage.short}`} title={step.title} summary="Click any part in the view to see what it is and what it's made of." />
    </div>
  );
  const top = lesson ? <ModuleStrip current={lesson.id} /> : <StageStrip index={index} visited={visited} go={go} />;
  const overlay = (
    <>
      <StepBar
        stage={stage}
        step={step}
        index={index}
        scope={scope}
        lesson={lesson}
        view={view}
        setView={(v) => {
          setPlaying(false);
          setProgress(1);
          setView(v);
        }}
        playing={playing}
        busy={switching}
        play={() => {
          setView("after");
          setPlaying(true);
        }}
        go={go}
      />
      {done && !lesson && <Completion values={values} visited={visited} close={() => setDone(false)} restart={() => { setDone(false); go(0); }} />}
      {done && lesson && <ModuleCheck lesson={lesson} close={() => setDone(false)} />}
    </>
  );
  return (
    <ThreeLab
      lab="process"
      section={MANUFACTURING_SECTION}
      engine={engine}
      modelId={startView.modelId}
      note={lesson ? `Lesson ${lesson.n} of ${FAB_MODULES.length}, on one example flow. Real flows differ by product and fab.` : "One example flow (an n-channel transistor with two copper levels). Real flows have hundreds of steps and differ by product and fab."}
      viewportLabel={`${step.title}: 3D view`}
      top={top}
      left={left}
      right={right}
      overlay={overlay}
      onLoaded={() => {
        setReady(true);
        if (launch.component && !launched.current) {
          launched.current = true;
          applyEngineTarget(engine, { component: launch.component }, 900);
        }
      }}
      mobileTabs={[
        { id: "steps", label: "Steps", content: <div className="space-y-3">{stepList}{params}</div> },
        ...(litho ? [{ id: "inspect", label: "Inspect", content: litho }] : []),
        { id: "explain", label: "Explain", content: explain },
        { id: "section", label: "Change", content: section },
        { id: "know", label: "Knowledge", content: knowledge },
        { id: "info", label: "Info", content: <PartInspector mode={mode} setMode={setMode} title={step.title} /> },
      ]}
    />
  );
}

/* ------------------------------- Navigation ------------------------------- */

function StageStrip({ index, visited, go }: { index: number; visited: Set<number>; go(i: number): void }) {
  const cur = ALL_STEPS[index].stage.n;
  return (
    <nav aria-label="Manufacturing stages" className="border-b border-border bg-background px-2 py-1.5">
      <ol className="flex gap-1 overflow-x-auto" data-testid="stage-strip">
        {STAGES.map((st) => {
          const first = stepIndex(st.steps[0].id);
          const seen = st.steps.every((s) => visited.has(stepIndex(s.id)));
          return (
            <li key={st.id} className="shrink-0">
              <button
                type="button"
                onClick={() => go(first)}
                aria-current={st.n === cur ? "step" : undefined}
                data-testid={`stage-${st.n}`}
                title={st.title}
                className={cn(
                  "flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]",
                  st.n === cur ? "border-brand/70 bg-brand/10 text-brand" : "border-border text-foreground/85 hover:bg-muted",
                )}
              >
                <span className={cn("grid h-4 w-4 place-items-center rounded-full text-[10px] font-semibold", seen ? "bg-brand text-brand-foreground" : "bg-border text-foreground")}>{seen ? "✓" : st.n}</span>
                {st.short}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function StepList({ stage, index, visited, go }: { stage: Stage; index: number; visited: Set<number>; go(i: number): void }) {
  const total = ALL_STEPS.length;
  return (
    <section>
      <p className="text-[11px] uppercase tracking-wider text-brand/80">Stage {stage.n} of {STAGES.length}</p>
      <h2 className="text-sm font-semibold text-foreground">{stage.title}</h2>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{stage.summary}</p>
      <ol className="mt-2 space-y-0.5" aria-label={`Steps in stage ${stage.n}`}>
        {stage.steps.map((s, k) => {
          const i = stepIndex(s.id);
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => go(i)}
                aria-current={i === index ? "step" : undefined}
                data-testid={`step-${s.id}`}
                className={cn("flex w-full items-start gap-2 rounded px-1.5 py-1 text-left text-[11px]", i === index ? "bg-brand/15 text-brand" : "text-foreground/85 hover:bg-muted")}
              >
                <span className={cn("mt-px w-4 shrink-0 text-right font-mono", visited.has(i) ? "text-brand" : "text-muted-foreground")}>{visited.has(i) ? "✓" : k + 1}</span>
                <span>{s.title}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-[11px] text-muted-foreground" data-testid="journey-progress">
        Journey: {visited.size} of {total} steps visited
      </p>
      <div className="mt-1 h-1 rounded bg-muted" aria-hidden>
        <div className="h-1 rounded bg-brand" style={{ width: `${(visited.size / total) * 100}%` }} />
      </div>
    </section>
  );
}

function StepBar({
  stage,
  step,
  index,
  scope,
  lesson,
  view,
  setView,
  playing,
  busy,
  play,
  go,
}: {
  stage: Stage;
  step: ProcessStep;
  index: number;
  scope: number[];
  lesson?: FabModule;
  view: View;
  setView(v: View): void;
  playing: boolean;
  busy: boolean;
  play(): void;
  go(i: number): void;
}) {
  const last = index === scope[scope.length - 1];
  const pos = scope.indexOf(index);
  return (
    <div className="pointer-events-auto absolute left-1/2 top-2 w-[min(40rem,calc(100%-1rem))] -translate-x-1/2 rounded-lg border border-border bg-card/90 p-2 text-foreground shadow-xl backdrop-blur" data-testid="step-bar">
      <div className="flex items-center gap-2">
        <LabButton onClick={() => go(index - 1)} disabled={index === scope[0]} aria-label="Previous step" data-testid="prev">
          ‹ Back
        </LabButton>
        <div className="min-w-0 flex-1 text-center">
          <p className="truncate text-[11px] text-muted-foreground">
            {lesson ? `${lesson.title} · step ${pos + 1} of ${scope.length}` : `Stage ${stage.n} · step ${stage.steps.indexOf(step) + 1} of ${stage.steps.length}`}
          </p>
          <p className="truncate text-sm font-semibold text-foreground" data-testid="step-title">{step.title}</p>
        </div>
        <LabButton onClick={() => go(index + 1)} aria-label={last ? (lesson ? "Finish and take the knowledge check" : "Finish the journey") : "Next step"} data-testid="next" active>
          {last ? (lesson ? "Check ›" : "Finish") : "Next ›"}
        </LabButton>
      </div>
      <p className="mt-1.5 text-[11px] leading-relaxed text-foreground/85" data-testid="step-instruction">{step.instruction}</p>
      <div className="mt-1.5 flex flex-wrap items-center justify-center gap-2">
        <LabButton onClick={play} disabled={playing || busy} data-testid="play" className="h-7">
          {playing ? "Playing…" : "▶ Play the step"}
        </LabButton>
        <Segmented label="Before or after the step" value={view} onChange={setView} options={[{ value: "before", label: "Before" }, { value: "after", label: "After" }]} />
        {step.repeats && <span className="rounded border border-warning/40 px-1.5 py-0.5 text-[10px] text-warning">Condensed: {step.repeats}</span>}
      </div>
    </div>
  );
}

/* --------------------------------- Panels --------------------------------- */

function StepParams({ step, values, setParam, reset, disabled }: { step: ProcessStep; values: FlowValues; setParam(id: string, v: ParamValue): void; reset(): void; disabled: boolean }) {
  if (!step.params?.length) return null;
  const ctx = context(values, step.id);
  return (
    <section className="space-y-2" aria-label="Step settings" data-testid="step-params">
      <div className="flex items-center justify-between">
        <PanelHeading>Settings</PanelHeading>
        <button type="button" onClick={reset} className="text-[11px] text-brand underline underline-offset-2">
          Defaults
        </button>
      </div>
      {step.params.map((p) => (
        <Param key={p.id} p={p} value={ctx.get(p.id)} onChange={(v) => setParam(p.id, v)} disabled={disabled} />
      ))}
      <p className="text-[11px] text-muted-foreground">Settings carry through the rest of the flow: later steps start from what this one made.</p>
    </section>
  );
}

function Param({ p, value, onChange, disabled }: { p: ParamSpec; value: ParamValue; onChange(v: ParamValue): void; disabled: boolean }) {
  if (p.kind === "range") {
    const v = Number(value);
    const fmt = (x: number) => (p.log ? `${formatSci(10 ** x)} cm⁻²` : `${x.toLocaleString("en-US", { maximumFractionDigits: p.step < 1 ? 2 : 0 })}${p.unit ? ` ${p.unit}` : ""}`);
    return (
      <div data-testid={`param-${p.id}`}>
        <fieldset disabled={disabled}>
          <Slider id={`param-${p.id}`} label={p.label} min={p.min} max={p.max} step={p.step} value={v} onChange={onChange} format={fmt} />
        </fieldset>
        {p.hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{p.hint}</p>}
      </div>
    );
  }
  return (
    <div data-testid={`param-${p.id}`}>
      <p className="text-xs text-foreground/85">{p.label}</p>
      <div className="mt-1 flex flex-wrap gap-1" role="radiogroup" aria-label={p.label}>
        {p.options.map((o) => (
          <LabButton key={o.value} role="radio" aria-checked={value === o.value} active={value === o.value} disabled={disabled} onClick={() => onChange(o.value)} className="h-auto min-h-7 py-1 text-[11px] leading-tight" data-testid={`param-${p.id}-${o.value}`}>
            {o.label}
          </LabButton>
        ))}
      </div>
      {p.hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{p.hint}</p>}
    </div>
  );
}

function Explanation({ stage, step, mode, setMode, readouts, eyebrow }: { stage: Stage; step: ProcessStep; mode: Mode; setMode(m: Mode): void; readouts: Array<{ label: string; value: string }>; eyebrow?: string }) {
  return (
    <section className="space-y-2 border-b border-border p-3" aria-label="Explanation" data-testid="explanation">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-brand/80">{eyebrow ?? `Stage ${stage.n} · ${stage.short}`}</p>
          <h2 className="text-sm font-semibold text-foreground">{step.title}</h2>
        </div>
        <Segmented label="Explanation level" value={mode} onChange={setMode} options={[{ value: "beginner", label: "Beginner" }, { value: "engineering", label: "Engineer" }]} />
      </div>
      <p className="text-xs leading-relaxed text-foreground" data-testid={`explain-${mode}`}>{mode === "beginner" ? step.beginner : step.engineering}</p>
      {readouts.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 rounded-md border border-border bg-card/60 p-2 text-[11px]" data-testid="readouts">
          {readouts.map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd className="text-right font-mono text-foreground">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function Knowledge({ stage }: { stage: Stage }) {
  const k = stage.knowledge;
  const list = (items: string[]) => (
    <ul className="list-disc space-y-0.5 pl-4">
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
  return (
    <section className="space-y-2 border-b border-border p-3 text-[11px] leading-relaxed text-foreground/85" aria-label="Process knowledge" data-testid="knowledge">
      <PanelHeading>About this stage</PanelHeading>
      <KnowledgeItem title="Why it is needed">{k.why}</KnowledgeItem>
      <KnowledgeItem title="Materials">{list(k.materials)}</KnowledgeItem>
      <KnowledgeItem title="Equipment">{list(k.equipment)}</KnowledgeItem>
      <KnowledgeItem title="Output">{k.output}</KnowledgeItem>
      <KnowledgeItem title="Quality concerns">{list(k.quality)}</KnowledgeItem>
      <KnowledgeItem title="What comes next">{k.next}</KnowledgeItem>
      <p className="rounded-md border border-warning/30 bg-warning/5 p-2 text-warning/90" data-testid="variation">
        <span className="font-semibold">Not every flow is the same. </span>
        {stage.variation}
      </p>
    </section>
  );
}

function KnowledgeItem({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="font-semibold text-foreground">{title}</h3>
      <div>{children}</div>
    </div>
  );
}

function TestSummary({ test, step }: { test: WaferTestResult; step: ProcessStep }) {
  const showBins = step.level === "bins" || step.level === "probe";
  return (
    <div className="space-y-1 text-[11px]" data-testid="test-summary">
      <dl className="grid grid-cols-2 gap-x-2 gap-y-0.5">
        <dt className="text-muted-foreground">Defects found</dt>
        <dd className="text-right font-mono text-foreground">{test.defects.length}</dd>
        {DEFECT_ORDER.map((t) => (
          <div key={t} className="contents">
            <dt className="pl-2 text-muted-foreground">{DEFECT_TYPES[t].name}</dt>
            <dd className="text-right font-mono text-foreground/85">{test.defects.filter((f) => f.type === t).length}</dd>
          </div>
        ))}
        {showBins &&
          (Object.keys(BINS) as Bin[]).map((b) => (
            <div key={b} className="contents">
              <dt className="text-muted-foreground">{BINS[b].name}</dt>
              <dd className="text-right font-mono text-foreground">{test.counts[b]}</dd>
            </div>
          ))}
        {showBins && (
          <>
            <dt className="text-muted-foreground">Yield (good ÷ complete)</dt>
            <dd className="text-right font-mono text-brand" data-testid="yield">{(test.yield * 100).toFixed(1)} %</dd>
            <dt className="text-muted-foreground">Poisson estimate e^(−D·A)</dt>
            <dd className="text-right font-mono text-foreground/85">{(Math.exp(-test.killerDensity * test.dieAreaCm2) * 100).toFixed(1)} %</dd>
          </>
        )}
      </dl>
      {showBins && <p className="text-muted-foreground">Map colours: green pass, red functional fail, amber parametric fail, plain untested or edge. The Poisson figure uses only killer defects and leaves out the 2 % parametric fails.</p>}
    </div>
  );
}

function Completion({ values, visited, close, restart }: { values: FlowValues; visited: Set<number>; close(): void; restart(): void }) {
  const test = useMemo(() => testResult(values), [values]);
  const d = diameterOf(values);
  const model = useExplorer((s) => s.model.id);
  return (
    <div className="pointer-events-auto absolute inset-0 z-10 grid place-items-center bg-background/80 p-4" role="dialog" aria-modal="true" aria-labelledby="journey-done" data-testid="journey-complete">
      <div className="max-h-full w-full max-w-xl overflow-y-auto rounded-lg border border-border bg-card p-4 text-foreground shadow-2xl">
        <h2 id="journey-done" className="text-lg font-semibold text-foreground">
          Journey complete
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          You took a {d} mm wafer from sand to a tested wafer map in {STAGES.length} stages ({visited.size} of {ALL_STEPS.length} steps visited). Yield on this wafer: {(test.yield * 100).toFixed(1)} % of {test.layout.complete} complete dies.
        </p>
        <ol className="mt-3 space-y-1.5 text-xs">
          {STAGES.map((st) => (
            <li key={st.id} className="flex gap-2">
              <span className="w-5 shrink-0 text-right font-mono text-brand">{st.n}</span>
              <span>
                <span className="font-semibold text-foreground">{st.title}.</span> <span className="text-foreground/85">{st.knowledge.output}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[11px] text-muted-foreground">This was one simplified example. Real flows repeat lithography, etch, deposition and CMP dozens of times and differ between logic, memory, power and analog chips, and between fabs.</p>
        <div className="mt-3 flex gap-2">
          <LabButton onClick={restart} data-testid="restart">Start again</LabButton>
          <LabButton onClick={close} active data-testid="close-summary">
            Back to {model?.startsWith("wafer-") ? "the wafer map" : "the lab"}
          </LabButton>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Lesson mode ------------------------------ */

/** The fourteen lessons as links (each lesson has its own page). */
function ModuleStrip({ current }: { current: string }) {
  return (
    <nav aria-label="Manufacturing lessons" className="border-b border-border bg-background px-2 py-1.5">
      <ol className="flex gap-1 overflow-x-auto" data-testid="module-strip">
        {FAB_MODULES.map((m) => (
          <li key={m.id} className="shrink-0">
            <Link
              href={fabModuleHref(m.id)}
              aria-current={m.id === current ? "page" : undefined}
              title={m.title}
              className={cn("flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]", m.id === current ? "border-brand/70 bg-brand/10 text-brand" : "border-border text-foreground/85 hover:bg-muted")}
            >
              <span className="font-mono text-[10px] text-muted-foreground">{m.n}</span>
              {m.short}
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function ModuleStepList({ lesson, index, visited, go, openCheck }: { lesson: FabModule; index: number; visited: Set<number>; go(i: number): void; openCheck(): void }) {
  const seen = lesson.steps.filter((id) => visited.has(stepIndex(id))).length;
  return (
    <section data-testid="module-steps">
      <p className="text-[11px] uppercase tracking-wider text-brand/80">
        Lesson {lesson.n} of {FAB_MODULES.length}
      </p>
      <h2 className="text-sm font-semibold text-foreground">{lesson.title}</h2>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{lesson.purpose}</p>
      <ol className="mt-2 space-y-0.5" aria-label={`Steps in ${lesson.title}`}>
        {lesson.steps.map((id, k) => {
          const i = stepIndex(id);
          return (
            <li key={id}>
              <button
                type="button"
                onClick={() => go(i)}
                aria-current={i === index ? "step" : undefined}
                data-testid={`step-${id}`}
                className={cn("flex w-full items-start gap-2 rounded px-1.5 py-1 text-left text-[11px]", i === index ? "bg-brand/15 text-brand" : "text-foreground/85 hover:bg-muted")}
              >
                <span className={cn("mt-px w-4 shrink-0 text-right font-mono", visited.has(i) ? "text-brand" : "text-muted-foreground")}>{visited.has(i) ? "✓" : k + 1}</span>
                <span>{ALL_STEPS[i].step.title}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-[11px] text-muted-foreground" data-testid="journey-progress">
        {seen} of {lesson.steps.length} steps visited
      </p>
      <LabButton onClick={openCheck} className="mt-2 h-7 w-full text-[11px]" data-testid="open-check">
        Knowledge check ({lesson.quiz.questions.length} questions)
      </LabButton>
    </section>
  );
}

function ModuleKnowledge({ lesson }: { lesson: FabModule }) {
  const list = (items: string[]) => (
    <ul className="list-disc space-y-0.5 pl-4">
      {items.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
  return (
    <section className="space-y-2 border-b border-border p-3 text-[11px] leading-relaxed text-foreground/85" aria-label="About this lesson" data-testid="knowledge">
      <PanelHeading>About {lesson.title.toLowerCase()}</PanelHeading>
      <KnowledgeItem title="Process purpose">{lesson.purpose}</KnowledgeItem>
      <KnowledgeItem title="In simple terms">{lesson.beginner}</KnowledgeItem>
      <KnowledgeItem title="Engineering view">{lesson.engineering}</KnowledgeItem>
      <KnowledgeItem title="Materials">{list(lesson.materials)}</KnowledgeItem>
      <KnowledgeItem title="Equipment">{list(lesson.equipment)}</KnowledgeItem>
      <p className="rounded-md border border-warning/30 bg-warning/5 p-2 text-warning/90" data-testid="variation">
        <span className="font-semibold">Not every flow is the same. </span>
        {lesson.variation}
      </p>
    </section>
  );
}

/** Knowledge check at the end of a lesson. Results go to the site's recorder (signed-in users) and are kept in this browser. */
function ModuleCheck({ lesson, close }: { lesson: FabModule; close(): void }) {
  const site = useLearningRecorder();
  const recorder = useMemo(() => withLocalRecord(site), [site]);
  const next = FAB_MODULES.find((m) => m.n === lesson.n + 1);
  return (
    <div className="pointer-events-auto absolute inset-0 z-10 grid place-items-center bg-background/80 p-4" role="dialog" aria-modal="true" aria-labelledby="module-check-title" data-testid="module-check">
      <div className="max-h-full w-full max-w-xl overflow-y-auto rounded-lg border border-border bg-card p-4 text-foreground shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-brand/80">Lesson {lesson.n} · knowledge check</p>
            <h2 id="module-check-title" className="text-lg font-semibold text-foreground">
              {lesson.title}
            </h2>
          </div>
          <LabButton onClick={close} data-testid="close-check">
            Back to the lesson
          </LabButton>
        </div>
        <LearningRecorderProvider recorder={recorder}>
          <QuizPlayer quiz={lesson.quiz} sources={{}} />
        </LearningRecorderProvider>
        <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3 text-xs">
          <Link href="/labs/manufacturing/" className="text-brand underline underline-offset-2">
            All lessons
          </Link>
          {next && (
            <Link href={fabModuleHref(next.id)} className="ml-auto font-semibold text-brand underline underline-offset-2" data-testid="next-lesson">
              Next lesson: {next.title} ›
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

/** Photolithography lesson: inspect the wafer, resist, mask, exposure and developed pattern, each at the step that shows it. */
function LithoInspect({ engine, index, go }: { engine: Engine; index: number; go(i: number): void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const status = useExplorer((s) => s.model.status);
  const modelId = useExplorer((s) => s.model.id);
  // Select the part once the step's view is on screen.
  useEffect(() => {
    const id = pending.current;
    if (!id || status !== "loaded" || modelId !== "process-cell") return;
    let tries = 0;
    const t = window.setInterval(() => {
      if (engine.runtime.getState().transitioning && ++tries < 20) return;
      window.clearInterval(t);
      pending.current = null;
      engine.api.select(id);
      engine.api.focusComponent(id);
    }, 300);
    return () => window.clearInterval(t);
  }, [engine, status, modelId, index, picked]);
  const target = LITHO_TARGETS.find((t) => t.id === picked);
  return (
    <section className="space-y-2 border-b border-border p-3" aria-label="Inspect the pattern transfer" data-testid="litho-inspect">
      <PanelHeading>Inspect the pattern transfer</PanelHeading>
      <div className="flex flex-wrap gap-1">
        {LITHO_TARGETS.map((t) => (
          <LabButton
            key={t.id}
            className="h-7 px-2 text-[11px]"
            active={picked === t.id}
            data-testid={`litho-${t.id}`}
            onClick={() => {
              pending.current = t.component;
              setPicked(t.id);
              go(stepIndex(t.step));
            }}
          >
            {t.label}
          </LabButton>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-foreground/85" data-testid="litho-text">
        {target ? target.text : "Pick an item to jump to the step that shows it and select it in 3D. Use Before and After, or Play, to watch each change."}
      </p>
    </section>
  );
}
