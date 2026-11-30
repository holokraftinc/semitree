import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { PublicProfilePage } from "@/components/auth/pages/PublicProfilePage";

export const metadata: Metadata = { title: "Profile", robots: { index: false, follow: true } };

/** A learner's public profile, /profile/?u=<username>. Shows only what they chose to make public. */
export default function Page() {
  if (!ACCOUNTS_ENABLED) notFound();
  return <PublicProfilePage />;
}
