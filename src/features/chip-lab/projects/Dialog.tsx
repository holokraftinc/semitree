"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

/**
 * A modal dialog on the browser's own <dialog> element: focus moves into it and stays there, Esc closes it, and
 * the page behind can't be clicked. Full-width sheet on phones, centred card on larger screens.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  wide = false,
  testId,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** "full" leaves room for texts side by side. */
  wide?: boolean | "full";
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // A click on the backdrop (the dialog element itself, outside its card) closes it.
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby={testId ? `${testId}-title` : undefined}
      data-testid={testId}
      className={cn(
        "m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/50 sm:m-auto sm:rounded-2xl",
        wide === "full" ? "sm:max-w-6xl" : wide ? "sm:max-w-3xl" : "sm:max-w-lg",
      )}
    >
      {open && (
        <div className="p-5 sm:p-6">
          <div className="mb-4 flex items-start justify-between gap-3">
            <h2 id={testId ? `${testId}-title` : undefined} className="text-lg font-semibold tracking-tight">
              {title}
            </h2>
            <button type="button" onClick={onClose} className="-m-1 rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Close">
              ✕
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
