import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { NOINDEX, TITLE_TEMPLATE } from "@/lib/seo";

export const metadata: Metadata = {
  title: { default: "Your account", template: TITLE_TEMPLATE },
  robots: NOINDEX,
};

/** Account pages. With accounts switched off they are 404, like any page that doesn't exist. */
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  if (!ACCOUNTS_ENABLED) notFound();
  return <>{children}</>;
}
