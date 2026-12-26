"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { PRODUCT } from "@/features/chip-lab/branding";
import { COMPILER_VERSION } from "@/features/chip-lab/compiler/compiler-types";
import type { EngineKind } from "@/features/chip-lab/platform/engines";
import { YOSYS_VERSION } from "@/features/chip-lab/synthesis/synthesis-types";
import { cn } from "@/lib/utils/cn";
import { call, messageOf, onAppEvent, type OfflineState } from "../lib/bridge";
import type { CheckResult } from "../lib/engine-check";
import type { EngineReport } from "../lib/native-engine";

const card = "space-y-3 rounded-xl border border-border bg-card p-4";
const ENGINE: Record<EngineKind, string> = { compiler: PRODUCT.compiler, simulator: PRODUCT.simulator, synthesis: PRODUCT.synthesis, analysis: "Code analysis" };
const END: Record<EngineReport["end"], string> = { finished: "finished", stopped: "stopped", crashed: "ended by itself", "too-long": "took too long", "too-much-memory": "used too much memory", idle: "idle" };
const mb = (n: number) => (n ? `${Math.round(n / 2 ** 20)} MB` : "");
const secs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

function Mark({ ok }: { ok: boolean }) {
  return (
    <span className={cn("w-4 shrink-0 text-center font-semibold", ok ? "text-success" : "text-danger")}>
      <span aria-hidden>{ok ? "✓" : "✕"}</span>
      <span className="sr-only">{ok ? "Good:" : "Problem:"}</span>
    </span>
  );
}

/** Settings: whether everything Chip Lab needs without the internet is here and works, tried on this very Mac. */
export function OfflineSection() {
  const [state, setState] = useState<OfflineState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<CheckResult[]>([]);
  const [of, setOf] = useState(0);
  const [jobs, setJobs] = useState<EngineReport[]>([]);
  const stop = useRef<AbortController | null>(null);

  const look = useCallback((again: boolean) => {
    setBusy(true);
    void call<OfflineState>("offline_check", { again })
      .then(setState, (e) => setError(messageOf(e)))
      .finally(() => setBusy(false));
  }, []);
  const readJobs = () => void call<{ recent: EngineReport[] }>("engine_jobs").then((j) => setJobs(j.recent), () => {});
  useEffect(() => {
    look(false);
    readJobs();
    const end = onAppEvent((e) => e === "offline-checked" && look(false));
    return () => (end(), stop.current?.abort());
  }, [look]);

  // The pages and the engines are one download, so different versions mean a mixed-up app.
  const wrong = state && (state.versions.compiler !== COMPILER_VERSION || state.versions.simulator !== COMPILER_VERSION || state.versions.synthesis !== YOSYS_VERSION);
  const ready = state?.ready && !wrong;
  const running = !!stop.current;

  const test = async () => {
    const c = new AbortController();
    stop.current = c;
    setError(null);
    setResults([]);
    setOf(1);
    try {
      const { runChecks } = await import("../lib/engine-check");
      await runChecks((r, n) => (setOf(n), setResults((all) => [...all, r])), c.signal);
    } catch (e) {
      setError(messageOf(e));
    }
    stop.current = null;
    setOf((n) => n);
    setResults((all) => [...all]);
    readJobs();
  };
  const bad = results.filter((r) => !r.ok);
  const done = !running && results.length > 0 && results.length === of;

  return (
    <section className={card} data-testid="settings-offline" data-ready={state ? String(!!ready) : ""}>
      <h2 className="font-semibold">Working offline</h2>
      <p className="text-sm text-muted-foreground">
        The editor, compiler, simulator, synthesis, waveforms and templates are all inside the app. They work without the internet, and nothing is ever downloaded for them. Your code isn&apos;t sent anywhere to run it.
      </p>
      {state && (
        <>
          <p className={cn("text-sm font-medium", ready ? "text-success" : "text-danger")} data-testid="offline-state">
            {ready ? "Everything is here. Chip Lab is ready to work offline." : "Chip Lab isn't ready to work offline."}
          </p>
          {wrong && <p className="text-sm text-danger">The pages and the engines are of different versions. Install Chip Lab again.</p>}
          <ul className="space-y-1 text-sm" data-testid="offline-rows">
            {state.rows.map((r) => (
              <li key={r.id} className="flex gap-2" data-row={r.id} data-ok={r.ok}>
                <Mark ok={r.ok} />
                <span className="min-w-0">
                  {r.label} <span className="break-words text-muted-foreground">{r.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy || running} onClick={() => look(true)} data-testid="offline-again">
          {busy ? "Checking…" : "Check the files again"}
        </Button>
        {running ? (
          <Button size="sm" variant="ghost" onClick={() => stop.current?.abort()} data-testid="engines-stop">
            Stop
          </Button>
        ) : (
          <Button size="sm" onClick={() => void test()} data-testid="engines-test">
            Test the engines
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">Testing runs small and large designs with known answers through every engine and compares the results. It takes about a minute, and your projects aren&apos;t touched. Turn Wi-Fi off first to see that it needs no internet.</p>
      {results.length > 0 && (
        <div className="space-y-2" data-testid="engines-results" data-done={done} data-passed={results.length - bad.length} data-of={of}>
          <p className={cn("text-sm font-medium", bad.length ? "text-danger" : done ? "text-success" : "")} role="status">
            {running ? `${results.length} of ${of} done` : done ? (bad.length ? `${bad.length} of ${of} tests failed.` : `All ${of} tests gave the right answer.`) : `Stopped after ${results.length} of ${of}.`}
          </p>
          <div className="max-h-72 overflow-y-auto rounded-md border border-border">
            <table className="w-full text-xs">
              <thead className="sr-only">
                <tr>
                  <th>Result</th>
                  <th>Test</th>
                  <th>Time</th>
                  <th>Memory</th>
                </tr>
              </thead>
              <tbody>
                {[...bad, ...results.filter((r) => r.ok)].map((r) => (
                  <tr key={r.id} className="border-b border-border/60 last:border-0" data-testid="engine-case" data-id={r.id} data-ok={r.ok} data-ms={r.ms} data-report={JSON.stringify(r.report)}>
                    <td className="py-1 pl-2 align-top">
                      <Mark ok={r.ok} />
                    </td>
                    <td className="px-2 py-1">
                      {r.title}
                      {r.note && <span className={r.ok ? "text-muted-foreground" : "text-danger"}> ({r.note})</span>}
                      <span className="block text-muted-foreground">{ENGINE[r.engine]}</span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1 text-right align-top tabular-nums">{secs(r.ms)}</td>
                    <td className="whitespace-nowrap py-1 pr-2 text-right align-top tabular-nums">{mb(r.report?.peakMemory ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {jobs.length > 0 && (
        <details className="text-sm" data-testid="engine-jobs">
          <summary className="cursor-pointer text-muted-foreground">What the engines did last</summary>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs">
            {jobs.slice(0, 20).map((j) => (
              <li key={j.job} className="flex flex-wrap gap-x-3">
                <span>{new Date(j.startedAt).toLocaleTimeString("en-IN")}</span>
                <span>{ENGINE[j.kind]}</span>
                <span className="text-muted-foreground">
                  {j.end === "finished" && j.outcome ? j.outcome : END[j.end]} in {secs(j.loadMs + j.runMs)}
                  {j.peakMemory > 0 && `, ${mb(j.peakMemory)} at most`}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
