import type { Metadata } from "next";
import { OnboardingPage } from "@/components/auth/pages/OnboardingPage";

export const metadata: Metadata = { title: "Set up your profile" };

export default function Page() {
  return <OnboardingPage />;
}
