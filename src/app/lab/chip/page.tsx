import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { ChipExplorerLoader } from "./ChipExplorerLoader";

export const metadata: Metadata = {
  title: "Chip depth explorer",
  description: "Explore a processor from the package down to a single transistor channel in 3D.",
  robots: { index: false, follow: false },
};

/** Phase 2: interactive 3D chip depth explorer. Hidden unless the lab switch is on. */
export default function ChipExplorerPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Chip depth explorer</h1>
      <ChipExplorerLoader />
    </div>
  );
}
