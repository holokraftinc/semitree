"use client";

import { useEffect, useState } from "react";
import { Container } from "@/components/ui/Container";
import { cn } from "@/lib/utils/cn";
import { StorageManager } from "../../components/StorageManager";
import { SyncCentre } from "../../components/SyncCentre";

const PARTS = [
  { id: "sync", label: "Sync" },
  { id: "storage", label: "Storage" },
] as const;

/** How every project stands with the account, and what Chip Lab takes on this Mac's disk. */
export default function Sync() {
  const [part, setPart] = useState<(typeof PARTS)[number]["id"]>("sync");
  useEffect(() => {
    if (new URLSearchParams(location.search).get("part") === "storage") setPart("storage");
  }, []);
  return (
    <Container className="max-w-5xl space-y-6 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Sync Centre</h1>
        <div className="flex gap-1.5" role="tablist">
          {PARTS.map((p) => (
            <button key={p.id} type="button" role="tab" aria-selected={part === p.id} onClick={() => setPart(p.id)} data-testid={`centre-${p.id}`} className={cn("rounded-full border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", part === p.id ? "border-brand bg-brand/10 font-medium text-brand" : "border-border hover:bg-muted")}>
              {p.label}
            </button>
          ))}
        </div>
      </div>
      {part === "sync" ? <SyncCentre /> : <StorageManager />}
    </Container>
  );
}
