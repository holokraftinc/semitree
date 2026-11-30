import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ACCOUNTS_ENABLED } from "@/lib/features";

export const metadata: Metadata = {
  title: { default: "Your account", template: "%s · Semitree" },
  robots: { index: false, follow: false },
};

/** Account pages. With accounts switched off they are 404, like any page that doesn't exist. */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  if (!ACCOUNTS_ENABLED) notFound();
  return <>{children}</>;
}
