import { MovedPage, movedMetadata } from "@/components/layout/MovedPage";

// The Microfluidics unit converter was removed on 2026-12-13
// (docs/MICROFLUIDICS_REMOVAL.md). The general unit converter replaces it.
export const metadata = movedMetadata("/semiconductors/tools/unit-converter/", "Unit converter");

export default function Page() {
  return <MovedPage to="/semiconductors/tools/unit-converter/" message="The unit converter has moved." />;
}
