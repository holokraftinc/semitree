import type { Metadata } from "next";
import { SettingsPage } from "@/components/auth/pages/SettingsPage";

export const metadata: Metadata = { title: "Account settings" };

export default function Page() {
  return <SettingsPage />;
}
