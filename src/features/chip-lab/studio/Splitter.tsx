"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils/cn";
import { clamp } from "./studio-prefs";

/**
 * The bar between two panels: drag it, or focus it and use the arrow keys. While dragging it only calls `onLive` (a
 * CSS variable), so nothing re-renders until the drag ends.
 */
export function Splitter({
  axis,
  invert = false,
  value,
  range,
  label,
  onLive,
  onCommit,
  className,
  testId,
}: {
  /** "x" sits between columns, "y" between rows. */
  axis: "x" | "y";
  /** The panel being sized is after the bar. */
  invert?: boolean;
  value: number;
  range: readonly [number, number];
  label: string;
  onLive: (v: number) => void;
  onCommit: (v: number) => void;
  className?: string;
  testId: string;
}) {
  const drag = useRef<{ start: number; value: number; now: number } | null>(null);
  const pos = (e: React.PointerEvent) => (axis === "x" ? e.clientX : e.clientY);
  const end = () => {
    if (!drag.current) return;
    const v = drag.current.now;
    drag.current = null;
    onCommit(v);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={range[0]}
      aria-valuemax={range[1]}
      title={`${label}: drag, or use the arrow keys`}
      className={cn("group relative z-10 flex shrink-0 touch-none items-center justify-center bg-border/60 hover:bg-brand/50 focus-visible:bg-brand", axis === "x" ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize", className)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: pos(e), value, now: value };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.now = clamp(d.value + (pos(e) - d.start) * (invert ? -1 : 1), range);
        onLive(d.now);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(e) => {
        const more = axis === "x" ? "ArrowRight" : "ArrowDown";
        const less = axis === "x" ? "ArrowLeft" : "ArrowUp";
        const dir = e.key === more ? 1 : e.key === less ? -1 : 0;
        const v = e.key === "Home" ? range[0] : e.key === "End" ? range[1] : dir ? value + dir * (invert ? -1 : 1) * (e.shiftKey ? 48 : 16) : null;
        if (v === null) return;
        e.preventDefault();
        onCommit(clamp(v, range));
      }}
      data-testid={testId}
    >
      <span aria-hidden className={cn("rounded-full bg-muted-foreground/40 group-hover:bg-brand", axis === "x" ? "h-8 w-0.5" : "h-0.5 w-8")} />
    </div>
  );
}
