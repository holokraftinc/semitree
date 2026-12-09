import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { TransistorExplorerLoader } from "@/app/lab/electronics/Loaders";

export const metadata: Metadata = pageMeta({
  title: "Transistor Explorer – MOSFET, FinFET and GAA in 3D",
  description: "Planar MOSFET, FinFET, gate-all-around nanowire and nanosheet transistors in 3D: rotate, isolate, explode and inspect source, drain, gate, channel, gate dielectric, substrate and contacts.",
  path: "/labs/transistor/",
});

/** Phase 4 brief route. The same lab stays at /lab/electronics/transistors/ for old links. */
export default function TransistorPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Transistor explorer</h1>
      <TransistorExplorerLoader />
    </div>
  );
}
