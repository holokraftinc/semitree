import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CHIP_LAB_ENABLED } from "@/lib/features";
import { NOINDEX, TITLE_TEMPLATE } from "@/lib/seo";

// Private by default: only the introduction (page.tsx) asks to be indexed.
export const metadata: Metadata = {
  title: { default: "Chip Lab", template: TITLE_TEMPLATE },
  robots: NOINDEX,
};

/**
 * Chip Lab. Who may open which page: src/lib/chip-lab/routes.ts. The workspace pages need a signed-in account
 * (ChipLabAuthGuard); the introduction at /chip-lab/, sign-in, licences and shared-link pages are open.
 * With the Chip Lab switch off (or accounts off) the whole section is 404.
 */
export default function ChipLabLayout({ children }: { children: React.ReactNode }) {
  if (!CHIP_LAB_ENABLED) notFound();
  // .chip-lab (globals.css) darkens two colour tokens inside Chip Lab only, so small grey and amber text passes WCAG AA
  // contrast on tinted backgrounds. display: contents keeps the wrapper out of the layout.
  return <div className="chip-lab contents">{children}</div>;
}
