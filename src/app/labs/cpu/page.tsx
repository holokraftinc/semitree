import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { CpuExplorerLoader } from "@/app/lab/electronics/Loaders";

export const metadata: Metadata = pageMeta({
  title: "CPU architecture explorer",
  description: "A four-core processor in 3D: ALU, registers, control unit, caches, memory and data buses, with a step-by-step instruction cycle that shows how they work together.",
  path: "/labs/cpu/",
});

/** Phase 4 brief route. The same lab stays at /lab/electronics/cpu/ for old links. */
export default function CpuPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">CPU architecture explorer</h1>
      <CpuExplorerLoader />
    </div>
  );
}
