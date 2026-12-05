import { LAB_ENABLED } from "@/lib/features";
import { LabCardGrid } from "@/components/lab/LabCardGrid";
import { FEATURED_LABS } from "@/components/lab/catalog";
import { HomeSection } from "./HomeSection";

/** Interactive 3D labs on the homepage. Hidden when the lab switch is off. */
export function FeaturedLabs() {
  if (!LAB_ENABLED) return null;
  return (
    <HomeSection
      id="labs-h"
      eyebrow="Interactive 3D labs"
      title="See inside a chip, then take it apart"
      lead="Rotate, zoom and cut open real chip structures in your browser. Every lab is a teaching model and says what it simplifies."
      action={{ label: "All 3D labs", href: "/lab" }}
      tinted
    >
      <LabCardGrid labs={FEATURED_LABS} />
    </HomeSection>
  );
}
