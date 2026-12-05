import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { ProcessExplorerLoader } from "@/app/lab/manufacturing/Loaders";

export const metadata: Metadata = pageMeta({
  title: "Wafer fabrication journey",
  description: "All forty steps of one example flow in 3D, from sand to a tested wafer, with before and after views, animations and explanations.",
  path: "/labs/manufacturing/process/",
});

/** Phase 5 route. The same lab stays at /lab/manufacturing/process/ for old links. */
export default function ProcessPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Wafer fabrication journey</h1>
      <ProcessExplorerLoader />
    </div>
  );
}
