import type { Metadata } from "next";
import { InvitationPage } from "@/components/college/InvitationPage";

export const metadata: Metadata = { title: "College invitation" };

export default function Page() {
  return <InvitationPage />;
}
