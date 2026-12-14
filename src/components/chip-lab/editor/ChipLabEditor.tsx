"use client";

import dynamic from "next/dynamic";

/**
 * The Verilog editor, loaded on demand: CodeMirror is split into its own chunk that downloads only on a Chip Lab
 * design page, never with the rest of the site. Browser-only (it needs the DOM and IndexedDB).
 */
export const ChipLabEditor = dynamic(() => import("./VerilogEditor"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[60vh] min-h-[18rem] items-center justify-center rounded-xl border border-border bg-card text-sm text-muted-foreground shadow-card" data-testid="editor-loading">
      Loading the editor…
    </div>
  ),
});
