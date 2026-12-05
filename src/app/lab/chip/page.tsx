import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { ChipExplorerLoader } from "./ChipExplorerLoader";

export const metadata: Metadata = {
  title: "Inside a Chip",
  description: "Explore a processor from the package down to a single transistor channel in 3D.",
  robots: { index: false, follow: false },
  // The lab's home is now /labs/inside-a-chip/; this route stays so old links, saves and shares keep working.
  alternates: { canonical: "/labs/inside-a-chip/" },
};

/** Original route of the chip explorer (alias of /labs/inside-a-chip/). Hidden unless the lab switch is on. */
export default function ChipExplorerPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Inside a Chip</h1>
      <ChipExplorerLoader />
    </div>
  );
}
