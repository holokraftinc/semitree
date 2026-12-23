import type { Metadata } from "next";
import { ChipLabHomePage } from "@/components/chip-lab/ChipLabPages";
import { pageMeta } from "@/lib/seo";

const TITLE = "Semitree Chip Lab | Semiconductor RTL Design and Simulation";
const meta = pageMeta({
  title: TITLE,
  description: "Explore Semitree Chip Lab, a browser-based workspace for semiconductor RTL design, Verilog development, compilation and simulation.",
  path: "/chip-lab",
});

/**
 * The one Chip Lab page for search engines: its HTML is the public introduction. The layout keeps every other Chip Lab
 * page (designs, projects, shared links, sign-in, licences) out of search results.
 */
export const metadata: Metadata = {
  ...meta,
  // The title already starts with the name, so without the "| Semitree" ending.
  title: { absolute: TITLE },
  openGraph: { ...meta.openGraph, title: TITLE },
  twitter: { ...meta.twitter, title: TITLE },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 } },
};

export default function Page() {
  return <ChipLabHomePage />;
}
