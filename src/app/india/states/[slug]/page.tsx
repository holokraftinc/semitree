import { RetiredSection, retiredMetadata } from "@/components/layout/RetiredSection";
import { INDIA_STATES } from "@/lib/india/ecosystem";

// Removed 2026-12-08 with the Explore India section. One static page per old
// state URL still exists so old links forward to the homepage.
export function generateStaticParams() {
  return INDIA_STATES.map((s) => ({ slug: s.slug }));
}

export const metadata = retiredMetadata;

export default function Page() {
  return <RetiredSection />;
}
