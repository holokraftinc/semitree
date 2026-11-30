"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils/cn";
import { LEVELS, type ExplanationLevel } from "@/lib/learn/types";

export type LevelChoice = ExplanationLevel | "all";
const KEY = "semitree:learn-level";

/**
 * Explanation level for a lesson. Content inside is tagged with
 * `data-min-level` (shown from that level up) or `data-only-level` (shown at
 * that level only); CSS in globals.css hides the rest. Everything stays in the
 * HTML, so search engines and "All levels" see the whole lesson.
 */
export function LevelScope({ initial = "all", children }: { initial?: LevelChoice; children: ReactNode }) {
  const [level, setLevel] = useState<LevelChoice>(initial);
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(KEY) as LevelChoice | null;
      if (v && (v === "all" || LEVELS.some((l) => l.id === v))) setLevel(v);
    } catch {
      /* storage unavailable */
    }
  }, []);
  const choose = (v: LevelChoice) => {
    setLevel(v);
    try {
      window.localStorage.setItem(KEY, v);
    } catch {
      /* storage unavailable */
    }
  };
  const about = level === "all" ? "Every section, from simple explanations to engineering depth." : LEVELS.find((l) => l.id === level)!.about;
  return (
    <div data-level={level} className="space-y-10">
      <div className="sticky top-16 z-10 -mx-2 rounded-xl border border-border bg-background/95 px-3 py-2 shadow-sm backdrop-blur" data-testid="level-switch">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Explain it at</span>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Explanation level">
            {[...LEVELS.map((l) => ({ id: l.id as LevelChoice, label: l.label })), { id: "all" as LevelChoice, label: "All levels" }].map((l) => (
              <button
                key={l.id}
                type="button"
                role="radio"
                aria-checked={level === l.id}
                onClick={() => choose(l.id)}
                className={cn(
                  "rounded-full border px-3 py-0.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  level === l.id ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted-foreground hover:bg-muted",
                )}
                data-testid={`level-${l.id}`}
              >
                {l.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">{about}</span>
        </div>
      </div>
      {children}
    </div>
  );
}
