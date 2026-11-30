"use client";

import Link from "next/link";
import { useState } from "react";
import type { Engine } from "@/three";
import { lessonHref, parseLaunch, type Launch } from "@/lib/learn/labLaunch";

/**
 * Lessons open labs with a query string (see `labHref`). The labs load only in
 * the browser (`ssr: false`), so they can read it on their first render.
 */
export function readLaunch(): Launch {
  if (typeof window === "undefined") return { context: {} };
  return parseLaunch(window.location.search);
}

/** The launch this page was opened with (read once). */
export function useLabLaunch(): Launch {
  const [launch] = useState(readLaunch);
  return launch;
}

/**
 * Apply a level and a component once a model has loaded: switch level (which
 * moves the camera to the level's preset), then select the part and fly to it.
 * Unknown ids are ignored by the engine.
 */
export function applyEngineTarget(engine: Engine, t: { level?: string; component?: string }, delayMs = 650): void {
  if (t.level) engine.api.setLevel(t.level);
  if (!t.component) return;
  const id = t.component;
  window.setTimeout(() => {
    engine.api.select(id);
    engine.api.focusComponent(id);
  }, delayMs);
}

/** "Opened from a lesson" strip with the task and a link back. Renders nothing without a lesson. */
export function LessonBanner({ launch }: { launch?: Launch }) {
  const own = useLabLaunch();
  const l = launch ?? own;
  const [open, setOpen] = useState(true);
  const from = l.context.from;
  if (!from || !open) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-teal-900/60 bg-teal-950/70 px-3 py-1.5 text-xs text-teal-50" role="note" data-testid="lesson-banner">
      <span className="font-semibold text-teal-300">From the lesson{l.context.title ? `: ${l.context.title}` : ""}</span>
      {l.context.task && (
        <span className="min-w-0 flex-1 text-teal-100/90" data-testid="lesson-task">
          <span className="text-teal-400">Try this:</span> {l.context.task}
        </span>
      )}
      <span className="ml-auto flex shrink-0 gap-2">
        <Link href={lessonHref(from)} className="rounded-md bg-teal-500/20 px-2 py-0.5 font-medium text-teal-100 hover:bg-teal-500/30" data-testid="back-to-lesson">
          ‹ Back to the lesson
        </Link>
        <button type="button" onClick={() => setOpen(false)} className="rounded-md px-1.5 text-teal-300 hover:bg-teal-500/20" aria-label="Hide the lesson note">
          ×
        </button>
      </span>
    </div>
  );
}
