import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { CrossSectionLabLoader } from "@/app/lab/manufacturing/Loaders";

export const metadata: Metadata = pageMeta({
  title: "Wafer cross-section",
  description: "Scrub through the example flow in cross-section and switch each material layer on and off.",
  path: "/labs/manufacturing/cross-section/",
});

/** Phase 5 route. The same lab stays at /lab/manufacturing/cross-section/ for old links. */
export default function CrossSectionPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Wafer cross-section</h1>
      <CrossSectionLabLoader />
    </div>
  );
}
