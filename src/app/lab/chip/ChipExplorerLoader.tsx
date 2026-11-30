"use client";

import dynamic from "next/dynamic";

// three.js only loads on this route, in the browser.
const ChipExplorer = dynamic(() => import("@/components/lab/chip/ChipExplorer").then((m) => m.ChipExplorer), {
  ssr: false,
  loading: () => (
    <div className="grid h-[calc(100dvh-4rem)] min-h-[560px] place-items-center text-sm text-slate-400" role="status">
      Loading the chip explorer…
    </div>
  ),
});

export function ChipExplorerLoader() {
  return <ChipExplorer />;
}
