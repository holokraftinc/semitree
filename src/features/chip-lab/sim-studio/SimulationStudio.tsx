"use client";

/**
 * Simulation Studio: the second face of the project workspace. It owns no files and runs nothing itself: the project,
 * its settings, the one running job and the run history all belong to HdlWorkspace, so the editor and the simulator
 * always work on the same project.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { keys } from "@/features/chip-lab/platform/words";
import { ConfirmDialog } from "../projects/DesignDialogs";
import { Dialog } from "../projects/Dialog";
import { compareRequests, CURRENT } from "../results/freshness";
import { allDeclarations, declarations, filesSha256, sourceFiles, type ProjectView } from "../workspace/project-build";
import { allFolders, isHeader, isTestbenchName, type ProjectConfig } from "../workspace/project-files";
import type { RecordOutcome, RunListRow } from "../workspace/run-history";
import type { SimulationRequest } from "../simulation/simulation-types";
import { automaticSimTop, buildSimulation, chosenSources, chosenTestbenches, simulationTops } from "./build-simulation";
import type { SimulationRun } from "./run-simulation";
import { activeSimulation, addSimulation, copyName, DEFAULT_SIMULATION_ID, DEFAULT_SIMULATION_NAME, defaultSimulation, MAX_SIMULATIONS, removeSimulation, simulationNameProblem, withSimulation, type SimConfig } from "./sim-config";
import { headline } from "./sim-outcome";
import { SIM_PHASE_LABEL, type OutputLine, type SimPhase, type SimulatorAdapter } from "./sim-types";
import { SimulationConfigPanel } from "./SimulationConfigPanel";
import { SimulationHistory, type OpenedRun, type SimulationHistoryProps } from "./SimulationHistory";
import { Facts, FinishedConsole, LiveConsole } from "./SimulationResult";

export interface LiveSimulation {
  runId: string;
  name: string;
  at: Date;
  phase: SimPhase;
  lines: OutputLine[];
  cut: boolean;
}

export interface FinishedSimulation {
  run: SimulationRun;
  at: Date;
  request: SimulationRequest;
  /** Null while it is being saved. */
  saved: RecordOutcome | null;
}

export interface SimulationStudioProps extends Pick<SimulationHistoryProps, "runs" | "freshness" | "onRepeat" | "onWaveform" | "onDownload" | "onDelete"> {
  projectName: string;
  switcher: ReactNode;
  save: ReactNode;
  project: ProjectView;
  engine: SimulatorAdapter;
  onConfig: (next: ProjectConfig) => void;
  /** Something is running (also a compile started in the editor). */
  busy: boolean;
  live: LiveSimulation | null;
  finished: FinishedSimulation | null;
  notice: string | null;
  opened: OpenedRun | null;
  onOpenRun: (run: RunListRow | null) => void;
  onRun: (sim: SimConfig) => void;
  onCancel: () => void;
  onNewTestbench: () => void;
  onUpload: (files: File[]) => void;
  onEdit: (path: string, line?: number) => void;
  onRename: (path: string) => void;
  onDeleteFile: (path: string) => void;
  onWaveformTab: (() => void) | null;
}

const box = "min-w-0 rounded-xl border border-border bg-card p-3 shadow-card";
const link = "underline decoration-border underline-offset-2 hover:decoration-current disabled:opacity-50";
const select = "rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

export function SimulationStudio(p: SimulationStudioProps) {
  const { project, engine, onConfig } = p;
  const { files, config } = project;
  const sim = activeSimulation(config);
  const build = useMemo(() => buildSimulation(project, sim, engine), [files, config, project.rowTop, project.language, engine]); // eslint-disable-line react-hooks/exhaustive-deps
  const errors = build.issues.filter((i) => i.level === "error");
  const allSources = useMemo(() => sourceFiles({ files, config: { ...config, exclude: [] } }), [files, config]);
  const tbFiles = useMemo(() => Object.keys(files).filter((f) => isTestbenchSide(f, files)).sort(), [files]);
  const runnable = tbFiles.filter((f) => !isHeader(f));
  const chosen = chosenSources(project, sim);
  const chosenTb = chosenTestbenches(project, sim);
  const change = (next: SimConfig) => onConfig(withSimulation(config, next, allSources));

  const [now, setNow] = useState<{ design: string; testbench: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void Promise.all([filesSha256(build.designFiles), filesSha256(build.testbenchFiles)]).then(([design, testbench]) => !cancelled && setNow({ design, testbench }));
    return () => {
      cancelled = true;
    };
  }, [build]);

  const [view, setView] = useState<"console" | "history">(() => (new URLSearchParams(window.location.search).get("show") === "history" ? "history" : "console"));
  const [naming, setNaming] = useState<{ kind: "new" | "copy" | "rename"; from: SimConfig } | null>(null);
  const [removing, setRemoving] = useState<SimConfig | null>(null);
  const configRef = useRef<HTMLHeadingElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const run = (s: SimConfig) => {
    setView("console");
    p.onRun(s);
  };
  const running = !!p.live;
  const f = p.finished;
  const since = f ? compareRequests("simulate", f.request, build.request) : CURRENT;
  const stale = !!f && (f.run.record.rerunOf !== null || since.state !== "current");

  const allConfigs = [{ id: DEFAULT_SIMULATION_ID, name: DEFAULT_SIMULATION_NAME }, ...config.simulations];
  const pick = (id: string) => onConfig({ ...config, simulation: id });

  return (
    <div className="flex flex-col gap-3" data-testid="sim-studio">
      <header className="rounded-xl border border-border bg-card shadow-card" aria-label="Simulation Studio">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
          <div className="min-w-0 leading-tight">
            <p className="text-[11px] font-semibold text-brand">Semitree Chip Lab · Simulation Studio</p>
            <p className="max-w-[16rem] truncate text-sm font-semibold" title={p.projectName} data-testid="sim-project">
              {p.projectName}
            </p>
          </div>
          {p.switcher}
          <div className="flex min-w-0 flex-wrap items-center gap-2">{p.save}</div>
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <select className={cn(select, "max-w-[14rem]")} aria-label="Selected simulation configuration" value={sim.id} disabled={p.busy} onChange={(e) => pick(e.target.value)} data-testid="sim-config-select">
              {allConfigs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <Button size="sm" disabled={p.busy} onClick={() => run(sim)} data-testid="sim-run-button" title={keys("Compile and run this configuration (Ctrl+Enter)")}>
              Run Simulation
            </Button>
            <Button size="sm" variant={running ? "danger" : "outline"} disabled={!running || p.live?.phase === "saving"} onClick={p.onCancel} data-testid="sim-cancel">
              Cancel Simulation
            </Button>
            <Button size="sm" variant="outline" onClick={() => { configRef.current?.scrollIntoView({ block: "center" }); configRef.current?.focus({ preventScroll: true }); }} data-testid="sim-show-config">
              Simulation configuration
            </Button>
            <Button size="sm" variant={view === "history" ? "secondary" : "outline"} aria-pressed={view === "history"} onClick={() => setView((v) => (v === "history" ? "console" : "history"))} data-testid="sim-previous">
              Previous Runs
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-3 py-1 text-xs" data-testid="sim-toolbar-facts">
          <Fact name="Design" value={build.resolved.designTop || "none"} mono testId="sim-selected-design" />
          <Fact name="Testbench" value={chosenTb.length ? `${chosenTb[0]}${chosenTb.length > 1 ? ` and ${chosenTb.length - 1} more` : ""}` : "none"} mono testId="sim-selected-testbench" />
          <Fact name="Engine" value={engine.label} testId="sim-selected-engine" />
          <Fact name="Status" value={jobStatus(p, stale)} testId="sim-job-status" />
        </div>
      </header>

      {p.notice && (
        <Alert variant="warning" data-testid="sim-notice">
          {p.notice}
        </Alert>
      )}

      <div className="grid gap-3 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_minmax(0,19rem)] lg:items-start">
        <div className="min-w-0 space-y-3">
          <section className={box} aria-labelledby="sim-tb-title" data-testid="sim-testbenches">
            <div className="mb-2 flex items-center gap-1.5">
              <h2 id="sim-tb-title" className="mr-auto text-sm font-semibold">
                Testbenches
              </h2>
              <button type="button" className="rounded border border-border px-1.5 py-0.5 text-xs hover:bg-muted" onClick={p.onNewTestbench} data-testid="sim-tb-new">
                + New
              </button>
              <button type="button" className="rounded border border-border px-1.5 py-0.5 text-xs hover:bg-muted" onClick={() => uploadRef.current?.click()} data-testid="sim-tb-upload">
                Upload
              </button>
              <input
                ref={uploadRef}
                type="file"
                multiple
                accept=".v,.vh,.sv,.svh"
                className="sr-only"
                tabIndex={-1}
                aria-label="Upload testbench files"
                onChange={(e) => {
                  const picked = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (picked.length) p.onUpload(picked);
                }}
                data-testid="sim-tb-file"
              />
            </div>
            {tbFiles.length ? (
              <ul className="space-y-1">
                {tbFiles.map((path) => {
                  const on = chosenTb.includes(path);
                  return (
                    <li key={path} className={cn("rounded-md border px-2 py-1.5 text-xs", on ? "border-brand/50 bg-brand/5" : "border-border")} data-testid="sim-tb" data-path={path} data-selected={on}>
                      <p className="break-all font-mono">{path}</p>
                      <p className="text-[11px] text-muted-foreground">{isHeader(path) ? "Include file" : on ? "Selected" : modulesText(path, files[path])}</p>
                      <div className="mt-0.5 flex flex-wrap gap-x-2.5">
                        {!isHeader(path) && !on && (
                          <button type="button" className={link} disabled={p.busy} onClick={() => change({ ...sim, testbenches: [path], simTop: "" })} data-testid="sim-tb-select">
                            Select
                          </button>
                        )}
                        <button type="button" className={link} onClick={() => p.onEdit(path)} data-testid="sim-tb-edit">
                          Edit
                        </button>
                        <button type="button" className={link} disabled={p.busy} onClick={() => p.onRename(path)} data-testid="sim-tb-rename">
                          Rename
                        </button>
                        <button type="button" className={cn(link, "text-danger")} disabled={p.busy} onClick={() => p.onDeleteFile(path)} data-testid="sim-tb-delete">
                          Delete
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">No testbench yet. A testbench is a module that instantiates the design, drives its inputs and checks its outputs.</p>
            )}
          </section>

          <section className={box} aria-labelledby="sim-configs-title" data-testid="sim-configs">
            <div className="mb-2 flex items-center gap-1.5">
              <h2 id="sim-configs-title" className="mr-auto text-sm font-semibold">
                Configurations
              </h2>
              <button type="button" className="rounded border border-border px-1.5 py-0.5 text-xs hover:bg-muted disabled:opacity-50" disabled={p.busy || config.simulations.length >= MAX_SIMULATIONS} onClick={() => setNaming({ kind: "new", from: defaultSimulation(config) })} data-testid="sim-config-new">
                + New
              </button>
            </div>
            <ul className="space-y-1">
              {allConfigs.map((c) => {
                const on = c.id === sim.id;
                const full = on ? sim : config.simulations.find((s) => s.id === c.id) ?? defaultSimulation(config);
                return (
                  <li key={c.id} className={cn("rounded-md border px-2 py-1.5 text-xs", on ? "border-brand/50 bg-brand/5" : "border-border")} data-testid="sim-config-item" data-name={c.name} data-selected={on}>
                    <button type="button" className="w-full text-left font-medium disabled:opacity-100" aria-current={on ? "true" : undefined} disabled={p.busy} onClick={() => pick(c.id)} data-testid="sim-config-pick">
                      {c.name}
                    </button>
                    <div className="mt-0.5 flex flex-wrap gap-x-2.5">
                      <button type="button" className={link} disabled={p.busy || config.simulations.length >= MAX_SIMULATIONS} onClick={() => setNaming({ kind: "copy", from: full })} data-testid="sim-config-copy">
                        Duplicate
                      </button>
                      {c.id !== DEFAULT_SIMULATION_ID && (
                        <>
                          <button type="button" className={link} disabled={p.busy} onClick={() => setNaming({ kind: "rename", from: full })} data-testid="sim-config-rename">
                            Rename
                          </button>
                          <button type="button" className={cn(link, "text-danger")} disabled={p.busy} onClick={() => setRemoving(full)} data-testid="sim-config-delete">
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <section className={cn(box, "order-first lg:order-none")} aria-label={view === "history" ? "Simulation History" : "Simulation console"} data-testid="sim-main" data-view={view}>
          {view === "history" ? (
            <>
              <h2 className="mb-2 text-sm font-semibold">Simulation History</h2>
              <SimulationHistory
                runs={p.runs}
                opened={p.opened}
                now={now}
                freshness={p.freshness}
                running={p.busy}
                onOpen={p.onOpenRun}
                onClose={() => p.onOpenRun(null)}
                onRepeat={(r) => {
                  setView("console");
                  p.onRepeat(r);
                }}
                onSettingsNow={(c) => run({ ...c, sources: c.sources?.filter((s) => s in files) ?? null })}
                onWaveform={p.onWaveform}
                onDownload={p.onDownload}
                onDelete={p.onDelete}
              />
            </>
          ) : p.live ? (
            <LiveConsole {...p.live} />
          ) : (
            <div className="space-y-3">
              <div>
                <h2 className="mb-1 text-sm font-semibold">Next run: {sim.name}</h2>
                <div data-testid="sim-summary">
                  <Facts
                    rows={[
                      ["Design top", <span key="d" className="font-mono">{build.resolved.designTop || "none"}</span>, "sim-summary-design-top"],
                      ["Simulation top", <span key="s" className="font-mono">{build.resolved.simTop || "none"}</span>, "sim-summary-sim-top"],
                      ["Compiled files", build.request.files.map((x) => x.name).join(", ") || "none", "sim-summary-files"],
                      ["Settings", settingsText(build.resolved)],
                    ]}
                  />
                </div>
                {errors.length > 0 && (
                  <div className="mt-2 rounded-md border border-danger/40 bg-danger/10 px-2 py-1.5 text-xs" data-testid="sim-blocked">
                    <p className="font-medium">This configuration can&apos;t run yet:</p>
                    <ul className="list-disc pl-4">
                      {errors.map((e) => (
                        <li key={e.text}>{e.text}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              {f ? (
                <div className="space-y-2 border-t border-border pt-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <h2 className="text-sm font-semibold">Last run: {f.run.record.configName}</h2>
                    <span className="text-muted-foreground">{f.at.toLocaleTimeString()}</span>
                    {f.run.result.vcdBytes > 0 && p.onWaveformTab && (
                      <button type="button" className={link} onClick={p.onWaveformTab} data-testid="sim-open-wave">
                        Open waveform
                      </button>
                    )}
                    <span className="ml-auto text-muted-foreground" data-testid="sim-saved" data-saved={f.saved ? String(f.saved.ok) : "saving"}>
                      {savedText(f.saved)}
                    </span>
                  </div>
                  {stale && (
                    <p className="rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs" data-testid="sim-stale">
                      {f.run.record.rerunOf ? "This is a repeat of an earlier run, with that run's own files and settings. It says nothing about the current files." : `${since.changes.map((c) => c.text).join(" ")} Run again for a result about the current project.`}
                    </p>
                  )}
                  <FinishedConsole run={f.run} onJump={f.run.record.rerunOf ? undefined : p.onEdit} />
                </div>
              ) : (
                <p className="border-t border-border pt-3 text-xs text-muted-foreground" data-testid="sim-idle">
                  Nothing has run since you opened this page. Press Run Simulation, or open an earlier result under Previous Runs.
                </p>
              )}
            </div>
          )}
        </section>

        <section className={box} aria-labelledby="sim-config-title">
          <h2 id="sim-config-title" ref={configRef} tabIndex={-1} className="mb-2 rounded text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-ring">
            Simulation configuration
          </h2>
          <SimulationConfigPanel
            sim={sim}
            issues={build.issues}
            engine={engine}
            sources={allSources}
            chosen={chosen}
            testbenches={runnable}
            chosenTestbenches={chosenTb}
            designModules={allDeclarations(files).filter((m) => m.kind === "module" && chosen.includes(m.file))}
            simModules={simulationTops(project, sim)}
            automatic={{ designTop: sim.designTop ? "" : build.resolved.designTop, simTop: automaticSimTop(project, sim) ?? "" }}
            folders={allFolders(Object.keys(files), config.folders)}
            disabled={running}
            onChange={change}
          />
        </section>
      </div>

      {naming && (
        <NameDialog
          title={naming.kind === "rename" ? "Rename configuration" : naming.kind === "copy" ? `Duplicate ${naming.from.name}` : "New simulation configuration"}
          initial={naming.kind === "rename" ? naming.from.name : naming.kind === "copy" ? copyName(config, naming.from.name) : ""}
          note={naming.kind === "new" ? "It starts with the Default Simulation's settings. Change them on the right." : null}
          submit={naming.kind === "rename" ? "Rename" : "Create"}
          problem={(name) => simulationNameProblem(config, name, naming.kind === "rename" ? naming.from.id : null)}
          onClose={() => setNaming(null)}
          onSubmit={(name) => {
            onConfig(naming.kind === "rename" ? withSimulation(config, { ...naming.from, name: name.trim() }, allSources) : addSimulation(config, naming.from, name, crypto.randomUUID()));
            setNaming(null);
          }}
        />
      )}
      <ConfirmDialog
        open={!!removing}
        title={`Delete ${removing?.name ?? ""}?`}
        body="Only this configuration is deleted. Testbench files, design files and earlier runs stay."
        confirmLabel="Delete configuration"
        danger
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) onConfig(removeSimulation(config, removing.id));
          setRemoving(null);
        }}
        testId="sim-config-delete-dialog"
      />
    </div>
  );
}

const isTestbenchSide = (path: string, files: Record<string, string>) => {
  if (!/\.(v|vh|sv|svh)$/i.test(path)) return false;
  // Testbenches by the naming rule, and include files that sit in a folder with one.
  const folder = path.split("/").slice(0, -1).join("/");
  if (!isHeader(path)) return isTestbenchName(path);
  return !!folder && Object.keys(files).some((f) => !isHeader(f) && isTestbenchName(f) && f.startsWith(`${folder}/`));
};

const modulesText = (path: string, text: string) => {
  const names = declarations(path, text).filter((m) => m.kind === "module" || m.kind === "program").map((m) => m.name);
  return names.length ? `Declares ${names.slice(0, 3).join(", ")}${names.length > 3 ? ", …" : ""}` : "Declares no module";
};

const settingsText = (s: SimConfig) =>
  [
    s.generation === "2012" ? "SystemVerilog-2012" : "Verilog-2005",
    s.includeDirs.length ? `includes from ${s.includeDirs.join(", ")}` : "",
    Object.keys(s.defines).length ? `defines ${Object.entries(s.defines).map(([k, v]) => (v ? `${k}=${v}` : k)).join(", ")}` : "",
    Object.keys(s.parameters).length ? `parameters ${Object.entries(s.parameters).map(([k, v]) => `${k}=${v}`).join(", ")}` : "",
    s.plusargs.join(" "),
    s.seed === null ? "no seed" : `seed ${s.seed}`,
    s.simTimeLimit ? `at most ${s.simTimeLimit.value} ${s.simTimeLimit.unit} simulated` : "",
    `at most ${s.runTimeoutSec} s of real time`,
    s.waveform ? "" : "no waveform",
  ]
    .filter(Boolean)
    .join(" · ");

function jobStatus(p: SimulationStudioProps, stale: boolean): string {
  if (p.live) return SIM_PHASE_LABEL[p.live.phase];
  if (p.busy) return "The compiler is running";
  if (!p.finished) return "Ready";
  const r = p.finished.run.record;
  return `${headline(r.state, r.functional)}${stale ? (r.rerunOf ? " (repeat of an earlier run)" : " (before your latest changes)") : ""}`;
}

function savedText(s: RecordOutcome | null) {
  if (!s) return "Saving to the history…";
  if (!s.ok) return "Not saved to the history";
  if (s.inputsSaved === false) return "Saved to the history, without its own files (it can't be repeated exactly)";
  return "Saved to the history";
}

const Fact = ({ name, value, mono, testId }: { name: string; value: string; mono?: boolean; testId: string }) => (
  <span className="min-w-0">
    <span className="text-muted-foreground">{name} </span>
    <span className={cn("break-all font-medium", mono && "font-mono")} data-testid={testId}>
      {value}
    </span>
  </span>
);

function NameDialog({ title, initial, note, submit, problem, onClose, onSubmit }: { title: string; initial: string; note: string | null; submit: string; problem: (name: string) => string | null; onClose: () => void; onSubmit: (name: string) => void }) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onClose={onClose} title={title} testId="sim-name-dialog">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          const why = problem(name);
          if (why) setError(why);
          else onSubmit(name);
        }}
      >
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Name</span>
          <input className="w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm" value={name} maxLength={80} autoFocus placeholder="Counter Reset Test" onChange={(e) => { setName(e.target.value); setError(null); }} data-testid="sim-name-input" />
        </label>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        {error && (
          <p className="text-sm text-danger" role="alert" data-testid="sim-name-error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" data-testid="sim-name-ok">
            {submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
