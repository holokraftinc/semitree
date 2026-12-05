import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { CrossSectionLabLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "Wafer cross-section",
  description: "The example manufacturing flow in cross-section, with materials you can switch on and off.",
  robots: { index: false, follow: false },
  // The lab's home is now /labs/manufacturing/cross-section/; this route stays so old links keep working.
  alternates: { canonical: "/labs/manufacturing/cross-section/" },
};

/** Phase 4 manufacturing lab. Hidden unless the lab switch is on. */
export default function CrossSectionLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Wafer cross-section</h1>
      <CrossSectionLabLoader />
    </div>
  );
}
