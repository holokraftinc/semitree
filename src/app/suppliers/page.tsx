import { RetiredSection, retiredMetadata } from "@/components/layout/RetiredSection";

// Removed 2026-12-08 with the Explore India and Industry sections: the old URL
// forwards to the homepage (see components/layout/RetiredSection).
export const metadata = retiredMetadata;

export default function Page() {
  return <RetiredSection />;
}
