import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { WaferExplorerLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "Wafer explorer",
  description: "A 150, 200 or 300 mm silicon wafer in 3D, with dies, edge, notch, thickness and surface layers.",
  robots: { index: false, follow: false },
  // The lab's home is now /labs/manufacturing/wafer/; this route stays so old links keep working.
  alternates: { canonical: "/labs/manufacturing/wafer/" },
};

/** Phase 4 manufacturing lab. Hidden unless the lab switch is on. */
export default function WaferExplorerPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Wafer explorer</h1>
      <WaferExplorerLoader />
    </div>
  );
}
