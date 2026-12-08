import type { Metadata } from "next";
import { ClientRedirect } from "@/components/layout/ClientRedirect";

/**
 * Explore India and Industry were removed from the website on 2026-12-08 (see
 * RETIRED_PREFIXES in lib/features). Their old URLs still exist as static
 * pages so bookmarks and search results never hit a blank screen: each one
 * sends the visitor to the homepage, with a visible link as the no-JS fallback,
 * and is marked noindex so search engines drop it.
 */
export const retiredMetadata: Metadata = {
  title: "Page removed",
  description: "This section is no longer part of Semitree.",
  robots: { index: false, follow: true },
  alternates: { canonical: "/" },
};

export function RetiredSection() {
  return (
    <ClientRedirect
      to="/"
      message="This section is no longer part of Semitree. Taking you to the homepage."
    />
  );
}
