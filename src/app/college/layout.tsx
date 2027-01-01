import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ACADEMIC_ENABLED } from "@/lib/features";
import { NOINDEX, TITLE_TEMPLATE } from "@/lib/seo";

export const metadata: Metadata = {
  title: { default: "My colleges", template: TITLE_TEMPLATE },
  robots: NOINDEX,
};

/**
 * The academic platform's pages (docs/COLLEGE_ONBOARDING.md). 404, and left out of the build, until
 * NEXT_PUBLIC_ACADEMIC_ENABLED=true. The .chip-lab class gives them the same text contrast as Chip Lab.
 */
export default function CollegeLayout({ children }: { children: React.ReactNode }) {
  if (!ACADEMIC_ENABLED) notFound();
  return <div className="chip-lab contents">{children}</div>;
}
