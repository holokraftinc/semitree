"use client";

import dynamic from "next/dynamic";

// Each lab loads only in the browser, and only on its own route (three.js stays off other pages).
const loading = () => (
  <div className="grid h-[calc(100dvh-4rem)] min-h-[560px] place-items-center bg-background text-sm text-muted-foreground" role="status">
    Loading the lab…
  </div>
);

export const WaferExplorerLoader = dynamic(() => import("@/components/lab/manufacturing/WaferExplorer").then((m) => m.WaferExplorer), { ssr: false, loading });
export const ProcessExplorerLoader = dynamic(() => import("@/components/lab/manufacturing/ProcessExplorer").then((m) => m.ProcessExplorer), { ssr: false, loading });
export const CrossSectionLabLoader = dynamic(() => import("@/components/lab/manufacturing/CrossSectionLab").then((m) => m.CrossSectionLab), { ssr: false, loading });
export const FabLessonLoader = dynamic(() => import("@/components/lab/manufacturing/ProcessExplorer").then((m) => m.ProcessExplorer), { ssr: false, loading });
