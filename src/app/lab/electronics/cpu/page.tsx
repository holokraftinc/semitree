import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { CpuExplorerLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "CPU architecture explorer",
  description: "A four-core processor in 3D with a step-by-step instruction cycle.",
  robots: { index: false, follow: false },
  // The lab's home is now /labs/cpu/; this route stays so old links keep working.
  alternates: { canonical: "/labs/cpu/" },
};

/** Phase 3 electronics lab. Hidden unless the lab switch is on. */
export default function CpuLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">CPU architecture explorer</h1>
      <CpuExplorerLoader />
    </div>
  );
}
