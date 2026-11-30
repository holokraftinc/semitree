import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ACCOUNTS_ENABLED } from "@/lib/features";

export const metadata: Metadata = {
  title: { default: "My dashboard", template: "%s · Semitree" },
  robots: { index: false, follow: false },
};

/** The personal library and notes. Like the account pages, they are 404 when accounts are off. */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  if (!ACCOUNTS_ENABLED) notFound();
  return <>{children}</>;
}
