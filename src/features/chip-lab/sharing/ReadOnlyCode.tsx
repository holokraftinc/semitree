"use client";

import dynamic from "next/dynamic";

/** Read-only source view, loaded on demand (CodeMirror is its own chunk). */
export const ReadOnlyCode = dynamic(() => import("./ReadOnlyCodeView"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Loading the code…</div>,
});
