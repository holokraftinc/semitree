import { RetiredSection, retiredMetadata } from "@/components/layout/RetiredSection";
import { COMPANIES } from "@/lib/industry/companies";

// Removed 2026-12-08 with the Industry section. One static page per old
// company URL still exists so old links forward to the homepage.
export function generateStaticParams() {
  return COMPANIES.map((c) => ({ slug: c.slug }));
}

export const metadata = retiredMetadata;

export default function Page() {
  return <RetiredSection />;
}
