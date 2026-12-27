"use client";

/**
 * The simulation configuration being edited: which design files and testbenches, the two tops, the engine and its
 * settings. Every problem buildSimulation() finds is shown at the field it is about, before anything runs.
 */
import { useState } from "react";
import { cn } from "@/lib/utils/cn";
import { place } from "@/features/chip-lab/platform/words";
import type { ProjectModule } from "../workspace/project-build";
import { folderOf, type Generation } from "../workspace/project-files";
import { field, label, lines, ListField, mapText, parseMap } from "../workspace/settings-fields";
import type { ConfigField, ConfigIssue } from "./build-simulation";
import { MAX_SEED, SEED_PLUSARG, type SimConfig } from "./sim-config";
import type { SimulatorAdapter } from "./sim-types";
import { SUPPORT_LABEL } from "../engine/language-support";
import { TESTBENCH_FEATURES } from "./testbench-support";

const help = "mt-1 text-[11px] leading-snug text-muted-foreground";

function Issues({ issues, of }: { issues: ConfigIssue[]; of: ConfigField }) {
  return issues
    .filter((i) => i.field === of)
    .map((i) => (
      <p key={i.text} className={cn("mt-1 text-[11px] leading-snug", i.level === "error" ? "text-danger" : "text-warning")} role={i.level === "error" ? "alert" : undefined} data-testid="sim-issue" data-level={i.level} data-field={i.field}>
        {i.text}
      </p>
    ));
}

const Group = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <fieldset className="space-y-2.5 border-t border-border pt-2.5 first:border-t-0 first:pt-0">
    <legend className="float-left mb-1 w-full text-xs font-semibold">{title}</legend>
    <div className="clear-left space-y-2.5">{children}</div>
  </fieldset>
);

function TopSelect({ id, value, automatic, modules, missing, onChange }: { id: string; value: string; automatic: string; modules: ProjectModule[]; missing: string; onChange: (v: string) => void }) {
  return (
    <select id={id} className={cn(field, "font-mono")} value={value} onChange={(e) => onChange(e.target.value)} data-testid={id}>
      <option value="">Automatic{automatic ? ` (${automatic})` : " (none found)"}</option>
      {value && !modules.some((m) => m.name === value) && <option value={value}>{`${value} (${missing})`}</option>}
      {modules.map((m) => (
        <option key={`${m.file}:${m.name}`} value={m.name}>
          {m.name}
        </option>
      ))}
    </select>
  );
}

export interface SimulationConfigPanelProps {
  sim: SimConfig;
  issues: ConfigIssue[];
  engine: SimulatorAdapter;
  /** Every design source file of the project. */
  sources: string[];
  /** The ones this configuration compiles. */
  chosen: string[];
  testbenches: string[];
  chosenTestbenches: string[];
  designModules: ProjectModule[];
  simModules: ProjectModule[];
  /** What the automatic choices come to now. */
  automatic: { designTop: string; simTop: string };
  folders: string[];
  disabled: boolean;
  onChange: (next: SimConfig) => void;
}

export function SimulationConfigPanel({ sim, issues, engine, sources, chosen, testbenches, chosenTestbenches, designModules, simModules, automatic, folders, disabled, onChange }: SimulationConfigPanelProps) {
  const set = (patch: Partial<SimConfig>) => onChange({ ...sim, ...patch });
  const [seedText, setSeedText] = useState<{ of: string; text: string } | null>(null);
  const gone = chosen.filter((f) => !sources.includes(f));
  const seed = seedText?.of === sim.id ? seedText.text : (sim.seed ?? "").toString();
  return (
    <fieldset disabled={disabled} className="space-y-3 disabled:opacity-60" data-testid="sim-config">
      <Issues issues={issues} of="general" />
      <Group title="Design">
        <div>
          <span className={label}>
            RTL source set: <span data-testid="sim-sources-count" className="text-foreground">{chosen.length === sources.length && !gone.length ? `all ${sources.length} design files` : `${chosen.length} of ${sources.length}`}</span>
          </span>
          <div className="max-h-40 space-y-0.5 overflow-auto rounded-md border border-border p-1.5">
            {[...sources, ...gone].map((f) => (
              <label key={f} className="flex items-start gap-1.5 text-xs">
                <input type="checkbox" className="mt-0.5" checked={chosen.includes(f)} onChange={(e) => set({ sources: e.target.checked ? [...chosen, f].sort() : chosen.filter((x) => x !== f) })} data-testid="sim-source" data-path={f} />
                <span className={cn("break-all font-mono", gone.includes(f) && "text-danger")}>
                  {f}
                  {gone.includes(f) && " (missing)"}
                </span>
              </label>
            ))}
            {!sources.length && !gone.length && <p className="text-xs text-muted-foreground">No Verilog or SystemVerilog design files yet.</p>}
          </div>
          <Issues issues={issues} of="sources" />
        </div>
        <div>
          <label htmlFor="sim-design-top" className={label}>
            Design top module (what is tested)
          </label>
          <TopSelect id="sim-design-top" value={sim.designTop} automatic={automatic.designTop} modules={designModules} missing="not in the design files" onChange={(designTop) => set({ designTop })} />
          <Issues issues={issues} of="designTop" />
        </div>
      </Group>

      <Group title="Testbench">
        <div>
          <span className={label}>Testbench source set</span>
          <div className="max-h-40 space-y-0.5 overflow-auto rounded-md border border-border p-1.5">
            {[...testbenches, ...sim.testbenches.filter((f) => !testbenches.includes(f))].map((f) => {
              const on = chosenTestbenches.includes(f);
              return (
                <label key={f} className="flex items-start gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={on}
                    onChange={(e) => set({ testbenches: e.target.checked ? [...chosenTestbenches, f] : chosenTestbenches.filter((x) => x !== f), simTop: e.target.checked ? sim.simTop : "" })}
                    data-testid="sim-testbench"
                    data-path={f}
                  />
                  <span className={cn("break-all font-mono", !testbenches.includes(f) && "text-danger")}>
                    {f}
                    {!testbenches.includes(f) && " (missing)"}
                    {on && chosenTestbenches.length > 1 && chosenTestbenches[0] === f && <span className="font-sans text-muted-foreground"> · main</span>}
                  </span>
                </label>
              );
            })}
            {!testbenches.length && !sim.testbenches.length && <p className="text-xs text-muted-foreground">No testbench files yet.</p>}
          </div>
          {!sim.testbenches.length && testbenches.length > 0 && <p className={help}>None is chosen, so the first testbench file is used.</p>}
          <Issues issues={issues} of="testbenches" />
        </div>
        <div>
          <label htmlFor="sim-top" className={label}>
            Simulation top module (what is run)
          </label>
          <TopSelect id="sim-top" value={sim.simTop} automatic={automatic.simTop} modules={simModules} missing="not in the testbench files" onChange={(simTop) => set({ simTop })} />
          <Issues issues={issues} of="simTop" />
        </div>
      </Group>

      <Group title="Engine">
        <div>
          <label htmlFor="sim-engine" className={label}>
            Simulation engine
          </label>
          <select id="sim-engine" className={field} value={sim.engine} onChange={(e) => set({ engine: e.target.value })} data-testid="sim-engine">
            {sim.engine !== engine.id && <option value={sim.engine}>Not available here</option>}
            <option value={engine.id}>{engine.label}, {place.enginesIn}</option>
          </select>
          <Issues issues={issues} of="engine" />
        </div>
        <div>
          <label htmlFor="sim-language" className={label}>
            Language standard
          </label>
          <select id="sim-language" className={field} value={sim.generation} onChange={(e) => set({ generation: e.target.value as Generation })} data-testid="sim-language">
            <option value="auto">Automatic, from the files</option>
            <option value="2005">Verilog-2005</option>
            <option value="2012">SystemVerilog-2012</option>
          </select>
        </div>
        <TestbenchSupport />
      </Group>

      <Group title="Preprocessor and parameters">
        <div>
          <label htmlFor="sim-includes" className={label}>
            Include directories (one per line)
          </label>
          <ListField key={`i${sim.id}`} id="sim-includes" value={sim.includeDirs.join("\n")} onCommit={(s) => set({ includeDirs: lines(s).map((d) => d.replace(/\/+$/, "")) })} placeholder={folders.find((f) => /inc/i.test(f)) ?? folders.find((f) => folderOf(f) === "") ?? "include"} testId="sim-includes" />
          <Issues issues={issues} of="includeDirs" />
        </div>
        <div>
          <label htmlFor="sim-defines" className={label}>
            Compile-time defines (NAME or NAME=value)
          </label>
          <ListField key={`d${sim.id}`} id="sim-defines" value={mapText(sim.defines)} onCommit={(s) => set({ defines: parseMap(s) })} placeholder="FAST_SIM" testId="sim-defines" />
          <Issues issues={issues} of="defines" />
        </div>
        <div>
          <label htmlFor="sim-parameters" className={label}>
            Parameter overrides (NAME=value, or dut.NAME=value)
          </label>
          <ListField key={`p${sim.id}`} id="sim-parameters" value={mapText(sim.parameters)} onCommit={(s) => set({ parameters: parseMap(s) })} placeholder="dut.WIDTH=8" testId="sim-parameters" />
          <p className={help}>NAME is a parameter of the simulation top. dut.NAME is one of the instance dut inside it.</p>
          <Issues issues={issues} of="parameters" />
        </div>
      </Group>

      <Group title="Run">
        <div>
          <label htmlFor="sim-seed" className={label}>
            Random seed
          </label>
          <input
            id="sim-seed"
            inputMode="numeric"
            className={cn(field, "font-mono")}
            value={seed}
            placeholder="none"
            onChange={(e) => {
              const t = e.target.value.trim();
              const ok = /^\d+$/.test(t) && Number(t) <= MAX_SEED;
              setSeedText(t === "" || ok ? null : { of: sim.id, text: t });
              if (t === "") set({ seed: null });
              else if (ok) set({ seed: Number(t) });
            }}
            data-testid="sim-seed"
          />
          {seedText?.of === sim.id && <p className="mt-1 text-[11px] text-danger">A whole number from 0 to {MAX_SEED.toLocaleString("en")}. The seed is still {sim.seed ?? "none"}.</p>}
          <p className={help}>Given to the testbench as +{SEED_PLUSARG}. The testbench has to read it; without that, $random gives the same numbers on every run.</p>
          <Issues issues={issues} of="seed" />
        </div>
        <div>
          <label htmlFor="sim-plusargs" className={label}>
            Run-time arguments (+NAME=value, one per line)
          </label>
          <ListField key={`a${sim.id}`} id="sim-plusargs" value={sim.plusargs.join("\n")} onCommit={(s) => set({ plusargs: lines(s) })} placeholder="+VERBOSE" testId="sim-plusargs" />
          <Issues issues={issues} of="plusargs" />
        </div>
        <div>
          <span className={label}>Simulated-time limit</span>
          <div className="flex gap-1.5">
            <input
              type="number"
              min={1}
              step="any"
              className={cn(field, "w-24")}
              value={sim.simTimeLimit?.value ?? ""}
              placeholder="max"
              aria-label="Simulated-time limit"
              onChange={(e) => {
                const v = Number(e.target.value);
                set({ simTimeLimit: e.target.value && v > 0 ? { value: v, unit: sim.simTimeLimit?.unit ?? "us" } : null });
              }}
              data-testid="sim-time-limit"
            />
            <select className={cn(field, "w-20")} aria-label="Unit" value={sim.simTimeLimit?.unit ?? "us"} disabled={!sim.simTimeLimit} onChange={(e) => sim.simTimeLimit && set({ simTimeLimit: { ...sim.simTimeLimit, unit: e.target.value as "ns" | "us" | "ms" } })} data-testid="sim-time-unit">
              <option value="ns">ns</option>
              <option value="us">µs</option>
              <option value="ms">ms</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="sim-timeout" className={label}>
            Maximum real time (runtime limit)
          </label>
          <select id="sim-timeout" className={field} value={sim.runTimeoutSec} onChange={(e) => set({ runTimeoutSec: Number(e.target.value) })} data-testid="sim-timeout">
            {[...new Set([...[5, 10, 15, 30, 45, 60, 120, 300, 600].filter((s) => s < engine.limits.maxRunSeconds), engine.limits.maxRunSeconds, sim.runTimeoutSec])].sort((a, b) => a - b).map((s) => (
              <option key={s} value={s}>
                {s > 60 && s % 60 === 0 ? `${s / 60} minutes` : `${s} seconds`}
              </option>
            ))}
          </select>
          <Issues issues={issues} of="limits" />
        </div>
        <label className="flex items-start gap-1.5 text-xs">
          <input type="checkbox" className="mt-0.5" checked={sim.waveform} onChange={(e) => set({ waveform: e.target.checked })} data-testid="sim-waveform" />
          <span>
            Write a waveform, if the testbench asks for one with $dumpfile and $dumpvars
          </span>
        </label>
      </Group>
      <p className={help}>Configurations are saved with the project as plain text. Never put a password or access key in one.</p>
    </fieldset>
  );
}

function TestbenchSupport() {
  return (
    <details className="text-xs" data-testid="sim-support">
      <summary className="cursor-pointer text-muted-foreground">What testbenches can use here</summary>
      <ul className="mt-1.5 max-h-56 space-y-1 overflow-auto rounded-md border border-border p-2">
        {TESTBENCH_FEATURES.map((f) => (
          <li key={f.id}>
            <span className={cn("font-medium", f.level === "unsupported" ? "text-danger" : f.level === "partial" ? "text-warning" : "text-success")}>{SUPPORT_LABEL[f.level]}</span> {f.name}
            {f.note && <span className="block text-[11px] text-muted-foreground">{f.note}</span>}
          </li>
        ))}
      </ul>
      <p className={help}>Each line is tested on this engine. Anything not listed hasn&apos;t been tested.</p>
    </details>
  );
}
