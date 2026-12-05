"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { applyEngineTarget, useLabLaunch } from "@/components/learn/LabLaunch";
import { createEngine, useModelDefinition, type Engine } from "@/three";
import { createMachine, formatInstruction, LINE_WORDS, STAGE_NAMES, STAGES, step, type Machine, type StepEvent } from "@/lib/lab/cpu";
import { cn } from "@/lib/utils/cn";
import { LabButton } from "../engine/ui";
import { PartInspector } from "../chip/Inspector";
import { LayerControls } from "../chip/ExplorerPanels";
import { PanelHeading } from "./LabNav";
import { ThreeLab } from "./ThreeLab";
import { LabCompanion, ModelSpecs, SpecTable, useLesson } from "./LabCompanion";
import { activeCpuLinks, CPU_GUIDE, CPU_LINKS, type CpuAction } from "@/lib/labs/electronicsGuide";

const START_EVENT: StepEvent = {
  stage: "fetch",
  level: "overview",
  active: ["core-0"],
  title: "Ready to run",
  detail: "Press Step to run one stage of the instruction cycle on core 0, or Run to play through the program. Each step highlights the blocks involved and animates the data moving between them.",
};

export function CpuExplorer() {
  const [engine] = useState<Engine>(() => createEngine());
  const [machine, setMachine] = useState<Machine>(() => createMachine());
  const [event, setEvent] = useState<StepEvent>(START_EVENT);
  const [history, setHistory] = useState<StepEvent[]>([]);
  const [running, setRunning] = useState(false);
  const [mode, setMode] = useState<"beginner" | "engineering">("beginner");
  const [ready, setReady] = useState(false);
  const machineRef = useRef(machine);
  machineRef.current = machine;

  const show = useCallback(
    (e: StepEvent) => {
      const s = engine.store.getState();
      if (s.model.levelId !== e.level) engine.api.setLevel(e.level);
      s.setElectronFlow(true);
      s.hint(null);
      s.select(e.active[0] ?? null);
    },
    [engine],
  );

  const doStep = useCallback(() => {
    const r = step(machineRef.current);
    setMachine(r.machine);
    setEvent(r.event);
    setHistory((h) => [...h.slice(-11), r.event]);
    if (r.machine.state.halted) setRunning(false);
  }, []);

  // A lesson can open a level and a block; that replaces the start view until the demo is stepped.
  const launch = useLabLaunch();
  const launchPending = useRef(!!(launch.level || launch.component));
  useEffect(() => {
    if (!ready) return;
    if (launchPending.current && event === START_EVENT) {
      launchPending.current = false;
      applyEngineTarget(engine, launch);
    } else show(event);
  }, [ready, event, show, engine, launch]);

  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(doStep, 1900);
    return () => window.clearInterval(t);
  }, [running, doStep]);

  const reset = () => {
    setRunning(false);
    setMachine(createMachine());
    setEvent(START_EVENT);
    setHistory([]);
  };

  const applyLesson = useCallback(
    (a: CpuAction) => {
      if (a.reset) reset();
      const s = engine.store.getState();
      s.hint(null);
      if (a.level && s.model.levelId !== a.level) engine.api.setLevel(a.level);
      if (a.component) {
        engine.api.select(a.component);
        engine.api.focusComponent(a.component);
      }
    },
    // reset only touches state setters
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [engine],
  );
  const lesson = useLesson(CPU_GUIDE, applyLesson);
  const live = event.level === "overview" ? [] : activeCpuLinks(event.stage, event.active);
  const showLink = (from: string, to: string) => {
    engine.api.select(from);
    engine.store.getState().hint(to);
  };

  const st = machine.state;
  const changed = event.changed;
  const controls = (
    <div className="space-y-4">
      <section>
        <PanelHeading>Instruction cycle</PanelHeading>
        <div className="flex flex-wrap gap-1">
          <LabButton onClick={doStep} disabled={running || st.halted} data-testid="cpu-step" className="border-brand/60">
            Step
          </LabButton>
          <LabButton onClick={() => setRunning(!running)} disabled={st.halted} active={running} data-testid="cpu-run">
            {running ? "Pause" : "Run"}
          </LabButton>
          <LabButton onClick={reset} data-testid="cpu-reset">
            Reset
          </LabButton>
          <LabButton onClick={() => engine.api.setLevel("overview")}>Overview</LabButton>
        </div>
        <ol className="mt-2 grid grid-cols-5 gap-0.5" aria-label="Stages">
          {STAGES.map((s) => {
            const done = event.level !== "overview" && event.stage === s;
            return (
              <li key={s} aria-current={done ? "step" : undefined} className={cn("rounded px-0.5 py-1 text-center text-[10px] leading-tight", done ? "bg-brand/25 font-semibold text-brand" : "bg-muted/70 text-muted-foreground")}>
                {STAGE_NAMES[s].replace(" access", "")}
              </li>
            );
          })}
        </ol>
      </section>
      <section>
        <PanelHeading>Program</PanelHeading>
        <ol className="space-y-0.5 font-mono text-[11px]" data-testid="program">
          {machine.program.map((i, a) => {
            // The instruction register holds a copy; the executing instruction is the one before the program counter.
            const current = !!st.ir && a === st.pc - 1 && event.level !== "overview";
            return (
              <li key={a} aria-current={current ? "true" : undefined} className={cn("flex gap-2 rounded px-1", current ? "bg-brand/15 text-brand" : "text-foreground/85")}>
                <span className="w-4 text-right text-muted-foreground">{a}</span>
                {formatInstruction(i)}
                {a === st.pc && !st.halted && <span className="ml-auto text-[10px] text-info">← PC</span>}
              </li>
            );
          })}
        </ol>
      </section>
      <section aria-label="Processor state">
        <PanelHeading>Registers</PanelHeading>
        <div className="grid grid-cols-4 gap-1 font-mono text-xs" data-testid="registers">
          {st.regs.map((v, k) => (
            <div key={k} className={cn("rounded border px-1 py-1 text-center", changed?.reg === k ? "border-brand bg-brand/10 text-brand" : "border-border text-foreground")}>
              <div className="text-[10px] text-muted-foreground">R{k}</div>
              <div data-testid={`reg-${k}`}>{v}</div>
            </div>
          ))}
        </div>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 font-mono text-[11px]">
          <dt className="text-muted-foreground">PC</dt>
          <dd className={changed?.pc ? "text-info" : "text-foreground"}>{st.pc}</dd>
          <dt className="text-muted-foreground">IR</dt>
          <dd className="text-foreground">{formatInstruction(st.ir)}</dd>
          <dt className="text-muted-foreground">Cycle</dt>
          <dd className="text-foreground">{st.cycle}</dd>
        </dl>
      </section>
      <section aria-label="Memory">
        <PanelHeading>Memory (data words)</PanelHeading>
        <div className="grid grid-cols-4 gap-1 font-mono text-[11px]">
          {[8, 9, 10, 11].map((a) => (
            <div key={a} className={cn("rounded border px-1 py-1 text-center", changed?.addr === a ? "border-brand bg-brand/10" : "border-border")}>
              <div className="text-[10px] text-muted-foreground">0x{a.toString(16).toUpperCase().padStart(2, "0")}</div>
              <div data-testid={`mem-${a}`}>{st.mem[a]}</div>
            </div>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">
          L1 data cache holds: {st.cachedLines.length ? st.cachedLines.map((l) => `0x${(l * LINE_WORDS).toString(16).toUpperCase().padStart(2, "0")}–0x${(l * LINE_WORDS + LINE_WORDS - 1).toString(16).toUpperCase().padStart(2, "0")}`).join(", ") : "nothing yet"}
        </p>
      </section>
    </div>
  );
  const card = (
    <section className="space-y-2 border-b border-border p-3" aria-live="polite" data-testid="cpu-event">
      <p className="text-[11px] uppercase tracking-wider text-brand/80">{event.level === "overview" ? "Lab 5 · CPU architecture" : STAGE_NAMES[event.stage]}</p>
      <h2 className="text-sm font-semibold text-foreground" data-testid="cpu-event-title">
        {event.title}
      </h2>
      <p className="text-xs leading-relaxed text-foreground/85">{event.detail}</p>
      {history.length > 1 && (
        <details className="text-[11px] text-muted-foreground">
          <summary className="cursor-pointer">Recent steps</summary>
          <ol className="mt-1 list-decimal space-y-0.5 pl-4">
            {history.slice(0, -1).reverse().map((h, k) => (
              <li key={k}>{h.title}</li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
  const companion = (
    <LabCompanion
      guide={CPU_GUIDE}
      nav={lesson}
      specs={<ModelSpecs intro={<CpuSpecs />} />}
      extraTabs={[{ id: "links", label: "How it connects", content: <Relationships live={live} onShow={showLink} /> }]}
    />
  );
  const info = <PartInspector mode={mode} setMode={setMode} title="Four-core processor" summary="Click any block to see what it does. The instruction-cycle demo runs on core 0." />;
  return (
    <ThreeLab
      lab="cpu"
      engine={engine}
      modelId="cpu-architecture"
      onLoaded={() => setReady(true)}
      note="Schematic block diagram and a simplified, unpipelined instruction cycle."
      viewportLabel="Four-core processor block diagram"
      left={controls}
      right={
        <div>
          {companion}
          {card}
          <section className="border-b border-border p-3">
            <PanelHeading>Layers</PanelHeading>
            <LayerControls />
          </section>
          {info}
        </div>
      }
      mobileTabs={[
        { id: "lesson", label: "Lesson", content: companion },
        { id: "run", label: "Run", content: <div className="space-y-3">{card}{controls}</div> },
        { id: "layers", label: "Layers", content: <LayerControls /> },
        { id: "info", label: "Info", content: info },
      ]}
    />
  );
}

function Relationships({ live, onShow }: { live: string[]; onShow(from: string, to: string): void }) {
  const def = useModelDefinition();
  const name = (id: string) => def?.components.find((c) => c.id === id)?.name.replace(" (core 0)", "") ?? id;
  return (
    <div className="space-y-2 text-xs" data-testid="cpu-links">
      <p className="text-foreground/85">Each block depends on others. Click a link to see both ends in the model. Links in use by the current step are highlighted.</p>
      <ul className="space-y-1">
        {CPU_LINKS.map((l) => {
          const on = live.includes(l.id);
          return (
            <li key={l.id}>
              <button
                type="button"
                onClick={() => onShow(l.from, l.to)}
                data-testid={`cpu-link-${l.id}`}
                data-live={on ? "true" : "false"}
                className={cn("w-full rounded-md border px-2 py-1 text-left", on ? "border-brand bg-brand/10" : "border-border hover:bg-muted")}
              >
                <span className={cn("font-semibold", on ? "text-brand" : "text-foreground")}>
                  {name(l.from)} → {name(l.to)}
                </span>
                <span className="block text-[11px] text-muted-foreground">{l.carries}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CpuSpecs() {
  return (
    <SpecTable
      rows={[
        ["Cores", "4 (demo runs on core 0)"],
        ["Registers per core", "4 (R0–R3)"],
        ["Memory in the demo", "16 words"],
        ["Instructions", "LOAD, STORE, ADD, SUB, HALT"],
        ["Cycle", STAGES.map((s) => STAGE_NAMES[s]).join(", ")],
        ["Cache line", `${LINE_WORDS} words`],
        ["Pipelining", "None: one stage at a time"],
      ]}
      note="A teaching machine, not a model of any real processor. Real cores overlap many instructions, predict branches and run several instructions per cycle."
    />
  );
}
