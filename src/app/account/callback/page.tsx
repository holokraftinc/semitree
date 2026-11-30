import type { Metadata } from "next";
import { CallbackPage } from "@/components/auth/pages/AuthPages";

export const metadata: Metadata = { title: "Signing in" };

export default function Page() {
  return <CallbackPage />;
}
