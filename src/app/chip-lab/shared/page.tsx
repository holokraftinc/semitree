import type { Metadata } from "next";
import { ChipLabSharedPage } from "@/components/chip-lab/ChipLabPages";
import { NOINDEX } from "@/lib/seo";

// Unlisted: never indexed, never in the sitemap, and the browser sends no Referer from this page. The token is in
// the URL fragment (#t=…), which browsers don't send to any server.
export const metadata: Metadata = { title: "Shared design", robots: NOINDEX, referrer: "no-referrer" };

export default function Page() {
  return <ChipLabSharedPage />;
}
