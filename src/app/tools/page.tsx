import { MovedPage, movedMetadata } from "@/components/layout/MovedPage";

// The Microfluidics calculators that lived here were removed on 2026-12-13
// (docs/MICROFLUIDICS_REMOVAL.md). /tools was the site's "Tools" hub, so it
// forwards to the semiconductor tools hub; the old /tools/<calculator> URLs
// return 404.
export const metadata = movedMetadata("/semiconductors/tools/", "Tools");

export default function Page() {
  return <MovedPage to="/semiconductors/tools/" message="Semitree's tools are now on the calculators and tools page." />;
}
