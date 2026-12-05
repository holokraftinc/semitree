"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { applyEngineTarget, useLabLaunch } from "@/components/learn/LabLaunch";
import { createEngine, type Engine } from "@/three";
import { DEFAULT_DEVICE as DEV, formatCurrent, modelSwing, operatingPoint, VOLTAGE_RANGE, visualFor, type OperatingPoint } from "@/lib/lab/switching";
import { cn } from "@/lib/utils/cn";
import { LabButton } from "../engine/ui";
import { IvChart } from "./IvChart";
import { PanelHeading } from "./LabNav";
import { ThreeLab } from "./ThreeLab";
import { LabCompanion, SpecTable, useLesson } from "./LabCompanion";
import { SIMULATOR_GUIDE, type SimulatorAction } from "@/lib/labs/electronicsGuide";

interface Volts {
  vg: number;
  vd: number;
  vs: number;
}

const PRESETS: Array<{ id: string; label: string; v: Volts }> = [
  { id: "off", label: "Off", v: { vg: 0, vd: 1, vs: 0 } },
  { id: "weak", label: "Near threshold", v: { vg: 0.4, vd: 1, vs: 0 } },
  { id: "linear", label: "On, small Vds", v: { vg: 1.2, vd: 0.15, vs: 0 } },
  { id: "sat", label: "On, saturated", v: { vg: 1.2, vd: 1.2, vs: 0 } },
];

const REGION_TEXT: Record<OperatingPoint["region"], { title: string; body: string }> = {
  off: {
    title: "OFF: no channel",
    body: "The gate–source voltage is below the threshold, so the gate's field is too weak to gather electrons at the surface. The p-type region under the gate blocks the path, and only a tiny leakage current flows (it falls about ten times for every ≈ 77 mV less gate voltage in this model).",
  },
  triode: {
    title: "ON, linear region",
    body: "The gate has formed an inversion layer: a thin sheet of electrons connecting source and drain. With a small drain voltage the channel acts like a resistor, so the current rises roughly in proportion to Vds.",
  },
  saturation: {
    title: "ON, saturation",
    body: "The drain voltage is high enough that the channel is pinched off near the drain. The current is now set mainly by the gate voltage and barely grows with Vds: the transistor behaves like a current source. This is where it switches fastest.",
  },
};

export function SwitchingSimulator() {
  const [engine] = useState<Engine>(() => createEngine());
  const launch = useLabLaunch();
  const [v, setV] = useState<Volts>(() => (PRESETS.find((p) => p.id === launch.preset) ?? PRESETS[3]).v);
  const [speed, setSpeed] = useState(1);
  const [ready, setReady] = useState(false);
  const op = useMemo(() => operatingPoint(v.vg, v.vd, v.vs), [v]);
  const applyLesson = useCallback((a: SimulatorAction) => setV({ vg: a.vg, vd: a.vd, vs: a.vs }), []);
  const lesson = useLesson(SIMULATOR_GUIDE, applyLesson);
  const vis = useMemo(() => visualFor(op, DEV, speed), [op, speed]);

  const onLoaded = useCallback(() => {
    const s = engine.store.getState();
    if (s.model.levelId !== "live") engine.api.setLevel("live");
    s.setElectronFlow(true);
    setReady(true);
    if (launch.component) applyEngineTarget(engine, { component: launch.component });
  }, [engine, launch]);

  // Drive the 3D view from the operating point.
  useEffect(() => {
    if (!ready) return;
    const s = engine.store.getState();
    engine.api.setEffectParams("electrons", { intensity: vis.density, rate: vis.rate });
    engine.api.setEffectParams("gate-field", { intensity: vis.gateField, rate: speed });
    engine.api.setEffectParams("drain-field", { intensity: vis.drainField, rate: speed * (op.reversed ? -1 : 1) });
    s.setLayerVisible("inversion", vis.density > 0);
    s.setLayerOpacity("inversion", Math.max(0.05, vis.density));
  }, [engine, ready, vis, speed, op.reversed]);

  const controls = (
    <div className="space-y-4">
      <section>
        <PanelHeading>Terminal voltages</PanelHeading>
        <div className="space-y-2">
          <Volt id="vg" label="Gate voltage (VG)" value={v.vg} onChange={(vg) => setV({ ...v, vg })} />
          <Volt id="vd" label="Drain voltage (VD)" value={v.vd} onChange={(vd) => setV({ ...v, vd })} />
          <Volt id="vs" label="Source voltage (VS)" value={v.vs} onChange={(vs) => setV({ ...v, vs })} />
        </div>
      </section>
      <section>
        <PanelHeading>Animation speed</PanelHeading>
        <div className="flex items-center gap-2 text-xs">
          <input id="speed" type="range" min={0} max={2} step={0.05} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Animation speed" className="flex-1 accent-brand" />
          <span className="w-10 text-right font-mono text-foreground/85">{speed.toFixed(2)}×</span>
        </div>
      </section>
      <section>
        <PanelHeading>Try</PanelHeading>
        <div className="flex flex-wrap gap-1">
          {PRESETS.map((p) => (
            <LabButton key={p.id} className="h-6 px-2 text-[11px]" active={p.v.vg === v.vg && p.v.vd === v.vd && p.v.vs === v.vs} onClick={() => setV(p.v)} data-testid={`preset-${p.id}`}>
              {p.label}
            </LabButton>
          ))}
        </div>
      </section>
      <Readout op={op} />
    </div>
  );
  const explain = <Explanation op={op} />;
  const chart = <IvChart op={op} vgsNow={op.vgs} vdsNow={op.vds} />;
  const companion = <LabCompanion guide={SIMULATOR_GUIDE} nav={lesson} specs={<SimulatorSpecs />} />;
  return (
    <ThreeLab
      lab="switching"
      engine={engine}
      modelId="nano-channel"
      onLoaded={onLoaded}
      note="Educational model: textbook equations, not a SPICE-grade device simulation."
      viewportLabel="Transistor channel cross-section driven by the simulator"
      overlay={<StateBadge op={op} />}
      left={controls}
      right={
        <div>
          {companion}
          {chart}
          {explain}
        </div>
      }
      mobileTabs={[
        { id: "lesson", label: "Lesson", content: companion },
        { id: "controls", label: "Controls", content: controls },
        { id: "graph", label: "I–V graph", content: chart },
        { id: "explain", label: "Explain", content: explain },
      ]}
    />
  );
}

function Volt({ id, label, value, onChange }: { id: string; label: string; value: number; onChange(v: number): void }) {
  return (
    <div className="text-xs">
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="text-foreground/85">
          {label}
        </label>
        <output htmlFor={id} className="font-mono text-foreground" data-testid={`${id}-value`}>
          {value.toFixed(2)} V
        </output>
      </div>
      <input id={id} type="range" min={VOLTAGE_RANGE.min} max={VOLTAGE_RANGE.max} step={0.01} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 w-full accent-brand" />
    </div>
  );
}

function Readout({ op }: { op: OperatingPoint }) {
  const rows: Array<[string, string]> = [
    ["Vgs = VG − VS", `${op.vgs.toFixed(2)} V`],
    ["Vds = VD − VS", `${(op.reversed ? -op.vds : op.vds).toFixed(2)} V`],
    ["Threshold Vth", `${DEV.vth.toFixed(2)} V`],
    ["Drain current Id", formatCurrent(op.id)],
    ["Field in gate dielectric", `${(op.oxideField / 1e8).toFixed(1)} MV/cm`],
    ["Mean electron speed", op.electronSpeed > 1 ? `${(op.electronSpeed / 1000).toFixed(0)} km/s` : "≈ 0"],
  ];
  return (
    <section aria-label="Readings">
      <PanelHeading>Readings</PanelHeading>
      <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1 text-xs" data-testid="readout">
        {rows.map(([k, val]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="text-right font-mono text-foreground" data-testid={k.startsWith("Drain current") ? "id-value" : undefined}>
              {val}
            </dd>
          </div>
        ))}
      </dl>
      {op.reversed && <p className="mt-2 text-[11px] text-warning/90">The drain is below the source, so the two swap roles and the current flows the other way.</p>}
    </section>
  );
}

function StateBadge({ op }: { op: OperatingPoint }) {
  return (
    <div className="absolute left-2 top-2 flex items-center gap-2 rounded-md border border-border bg-background/85 px-2 py-1 text-xs" data-testid="state-badge" role="status" aria-live="polite">
      <span className={cn("inline-block h-2.5 w-2.5 rounded-full", op.on ? "bg-brand" : "bg-muted-foreground/50")} aria-hidden />
      <span className="font-semibold text-foreground">{op.on ? "ON" : "OFF"}</span>
      <span className="text-muted-foreground">{op.region === "off" ? "cutoff" : op.region}</span>
      <span className="font-mono text-foreground">{formatCurrent(op.id)}</span>
    </div>
  );
}

function Explanation({ op }: { op: OperatingPoint }) {
  const t = REGION_TEXT[op.region];
  return (
    <section className="space-y-3 border-t border-border p-3 text-xs" aria-label="What is happening">
      <div>
        <PanelHeading>What is happening</PanelHeading>
        <p className="text-sm font-semibold text-foreground" data-testid="region-title">
          {t.title}
        </p>
        <p className="mt-1 leading-relaxed text-foreground/85" data-testid="region-text">
          {t.body}
        </p>
      </div>
      <div className="space-y-1 text-muted-foreground">
        <p>
          <span className="text-foreground">In the view:</span> the yellow arrows are the gate&apos;s electric field through the dielectric, the pink arrows the drain–source field, the teal sheet the inversion layer and the dots electrons. Brighter, denser and faster means more.
        </p>
      </div>
      <details className="rounded-md border border-border bg-card/60 p-2 text-[11px] text-muted-foreground">
        <summary className="cursor-pointer text-foreground/85">Equations used</summary>
        <ul className="mt-1 list-disc space-y-1 pl-4">
          <li>Long-channel square law with k = μ·Cox·W/L: triode Id = k·[Vov·Vds − Vds²/2]; saturation Id = ½·k·Vov²·(1 + λ(Vds − Vov)).</li>
          <li>Smoothed overdrive (EKV/BSIM-style): Vov = 2nVt·ln(1 + e^((Vgs − Vth)/2nVt)), giving an exponential subthreshold current with a swing of n·Vt·ln10 ≈ {(modelSwing() * 1000).toFixed(0)} mV/decade.</li>
          <li>
            Parameters: Vth = {DEV.vth} V, n = {DEV.n}, μ = {Math.round(DEV.mobility * 1e4)} cm²/V·s, EOT = {DEV.eot * 1e9} nm, W/L = {DEV.widthToLength}, λ = {DEV.lambda} /V, 300 K.
          </li>
          <li>Electron speed v = Id / (W·Qinv) with Qinv = Cox·Vov.</li>
        </ul>
      </details>
      <p className="rounded-md border border-warning/30 bg-warning/10 p-2 text-[11px] text-warning/90" data-testid="disclaimer">
        This is an educational model, not a SPICE-grade device simulation. It leaves out velocity saturation, DIBL, mobility degradation, series resistance, quantum effects and all capacitances, so real devices at these sizes behave differently. The 3D animation shows the idea, not measured carrier motion.
      </p>
    </section>
  );
}

function SimulatorSpecs() {
  return (
    <SpecTable
      rows={[
        ["Device", "n-channel MOSFET"],
        ["Model", "Long-channel square law, smoothed subthreshold"],
        ["Threshold voltage", `${DEV.vth} V`],
        ["Gate length", `${Math.round(DEV.length * 1e9)} nm`],
        ["Width / length", `${DEV.widthToLength}`],
        ["Equivalent oxide thickness", `${DEV.eot * 1e9} nm`],
        ["Electron mobility", `${Math.round(DEV.mobility * 1e4)} cm²/V·s`],
        ["Subthreshold swing", `≈ ${(modelSwing() * 1000).toFixed(0)} mV/decade`],
        ["Channel-length modulation λ", `${DEV.lambda} /V`],
        ["Voltage range", `${VOLTAGE_RANGE.min}–${VOLTAGE_RANGE.max} V`],
        ["Temperature", "300 K"],
      ]}
      note="Educational model built on textbook equations. It is not a SPICE-grade simulation and leaves out short-channel effects, so real devices of this size behave differently."
    />
  );
}
