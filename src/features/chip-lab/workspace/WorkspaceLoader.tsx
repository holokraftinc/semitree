"use client";

import dynamic from "next/dynamic";

/**
 * The HDL workspace, loaded on demand: CodeMirror and the workspace code download only on a Chip Lab design page.
 * Browser-only (it needs the DOM, IndexedDB and Web Workers).
 */
export const WorkspaceLoader = dynamic(() => import("./HdlWorkspace"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[60vh] min-h-[18rem] items-center justify-center rounded-xl border border-border bg-card text-sm text-muted-foreground shadow-card" data-testid="workspace-loading">
      Loading the workspace…
    </div>
  ),
});
