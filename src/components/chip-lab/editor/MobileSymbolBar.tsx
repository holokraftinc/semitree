"use client";

import { cn } from "@/lib/utils/cn";

/** The keys phones hide behind extra keyboard pages, in the order of the brief, plus Tab for indenting. */
export const SYMBOLS = [";", "[", "]", "{", "}", "<=", "=", "&", "|", "~", "^", "(", ")"] as const;

/**
 * A row of Verilog symbols above the phone keyboard. Tapping one inserts it at the cursor and keeps the editor
 * focused, so the keyboard stays open:
 *  - pointerdown/mousedown are cancelled, so the button never takes focus from the editor;
 *  - the buttons are out of the tab order (keyboard users have the real keys);
 *  - onInsert refocuses the editor anyway, inside the same tap, for browsers that still move focus.
 */
export function MobileSymbolBar({
  onInsert,
  onTab,
  className,
}: {
  onInsert: (text: string) => void;
  onTab: () => void;
  className?: string;
}) {
  const keep = (e: React.SyntheticEvent) => e.preventDefault();
  const key =
    "h-10 min-w-[2.75rem] shrink-0 rounded-md border border-border bg-card px-2 font-mono text-base text-foreground " +
    "active:bg-muted touch-manipulation select-none";
  return (
    <div
      role="toolbar"
      aria-label="Verilog symbols"
      data-testid="symbol-bar"
      className={cn("flex gap-1.5 overflow-x-auto border-t border-border bg-muted/60 px-2 py-1.5 [scrollbar-width:none]", className)}
    >
      {SYMBOLS.map((s) => (
        <button
          key={s}
          type="button"
          tabIndex={-1}
          className={key}
          aria-label={`Insert ${s}`}
          data-symbol={s}
          onPointerDown={keep}
          onMouseDown={keep}
          onClick={() => onInsert(s)}
        >
          {s}
        </button>
      ))}
      <button type="button" tabIndex={-1} className={cn(key, "px-3 font-sans text-sm")} aria-label="Indent" data-symbol="tab" onPointerDown={keep} onMouseDown={keep} onClick={onTab}>
        Tab
      </button>
    </div>
  );
}
