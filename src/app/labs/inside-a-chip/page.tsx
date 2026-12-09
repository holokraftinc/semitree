import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { ChipExplorerLoader } from "@/app/lab/chip/ChipExplorerLoader";

export const metadata: Metadata = pageMeta({
  title: "Inside a Chip – 3D Processor Lab",
  description:
    "See what is inside a processor in 3D: package, heat spreader, substrate, silicon die, wiring, a single transistor and its nanometre-thin gate dielectric, with a ten-step guided tour.",
  path: "/labs/inside-a-chip/",
});

/**
 * Semitree's flagship 3D lab (Phase 3 brief). Six levels from the package to
 * the nanoscale channel, a guided tour that opens on arrival, and a completion
 * event. The explorer is shared with the original /lab/chip/ route.
 */
export default function InsideAChipPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Inside a Chip</h1>
      <ChipExplorerLoader guideOnStart />
    </div>
  );
}
