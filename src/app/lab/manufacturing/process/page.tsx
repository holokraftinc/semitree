import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { ProcessExplorerLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "Manufacturing process explorer",
  description: "Ten stages of wafer manufacturing in 3D, from crystal growth to wafer test.",
  robots: { index: false, follow: false },
  // The lab's home is now /labs/manufacturing/process/; this route stays so old links keep working.
  alternates: { canonical: "/labs/manufacturing/process/" },
};

/** Phase 4 manufacturing lab. Hidden unless the lab switch is on. */
export default function ProcessExplorerPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Manufacturing process explorer</h1>
      <ProcessExplorerLoader />
    </div>
  );
}
