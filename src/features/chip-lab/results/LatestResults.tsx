"use client";

/**
 * The project's last compilation and last simulation, and whether they still describe the project. Shown in both
 * studios. It reads the stored run history, so it says the same after a reload, a new sign-in or on another computer.
 */
import { cn } from "@/lib/utils/cn";
import { COMPILE_CLASS_TEXT, type CompileClass } from "../workspace/project-build";
import type { RunListRow } from "../workspace/run-history";
import { headline, outcomeTone } from "../sim-studio/sim-outcome";
import { readSimulation } from "../sim-studio/sim-record";
import type { Freshness } from "./freshness";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Every reason a result isn't current, as a warning. Nothing for a current one. */
export function FreshnessNote({ freshness, testId, className }: { freshness: Freshness | undefined; testId?: string; className?: string }) {
  if (!freshness || freshness.state === "current") return null;
  return (
    <p role="status" className={cn("rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs", className)} data-testid={testId} data-changes={freshness.changes.map((c) => c.kind).join(" ")}>
      {freshness.changes.map((c) => c.text).join(" ")}
    </p>
  );
}

function outcome(run: RunListRow): { text: string; good: boolean } {
  if (run.kind === "compile") return { text: COMPILE_CLASS_TEXT[run.status as CompileClass] ?? run.status, good: run.status === "success" };
  const s = readSimulation(run)!;
  return { text: headline(s.state, s.functional), good: outcomeTone(s.state, s.functional) === "ok" };
}

function Latest({ name, none, run, freshness, onOpen, testId }: { name: string; none: string; run: RunListRow | undefined; freshness: Freshness | undefined; onOpen: (r: RunListRow) => void; testId: string }) {
  if (!run)
    return (
      <p data-testid={testId} data-state="none">
        <span className="font-medium">{name}:</span> <span className="text-muted-foreground">{none}</span>
      </p>
    );
  const o = outcome(run);
  const current = freshness?.state === "current";
  return (
    <p data-testid={testId} data-state={freshness?.state ?? "checking"} data-changes={freshness?.changes.map((c) => c.kind).join(" ") ?? ""} data-run={run.id}>
      <span className="font-medium">{name}:</span>{" "}
      {/* Green only while the result is about what is open now. */}
      <button type="button" className={cn("underline decoration-border underline-offset-2 hover:decoration-current", current && o.good ? "text-success" : current ? "" : "text-muted-foreground")} onClick={() => onOpen(run)} data-testid={`${testId}-open`}>
        {o.text}
      </button>{" "}
      <span className="text-muted-foreground">
        · {when(run.created_at)}
        {current ? " · for the current files and settings" : ""}
      </span>
      {freshness && !current && <span className="text-warning"> · {freshness.changes.map((c) => c.text).join(" ")}</span>}
    </p>
  );
}

export function LatestResults({ runs, freshness, onOpen }: { runs: RunListRow[] | null; freshness: ReadonlyMap<string, Freshness>; onOpen: (r: RunListRow) => void }) {
  if (!runs) return null;
  const compile = runs.find((r) => r.kind === "compile");
  const sim = runs.find((r) => r.kind === "simulate");
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl border border-border bg-card px-3 py-1.5 text-xs shadow-card" data-testid="latest-results" aria-label="Latest results" role="group">
      <Latest name="Last compilation" none="not compiled yet" run={compile} freshness={compile && freshness.get(compile.id)} onOpen={onOpen} testId="latest-compile" />
      <Latest name="Last simulation" none="not simulated yet" run={sim} freshness={sim && freshness.get(sim.id)} onOpen={onOpen} testId="latest-simulation" />
    </div>
  );
}
