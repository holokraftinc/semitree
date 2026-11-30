"use client";

import { useEffect } from "react";
import { LabButton } from "../engine/ui";
import { GUIDE } from "./guide";

/** Guided exploration card, plus the highlight on the next control. */
export function GuidePanel({
  step,
  done,
  target,
  onNext,
  onBack,
  onClose,
}: {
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
    <div className="pointer-events-auto w-full max-w-md rounded-lg border border-teal-500/40 bg-slate-900/95 p-3 text-xs text-slate-200 shadow-2xl" role="region" aria-label="Guided tour" data-testid="guide">
      <style>{GUIDE_CSS}</style>
      {finished ? (
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-300">Tour complete</p>
          <p className="text-sm font-semibold text-slate-50">You went from a 45 mm package down to a 2 nm gate dielectric.</p>
          <p className="text-slate-300">That is a span of more than seven orders of magnitude. Keep exploring any level, or start the tour again.</p>
          <div className="flex gap-2">
            <LabButton onClick={onBack}>Back</LabButton>
            <LabButton onClick={onClose}>Close</LabButton>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-300">
              Step {step + 1} of {GUIDE.length}
            </p>
            <div className="flex gap-0.5" aria-hidden>
              {GUIDE.map((g, i) => (
                <span key={g.id} className={`h-1.5 w-5 rounded-full ${i < step ? "bg-teal-400" : i === step ? "bg-teal-400/60" : "bg-slate-700"}`} />
              ))}
            </div>
          </div>
          <p className="text-sm font-semibold text-slate-50">{s.title}</p>
          <p className="text-slate-300">{s.instruction}</p>
          {done && (
            <p className="rounded-md bg-teal-500/10 p-2 text-teal-100" role="status">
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
            <button type="button" onClick={onClose} className="ml-auto text-[11px] text-slate-500 hover:text-slate-300">
              Close tour
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const GUIDE_CSS = `
@keyframes semitree-guide-pulse { 0%,100% { box-shadow: 0 0 0 0 rgba(45,212,191,0.0), 0 0 0 2px rgba(45,212,191,0.9); } 50% { box-shadow: 0 0 0 6px rgba(45,212,191,0.25), 0 0 0 2px rgba(45,212,191,1); } }
.guide-pulse { animation: semitree-guide-pulse 1.4s ease-in-out infinite; border-radius: 6px; position: relative; z-index: 1; }
input.guide-pulse { outline: 2px solid #2dd4bf; outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { .guide-pulse { animation: none; box-shadow: 0 0 0 2px #2dd4bf; } }
`;
