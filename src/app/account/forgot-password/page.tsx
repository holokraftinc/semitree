import type { Metadata } from "next";
import { ForgotPasswordPage } from "@/components/auth/pages/AuthPages";

export const metadata: Metadata = { title: "Reset your password" };

export default function Page() {
  return <ForgotPasswordPage />;
}
