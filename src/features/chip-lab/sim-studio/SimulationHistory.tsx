"use client";

/**
 * Simulation History: every simulation this project keeps, and one of them opened. What is shown of a run is what was
 * recorded when it ran. Repeating a run makes a new one; nothing here changes an old one.
 */
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { ConfirmDialog } from "../projects/DesignDialogs";
import { shortFreshness, type Freshness } from "../results/freshness";
import { FreshnessNote } from "../results/LatestResults";
import type { AssertionResult } from "../workspace/assertions";
import type { RunListRow } from "../workspace/run-history";
import type { SimConfig } from "./sim-config";
import { outcomeTone } from "./sim-outcome";
import { readSimulation } from "./sim-record";
import { FUNCTIONAL_LABEL, SIM_STATE_LABEL } from "./sim-types";
import { AssertionList, duration, Facts, Headline, pre, Stages, TONE } from "./SimulationResult";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "medium" });
const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 8) : null);
const pairs = (m: Record<string, string>) => Object.entries(m).map(([k, v]) => (v ? `${k}=${v}` : k)).join(", ");

export type RunFileKind = "log" | "waveform" | "inputs" | "report";

export interface OpenedRun {
  run: RunListRow;
  text: string | null | "loading";
  assertions: AssertionResult[] | null;
}

export interface SimulationHistoryProps {
  /** Null while loading. */
  runs: RunListRow[] | null;
  opened: OpenedRun | null;
  /** Fingerprints of the files the selected configuration would run now. */
  now: { design: string; testbench: string } | null;
  /** How each run stands against the project as it is now, by run. */
  freshness: ReadonlyMap<string, Freshness>;
  running: boolean;
  onOpen: (run: RunListRow) => void;
  onClose: () => void;
  onRepeat: (run: RunListRow) => void;
  onSettingsNow: (config: SimConfig, run: RunListRow) => void;
  onWaveform: (run: RunListRow) => void;
  /** Resolves to a message when the file couldn't be fetched. */
  onDownload: (run: RunListRow, what: RunFileKind) => Promise<string | null>;
  onDelete: (run: RunListRow) => Promise<void>;
}

export function SimulationHistory(p: SimulationHistoryProps) {
  if (p.runs === null) return <p className="text-xs text-muted-foreground">Loading the simulation history…</p>;
  const sims = p.runs.filter((r) => r.kind === "simulate");
  if (p.opened?.run.kind === "simulate") return <RunDetail {...p} opened={p.opened} key={p.opened.run.id} />;
  if (!sims.length)
    return (
      <p className="text-xs text-muted-foreground" data-testid="sim-history-empty">
        No simulations yet. Each run is kept here with its result, settings, log and exact files.
      </p>
    );
  const cell = "px-2 py-1.5 align-top";
  return (
    <div className="space-y-1.5">
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[46rem] text-left text-xs" data-testid="sim-history">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr>
              {["Started", "Configuration", "Design version", "Testbench version", "Simulator", "Status", "Runtime"].map((h) => (
                <th key={h} scope="col" className="px-2 py-1.5 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sims.map((r) => {
              const s = readSimulation(r)!;
              return (
                <tr key={r.id} className="border-t border-border hover:bg-muted/40" data-testid="sim-history-row" data-run={r.id} data-state={s.state} data-functional={s.functional} data-config={s.configName ?? ""}>
                  <td className={cell}>
                    <button type="button" className="text-left underline decoration-border underline-offset-2 hover:decoration-current" onClick={() => p.onOpen(r)} data-testid="sim-history-open">
                      {when(s.startedAt ?? r.created_at)}
                    </button>
                    <span className="block font-mono text-[10px] text-muted-foreground">{short(r.id)}</span>
                  </td>
                  <td className={cell}>
                    {s.configName ?? "–"}
                    {s.rerunOf && <span className="block text-[11px] text-muted-foreground">repeats {short(s.rerunOf)}</span>}
                  </td>
                  <td className={cell}>
                    Revision {r.design_revision}
                    <Version sha={s.designSha256} now={p.now?.design} />
                  </td>
                  <td className={cell}>
                    <span className="break-all">{r.testbench ?? "–"}</span>
                    <Version sha={s.testbenchSha256} now={p.now?.testbench} />
                  </td>
                  <td className={cell}>{r.engine}</td>
                  <td className={cn(cell, "font-medium", TONE[outcomeTone(s.state, s.functional)])}>
                    {SIM_STATE_LABEL[s.state]}
                    <span className="block font-normal">{FUNCTIONAL_LABEL[s.functional]}</span>
                    {shortFreshness(p.freshness.get(r.id)) && (
                      <span className="block font-normal text-warning" data-testid="sim-history-older">
                        {shortFreshness(p.freshness.get(r.id))}
                      </span>
                    )}
                  </td>
                  <td className={cell}>{duration(r.duration_ms)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">A project keeps its newest 100 runs, and the newest 20 waveforms. Runs kept as evidence on the project page stay as well.</p>
    </div>
  );
}

function Version({ sha, now }: { sha: string | null; now?: string }) {
  if (!sha) return null;
  return (
    <span className="block font-mono text-[10px] text-muted-foreground">
      {short(sha)}
      {now && <span className="font-sans">{sha === now ? " · same as now" : " · not the current files"}</span>}
    </span>
  );
}

function RunDetail(p: SimulationHistoryProps & { opened: OpenedRun }) {
  const { run, text, assertions } = p.opened;
  const s = readSimulation(run)!;
  const c = s.config;
  const [note, setNote] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => setNote(null), [run.id]);
  const download = async (what: RunFileKind) => setNote(await p.onDownload(run, what));
  return (
    <div className="space-y-2.5" data-testid="sim-run" data-run={run.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" onClick={p.onClose} data-testid="sim-run-back">
          ← All runs
        </Button>
        <span className="text-sm font-medium">{s.configName ?? "Simulation"}</span>
        <span className="text-xs text-muted-foreground">{when(s.startedAt ?? run.created_at)}</span>
      </div>
      <FreshnessNote freshness={p.freshness.get(run.id)} testId="sim-run-older" />
      <Headline state={s.state} reason={s.stateReason} functional={s.functional} functionalReason={s.functionalReason} />
      {s.stages ? <Stages stages={s.stages} /> : <p className="text-xs text-muted-foreground">Recorded before Chip Lab kept the result of each stage. The log has the details.</p>}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" disabled={p.running || !run.inputs_path} onClick={() => p.onRepeat(run)} data-testid="sim-run-repeat" title="A new run with this run's own files and settings, not the current ones">
          Run again with its original files
        </Button>
        {c && !s.listsCut && (
          <Button size="sm" variant="outline" disabled={p.running} onClick={() => p.onSettingsNow(c, run)} data-testid="sim-run-settings-now" title="A new run with these settings on the files as they are now">
            Run these settings on the current files
          </Button>
        )}
        {run.wave_path && (
          <Button size="sm" variant="outline" onClick={() => p.onWaveform(run)} data-testid="sim-run-wave">
            Open waveform
          </Button>
        )}
      </div>
      {!run.inputs_path && <p className="text-xs text-muted-foreground" data-testid="sim-run-no-inputs">This run&apos;s own files weren&apos;t stored, so it can&apos;t be repeated exactly.</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="text-muted-foreground">Download:</span>
        {run.log_path && <Get onClick={() => void download("log")} id="log">log</Get>}
        {run.wave_path && <Get onClick={() => void download("waveform")} id="waveform">waveform</Get>}
        {run.inputs_path && <Get onClick={() => void download("inputs")} id="inputs">original files and settings</Get>}
        <Get onClick={() => void download("report")} id="report">report (JSON)</Get>
        <button type="button" className="ml-auto text-danger underline" onClick={() => setAsking(true)} data-testid="sim-run-delete">
          Delete this run
        </button>
      </div>
      {note && <p className="text-xs text-danger" role="alert" data-testid="sim-run-note">{note}</p>}
      <details open className="rounded-md border border-border p-2">
        <summary className="cursor-pointer text-xs font-semibold">Configuration and versions</summary>
        <div className="mt-1.5" data-testid="sim-run-config">
          <Facts
            rows={[
              ["Run", <span key="r" className="font-mono">{run.id}</span>],
              ["Repeats run", s.rerunOf && <span key="o" className="font-mono">{s.rerunOf}</span>, "sim-run-origin"],
              ["Design top", s.designTop],
              ["Simulation top", s.simTop],
              ["Design files", c?.sources && !s.listsCut ? `${c.sources.length}: ${c.sources.join(", ")}` : null],
              ["Testbench files", c ? c.testbenches.join(", ") : run.testbench],
              ["Design version", `revision ${run.design_revision}${s.designSha256 ? `, fingerprint ${short(s.designSha256)}` : ""}`],
              ["Testbench version", s.testbenchSha256 && `fingerprint ${short(s.testbenchSha256)}`],
              ["Engine", `${run.engine} (${run.engine_version})`],
              ["Environment", s.environment],
              ["Language", c && (c.generation === "2012" ? "SystemVerilog-2012" : "Verilog-2005")],
              ["Include directories", c?.includeDirs.join(", ")],
              ["Defines", c && pairs(c.defines)],
              ["Parameters", c && pairs(c.parameters)],
              ["Run-time arguments", c?.plusargs.join(" ")],
              ["Random seed", c && String(c.seed ?? "none")],
              ["Limits", c && `${c.simTimeLimit ? `${c.simTimeLimit.value} ${c.simTimeLimit.unit} simulated, ` : ""}${c.runTimeoutSec} s of real time`],
              ["Waveform", c && (c.waveform ? "on" : "off")],
              ["Exit status", run.exit_code === null ? "none" : String(run.exit_code)],
              ["Errors, warnings", `${run.errors}, ${run.warnings}`],
              ["Ended", s.endedAt && when(s.endedAt)],
              ["Runtime", duration(run.duration_ms)],
            ]}
          />
        </div>
      </details>
      <AssertionList assertions={assertions ?? []} />
      <div>
        <h3 className="mb-1 text-xs font-semibold">Log</h3>
        <pre className={cn(pre, "max-h-96")} tabIndex={0} data-testid="sim-run-log">
          {text === "loading" ? "Loading the log…" : (text ?? "This run's log isn't available.")}
        </pre>
      </div>
      <ConfirmDialog
        open={asking}
        title="Delete this run?"
        body="Its result, log, waveform and stored files are deleted for good. Your design and testbench files stay."
        confirmLabel="Delete run"
        danger
        onClose={() => setAsking(false)}
        onConfirm={async () => {
          await p.onDelete(run);
          setAsking(false);
        }}
        testId="sim-run-delete-dialog"
      />
    </div>
  );
}

const Get = ({ onClick, id, children }: { onClick: () => void; id: string; children: React.ReactNode }) => (
  <button type="button" className="underline" onClick={onClick} data-testid={`sim-download-${id}`}>
    {children}
  </button>
);

