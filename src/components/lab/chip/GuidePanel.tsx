"use client";

import { useEffect } from "react";
import { LabButton } from "../engine/ui";
import type { RecordOutcome } from "@/lib/labs/completion";
import { GUIDE } from "./guide";

/** Guided exploration card, plus the highlight on the next control. */
export function GuidePanel({
  step,
  done,
  target,
  onNext,
  onBack,
  onClose,
  completion = null,
  onRestart,
}: {
  /** Set once the completion event has been recorded. */
  completion?: { done: number; total: number; levels: number; outcome: RecordOutcome } | null;
  onRestart?: () => void;
  step: number;
  done: boolean;
  target: string | null;
  onNext: () => void;
  onBack: () => void;
  onClose: () => void;
}) {
  const finished = step >= GUIDE.length;
  const s = GUIDE[Math.min(step, GUIDE.length - 1)];

  // Highlight the next action (one element at a time).
  useEffect(() => {
    const els = target && !finished ? Array.from(document.querySelectorAll<HTMLElement>(`[data-guide="${target}"]`)) : [];
    els.forEach((el) => el.classList.add("guide-pulse"));
    els[0]?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    return () => els.forEach((el) => el.classList.remove("guide-pulse"));
  }, [target, finished, step]);

  return (
    <div className="pointer-events-auto w-full max-w-md rounded-lg border border-brand/40 bg-card/95 p-3 text-xs text-foreground shadow-2xl" role="region" aria-label="Guided tour" data-testid="guide">
      <style>{GUIDE_CSS}</style>
      {finished ? (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-brand">Inside a Chip complete</p>
          <p className="text-sm font-semibold text-foreground">You went from a 45 mm package down to a 2 nm gate dielectric.</p>
          <p className="text-foreground/85">That is a span of more than seven orders of magnitude. Keep exploring any level, or start the tour again.</p>
          {completion && (
            <div className="rounded-md bg-brand/10 p-2 text-foreground" data-testid="completion">
              <p>
                <span className="font-medium text-brand">
                  {completion.done} of {completion.total} steps done
                </span>
                , {completion.levels} of 6 levels visited.
              </p>
              <p className="mt-1 text-muted-foreground">{completion.outcome.note}</p>
            </div>
          )}
          <div className="flex gap-2">
            <LabButton onClick={onBack}>Back</LabButton>
            {onRestart && <LabButton onClick={onRestart}>Start again</LabButton>}
            <LabButton onClick={onClose}>Close</LabButton>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-brand">
              Step {step + 1} of {GUIDE.length}
            </p>
            <div className="flex gap-0.5" aria-hidden>
              {GUIDE.map((g, i) => (
                <span key={g.id} className={`h-1.5 w-5 rounded-full ${i < step ? "bg-brand" : i === step ? "bg-brand/60" : "bg-border"}`} />
              ))}
            </div>
          </div>
          <p className="text-sm font-semibold text-foreground">{s.title}</p>
          <p className="text-foreground/85">{s.instruction}</p>
          {done && (
            <p className="rounded-md bg-brand/10 p-2 text-brand" role="status">
              ✓ {s.takeaway}
            </p>
          )}
          <div className="flex items-center gap-2">
            <LabButton onClick={onBack} disabled={step === 0}>
              Back
            </LabButton>
            <LabButton onClick={onNext} active={done} className={done ? "" : "opacity-80"} data-testid="guide-next">
              {done ? "Next step" : "Skip"}
            </LabButton>
            <button type="button" onClick={onClose} className="ml-auto text-[11px] text-muted-foreground hover:text-foreground/85">
              Close tour
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const GUIDE_CSS = `
@keyframes semitree-guide-pulse { 0%,100% { box-shadow: 0 0 0 0 rgb(var(--ring) / 0.0), 0 0 0 2px rgb(var(--ring) / 0.9); } 50% { box-shadow: 0 0 0 6px rgb(var(--ring) / 0.25), 0 0 0 2px rgb(var(--ring) / 1); } }
.guide-pulse { animation: semitree-guide-pulse 1.4s ease-in-out infinite; border-radius: 6px; position: relative; z-index: 1; }
input.guide-pulse { outline: 2px solid rgb(var(--ring)); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .guide-pulse { animation: none; box-shadow: 0 0 0 2px rgb(var(--ring)); } }
`;
