"use client";

import { useCallback, useMemo, useState } from "react";
import { useLabLaunch } from "@/components/learn/LabLaunch";
import { CMOS, GATES, GATE_TYPES, simulateCmos, truthTable, type Bit, type GateType } from "@/lib/lab/logic";
import { cn } from "@/lib/utils/cn";
import { LabButton } from "../engine/ui";
import { LabNav, PanelHeading } from "./LabNav";
import { GateSymbol, levelColor, StageSchematic } from "./LogicSchematics";
import { LabCompanion, SpecTable, useLesson } from "./LabCompanion";
import { LOGIC_GUIDE, type LogicAction } from "@/lib/labs/electronicsGuide";

/** Lab 3: logic gates, truth tables and their CMOS transistor implementations. */
export function LogicGateLab() {
  const launch = useLabLaunch();
  const [type, setType] = useState<GateType>(() => (launch.preset && launch.preset in GATES ? (launch.preset as GateType) : "NAND"));
  const [inputs, setInputs] = useState<Bit[]>([1, 0]);
  const [view, setView] = useState<"both" | "gate" | "transistors">("both");
  const [highlight, setHighlight] = useState(true);
  const gate = GATES[type];
  const ins = inputs.slice(0, gate.arity) as Bit[];
  const output = gate.evaluate(ins);
  const sim = useMemo(() => simulateCmos(type, ins), [type, ins]);
  const table = truthTable(type);
  const impl = CMOS[type];

  const applyLesson = useCallback((a: LogicAction) => {
    setType(a.gate);
    setInputs([a.inputs[0] ?? 0, a.inputs[1] ?? 0] as Bit[]);
  }, []);
  const lesson = useLesson(LOGIC_GUIDE, applyLesson);

  const toggle = (i: number) => setInputs((v) => v.map((x, k) => (k === i ? ((1 - x) as Bit) : x)));

  return (
    <div className="flex min-h-[calc(100dvh-4rem)] flex-col bg-background text-foreground">
      <LabNav current="logic" note="Switch-level logic model: ideal 0/1 signals, no voltages or timing." />
      <div className="grid flex-1 gap-0 lg:grid-cols-[15rem_minmax(0,1fr)_19rem]">
        <aside className="space-y-4 border-b border-border p-3 lg:border-b-0 lg:border-r" aria-label="Gate and inputs">
          <section>
            <PanelHeading>Gate</PanelHeading>
            <div className="grid grid-cols-4 gap-1 lg:grid-cols-2" role="radiogroup" aria-label="Logic gate">
              {GATE_TYPES.map((t) => (
                <LabButton key={t} role="radio" aria-checked={type === t} active={type === t} onClick={() => setType(t)} className="text-[11px]">
                  {t}
                </LabButton>
              ))}
            </div>
          </section>
          <section>
            <PanelHeading>Inputs</PanelHeading>
            <div className="flex gap-2">
              {ins.map((v, i) => {
                const name = String.fromCharCode(65 + i);
                return (
                  <button
                    key={name}
                    type="button"
                    role="switch"
                    aria-checked={v === 1}
                    aria-label={`Input ${name}`}
                    data-testid={`input-${name}`}
                    onClick={() => toggle(i)}
                    className={cn("flex h-16 w-16 flex-col items-center justify-center rounded-lg border text-sm font-semibold transition-colors", v ? "border-brand/70 bg-brand/10 text-brand" : "border-border bg-muted text-foreground/85")}
                  >
                    <span>{name}</span>
                    <span className="font-mono text-lg">{v}</span>
                  </button>
                );
              })}
              <div className="ml-auto flex flex-col items-center justify-center" aria-live="polite">
                <span
                  className={cn("grid h-12 w-12 place-items-center rounded-full border-2 font-mono text-lg font-bold", output ? "border-brand bg-brand/30 text-brand" : "border-border bg-card text-muted-foreground")}
                  data-testid="gate-output"
                  aria-label={`Output Y = ${output}`}
                >
                  {output}
                </span>
                <span className="mt-1 text-[11px] text-muted-foreground">Output Y</span>
              </div>
            </div>
          </section>
          <section>
            <PanelHeading>Show</PanelHeading>
            <div className="flex flex-wrap gap-1">
              {(["both", "gate", "transistors"] as const).map((v) => (
                <LabButton key={v} className="h-7 px-2 text-[11px] capitalize" active={view === v} onClick={() => setView(v)}>
                  {v === "both" ? "Gate + transistors" : v}
                </LabButton>
              ))}
            </div>
            <label className="mt-2 flex items-center gap-2 text-xs text-foreground/85">
              <input type="checkbox" checked={highlight} onChange={(e) => setHighlight(e.target.checked)} className="accent-brand" />
              Highlight signal paths
            </label>
          </section>
          <Legend />
        </aside>

        <main className="min-w-0 space-y-4 p-3" aria-label="Gate views">
          <div>
            <h2 className="text-lg font-semibold text-foreground" data-testid="gate-name">{gate.name}</h2>
            <p className="text-sm text-foreground/85">
              <span className="font-mono text-brand">{gate.expression}</span> · {gate.summary}
            </p>
          </div>
          {view !== "transistors" && (
            <section className="rounded-lg border border-border bg-background/60 p-3">
              <PanelHeading>Gate symbol</PanelHeading>
              <GateSymbol type={type} inputs={ins} output={output} />
            </section>
          )}
          {view !== "gate" && (
            <section className="rounded-lg border border-border bg-background/60 p-3" aria-label="Transistor-level implementation">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <PanelHeading>Inside the gate: static CMOS, {impl.transistorCount} transistors</PanelHeading>
                <span className="text-[11px] text-muted-foreground">Signals: {Object.entries(sim.signals).map(([k, v]) => `${k} = ${String(v)}`).join(" · ")}</span>
              </div>
              <div className="flex flex-wrap items-start gap-4 overflow-x-auto">
                {sim.stages.map((r) => (
                  <StageSchematic key={r.stage.out} result={r} signals={sim.signals} highlight={highlight} />
                ))}
              </div>
              <p className="mt-2 text-xs text-foreground/85">{impl.note}</p>
              <p className="mt-1 text-xs text-muted-foreground" data-testid="cmos-status">
                {sim.stages
                  .map((r) => `${r.stage.out}: ${r.pullUpOn ? "pull-up pMOS network connects it to VDD, so it is 1" : "pull-down nMOS network connects it to ground, so it is 0"}.`)
                  .join(" ")}
              </p>
            </section>
          )}
        </main>

        <aside className="space-y-4 border-t border-border p-3 lg:border-l lg:border-t-0" aria-label="Truth table">
          <LabCompanion guide={LOGIC_GUIDE} nav={lesson} specs={<LogicSpecs current={type} />} className="-mx-3 -mt-3" />
          <section>
            <PanelHeading>Truth table</PanelHeading>
            <table className="w-full text-center font-mono text-sm" data-testid="truth-table">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  {Array.from({ length: gate.arity }, (_, i) => (
                    <th key={i} className="py-1 font-medium">
                      {String.fromCharCode(65 + i)}
                    </th>
                  ))}
                  <th className="py-1 font-medium">Y</th>
                </tr>
              </thead>
              <tbody>
                {table.map((row) => {
                  const current = row.inputs.every((v, i) => v === ins[i]);
                  return (
                    <tr
                      key={row.inputs.join("")}
                      aria-current={current ? "true" : undefined}
                      onClick={() => setInputs([...row.inputs, ...inputs.slice(row.inputs.length)] as Bit[])}
                      className={cn("cursor-pointer", current ? "bg-brand/15 text-brand" : "text-foreground/85 hover:bg-muted")}
                      title="Set these inputs"
                    >
                      {row.inputs.map((v, i) => (
                        <td key={i} className="py-1">
                          {v}
                        </td>
                      ))}
                      <td className="py-1 font-semibold" style={{ color: current ? undefined : levelColor(row.output) }}>
                        {row.output}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-1 text-[11px] text-muted-foreground">Click a row to set those inputs.</p>
          </section>
          <section className="space-y-2 text-xs text-foreground/85">
            <PanelHeading>How CMOS gates work</PanelHeading>
            <p>Each gate has a pull-up network of pMOS transistors to VDD and a pull-down network of nMOS transistors to ground. An nMOS switches on when its gate is 1; a pMOS when its gate is 0.</p>
            <p>The two networks are complementary: for every input pattern exactly one conducts, so the output is always driven to 1 or 0 and almost no current flows once it settles. That is why CMOS uses so little power when idle.</p>
            <p className="text-muted-foreground">Single CMOS stages invert, which is why NAND and NOR need 4 transistors while AND and OR need 6.</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function Legend() {
  const items: Array<[string, string]> = [
    ["1", "Logic 1 / conducting path"],
    ["0", "Logic 0 / off"],
  ];
  return (
    <section aria-label="Legend">
      <PanelHeading>Key</PanelHeading>
      <ul className="space-y-1 text-[11px] text-muted-foreground">
        {items.map(([k, label]) => (
          <li key={k} className="flex items-center gap-2">
            <span className="inline-block h-0.5 w-5 rounded" style={{ background: levelColor(Number(k) as Bit) }} />
            {label}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-5 rounded bg-muted-foreground" />
          Transistor on, not carrying the output
        </li>
      </ul>
    </section>
  );
}

function LogicSpecs({ current }: { current: GateType }) {
  return (
    <SpecTable
      rows={GATE_TYPES.map((t) => [
        `${t}${t === current ? " (shown)" : ""}`,
        `${GATES[t].arity} input${GATES[t].arity > 1 ? "s" : ""} · ${CMOS[t].transistorCount} transistors`,
      ])}
      note="Static CMOS implementations. Switch-level model: every signal is an ideal 0 or 1 and changes instantly, with no voltages, delays or power."
    />
  );
}
