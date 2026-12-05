"use client";

import dynamic from "next/dynamic";

const loading = () => (
  <div className="grid h-[calc(100dvh-4rem)] min-h-[560px] place-items-center bg-background text-sm text-muted-foreground" role="status">
    Loading the lab…
  </div>
);

export const PackagingExplorerLoader = dynamic(() => import("@/components/lab/packaging/PackagingExplorer").then((m) => m.PackagingExplorer), { ssr: false, loading });
