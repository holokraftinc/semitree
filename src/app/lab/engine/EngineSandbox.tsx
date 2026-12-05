"use client";

import dynamic from "next/dynamic";
import { ContentLinksProvider } from "@/components/lab/contentLinks";
import type { ContentLinks } from "@/lib/learn/labContent";

// three.js only loads on this route, in the browser.
const EngineWorkbench = dynamic(() => import("@/components/lab/engine/EngineWorkbench").then((m) => m.EngineWorkbench), {
  ssr: false,
  loading: () => (
    <div className="grid h-[calc(100dvh-4rem)] min-h-[480px] place-items-center text-sm text-muted-foreground" role="status">
      Loading the 3D engine…
    </div>
  ),
});

export function EngineSandbox({ links }: { links: ContentLinks }) {
  return (
    <ContentLinksProvider links={links}>
      <EngineWorkbench />
    </ContentLinksProvider>
  );
}
