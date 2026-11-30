import type { Metadata } from "next";
import { SignUpPage } from "@/components/auth/pages/AuthPages";

export const metadata: Metadata = { title: "Create an account" };

export default function Page() {
  return <SignUpPage />;
}
