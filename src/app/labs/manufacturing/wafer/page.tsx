import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { WaferExplorerLoader } from "@/app/lab/manufacturing/Loaders";

export const metadata: Metadata = pageMeta({
  title: "Wafer explorer",
  description: "A 150, 200 or 300 mm silicon wafer in 3D: dies, surface, edge, notch and cross-section, with actual dimensions and the drawn scale shown side by side.",
  path: "/labs/manufacturing/wafer/",
});

/** Phase 5 route. The same lab stays at /lab/manufacturing/wafer/ for old links. */
export default function WaferPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Wafer explorer</h1>
      <WaferExplorerLoader />
    </div>
  );
}
