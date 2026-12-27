"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { showInWorkspace } from "@/features/chip-lab/platform/device";
import type { RunListRow } from "@/features/chip-lab/workspace/run-history";
import { call, messageOf, onAppEvent } from "../lib/bridge";
import { when } from "./ConflictDialog";
import { size } from "./ImportPreview";

type Send = "nothing" | "reports" | "waveforms";
interface Run extends Omit<RunListRow, "kind"> {
  kind: "compile" | "simulate" | "synthesize";
  tree_sha256: string | null;
  execution: { job: string; end: string; peakMemory: number; loadMs: number; runMs: number; cpuMs: number } | null;
  /** Bytes of what is kept on this Mac. */
  kept: { log: number | null; wave: number | null; inputs: number | null; netlist: number | null };
  account: { state: "sent" | "waiting" | "failed"; wave: boolean; waveSent: boolean | null; problem: string | null } | null;
}
interface History {
  send: Send;
  keepWaves: number;
  linked: boolean;
  runs: Run[];
}

const KIND = { compile: "Compile and elaborate", simulate: "Simulation", synthesize: "Synthesis" };
const WORD: Record<string, string> = {
  success: "Finished", completed: "Finished", "preprocess-error": "Preprocessing error", "syntax-error": "Syntax error", "elaboration-error": "Elaboration error", failed: "Failed",
  unsupported: "Not supported", rejected: "Not started", cancelled: "Stopped", timeout: "Took too long", crashed: "The engine crashed", limit: "Stopped at the limit", "compile-failed": "Didn't compile",
};
const good = (r: Run) => (r.verdict ? r.verdict === "PASS" : r.status === "success" || r.status === "completed");
const field = "rounded-md border border-input bg-background px-2 py-1 text-xs";

/** Everything that was run in this project on this Mac: exactly what ran, how, what it made, and where that is kept. */
export function RunsPanel({ id }: { id: string }) {
  const [h, setH] = useState<History | null>(null);
  const [only, setOnly] = useState<"" | Run["kind"]>("");
  const [error, setError] = useState<string | null>(null);
  /** The run whose Delete was pressed once. */
  const [deleting, setDeleting] = useState<string | null>(null);
  const [log, setLog] = useState<{ run: Run; text: string } | null>(null);
  const read = useCallback(() => void call<History>("run_history", { id }).then(setH, (e) => setError(messageOf(e))), [id]);
  useEffect(() => {
    read();
    // A run is recorded without any word from the app, so the list is read again while it is in front.
    const every = setInterval(() => document.visibilityState === "visible" && read(), 3000);
    const stop = onAppEvent((e) => e === "sync" && read());
    return () => (clearInterval(every), stop());
  }, [read]);
  const act = (work: Promise<unknown>) => void work.then(() => (setError(null), read()), (e) => setError(messageOf(e)));
  if (!h) return <p className="text-sm text-muted-foreground">{error ?? "Reading the results…"}</p>;
  const rule = (send: Send, keepWaves: number) => act(call("set_storage_rule", { id, send, keepWaves }));
  const runs = h.runs.filter((r) => !only || r.kind === only);
  return (
    <div className="space-y-3 text-sm" data-testid="runs-panel">
      {error && <Alert variant="danger">{error}</Alert>}
      <details className="rounded-lg border border-border p-2" data-testid="runs-rule">
        <summary className="cursor-pointer text-xs font-medium">What is kept, and where</summary>
        <div className="mt-2 space-y-2 text-xs">
          <p className="text-muted-foreground">Results stay on this Mac: the last 100 runs of a project, with the newest waveforms. Your source files sync when Sync is on; what a run makes never does, unless you choose it here or for one run below.</p>
          <label className="block">
            Send new results to my account
            <select className={`${field} mt-1 block w-full`} value={h.send} disabled={!h.linked} onChange={(e) => rule(e.target.value as Send, h.keepWaves)} data-testid="runs-send">
              <option value="nothing">Nothing (as it is)</option>
              <option value="reports">Outcome and log</option>
              <option value="waveforms">Outcome, log and waveform (up to 8 MB each)</option>
            </select>
          </label>
          {!h.linked && <p className="text-muted-foreground">Turn on Sync for this project to choose this.</p>}
          <label className="block">
            Waveforms to keep on this Mac
            <select className={`${field} mt-1 block w-full`} value={h.keepWaves} onChange={(e) => rule(h.send, Number(e.target.value))} data-testid="runs-keep-waves">
              {[20, 10, 5, 1, 0].map((n) => (
                <option key={n} value={n}>
                  {n ? `The newest ${n}` : "None"}
                </option>
              ))}
              {![20, 10, 5, 1, 0].includes(h.keepWaves) && <option value={h.keepWaves}>The newest {h.keepWaves}</option>}
            </select>
          </label>
        </div>
      </details>
      <select aria-label="Which runs" className={field} value={only} onChange={(e) => setOnly(e.target.value as typeof only)} data-testid="runs-only">
        <option value="">All runs</option>
        <option value="compile">Compiles and elaborations</option>
        <option value="simulate">Simulations</option>
        <option value="synthesize">Syntheses</option>
      </select>
      {!runs.length && <p className="text-muted-foreground">Nothing was run yet.</p>}
      <ul className="space-y-2">
        {runs.map((r) => (
          <li key={r.id} className="rounded-lg border border-border p-2" data-testid="runs-row" data-kind={r.kind} data-status={r.status} data-account={r.account?.state ?? ""}>
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 break-words">
                {KIND[r.kind]} {r.top_module && <span className="font-mono text-xs">{r.top_module}</span>}
              </span>
              <Badge variant={good(r) ? "success" : "warning"}>{r.verdict ?? WORD[r.status] ?? r.status}</Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              {when(r.created_at)}, revision {r.design_revision}
              {r.git_commit && `, commit ${r.git_commit.slice(0, 7)}${r.git_dirty ? " with changes" : ""}`}, {(r.duration_ms / 1000).toFixed(1)} s
            </p>
            <details className="mt-1 text-xs">
              <summary className="cursor-pointer text-muted-foreground" data-testid="runs-details">
                Exactly what ran
              </summary>
              <Facts run={r} />
            </details>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {r.kept.wave !== null && r.wave_path && (
                <Button size="sm" variant="outline" onClick={() => showInWorkspace({ run: r.id }) || setError("Waveforms open in the workspace view. Choose Workspace view above the editor.")} data-testid="runs-wave">
                  Waveform
                </Button>
              )}
              {r.kept.log !== null && (
                <Button size="sm" variant="outline" onClick={() => void call<ArrayBuffer>("read_run_file", { id: r.id, kind: "log" }).then((b) => setLog({ run: r, text: new TextDecoder().decode(b) }), (e) => setError(messageOf(e)))} data-testid="runs-log">
                  Log
                </Button>
              )}
              {h.linked && r.kind !== "synthesize" && r.account?.state !== "sent" && (
                <Button size="sm" variant="ghost" disabled={r.account?.state === "waiting"} onClick={() => act(call("send_run", { id: r.id, wave: r.kept.wave !== null && r.kept.wave <= 8 << 20 }))} data-testid="runs-keep">
                  {r.account?.state === "waiting" ? "Waiting to be sent" : r.account ? "Send again" : "Keep in my account too"}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => (deleting === r.id ? act(call("delete_run", { id: r.id })) : setDeleting(r.id))} onBlur={() => setDeleting(null)} data-testid="runs-delete">
                {deleting === r.id ? "Delete it for good?" : "Delete"}
              </Button>
            </div>
            {r.account?.state === "sent" && <p className="mt-1 text-xs text-muted-foreground">In your account too{r.kept.wave !== null && !r.account.waveSent ? ", without its waveform" : ""}.</p>}
            {r.account?.state === "failed" && <p className="mt-1 text-xs text-warning">Not sent: {r.account.problem}</p>}
          </li>
        ))}
      </ul>
      <Dialog open={!!log} onClose={() => setLog(null)} title={log ? `Log of ${when(log.run.created_at)}` : ""} wide testId="runs-log-text">
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border p-3 font-mono text-xs">{log?.text.slice(0, 500_000) || "The log is empty."}</pre>
      </Dialog>
    </div>
  );
}

/** What ties a run to its sources and settings. */
function Facts({ run: r }: { run: Run }) {
  const config = Object.entries((r.config ?? {}) as Record<string, unknown>).filter(([, v]) => v !== null && v !== "" && !(typeof v === "object" && !Object.keys(v as object).length));
  const x = r.execution;
  const stages = r.summary as { compilation?: string; elaboration?: string } | null;
  const rows: [string, string | null | undefined][] = [
    ["Run", r.id],
    ["Revision", `${r.design_revision} on this Mac`],
    ["Project hash (SHA-256)", r.tree_sha256],
    ["Files that ran (SHA-256)", r.files_sha256],
    ["Git", r.git_commit && `${r.git_branch ?? "no branch"}, ${r.git_commit}${r.git_dirty ? ", with changes that weren't committed" : ""}`],
    ["Engine", `${r.engine} ${r.engine_version}`],
    ["Stages", r.kind === "compile" && stages?.compilation ? `compilation: ${stages.compilation}; elaboration: ${stages.elaboration}` : null],
    ["Testbench", r.testbench],
    ...config.map(([k, v]): [string, string] => [k, typeof v === "string" ? v : JSON.stringify(v)]),
    ["Errors and warnings", `${r.errors} and ${r.warnings}`],
    ["Job", x && `${x.job}: ${x.runMs} ms, ${x.cpuMs} ms of processor time, ${size(x.peakMemory)} of memory at most`],
    ["Kept on this Mac", (["log", "wave", "inputs", "netlist"] as const).filter((k) => r.kept[k] !== null).map((k) => `${{ log: "log", wave: "waveform", inputs: "copy of the sources", netlist: "netlist" }[k]} ${size(r.kept[k]!)}`).join(", ") || "only this record"],
  ];
  return (
    <dl className="mt-1 space-y-1 rounded bg-muted/50 p-2" data-testid="runs-facts">
      {rows.map(([k, v]) => v && (
        <div key={k}>
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="break-all font-mono text-[11px]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
