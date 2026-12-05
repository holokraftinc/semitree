import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { CircuitBuilderLoader } from "@/app/lab/electronics/Loaders";

export const metadata: Metadata = pageMeta({
  title: "Circuit builder",
  description: "Build digital circuits from switches, logic gates and LED outputs, with checked connections and ready-made adders, a multiplexer and a memory latch.",
  path: "/labs/circuit-builder/",
});

/** Phase 4 brief route. The same lab stays at /lab/electronics/circuits/ for old links. */
export default function CircuitBuilderPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Circuit builder</h1>
      <CircuitBuilderLoader />
    </div>
  );
}
