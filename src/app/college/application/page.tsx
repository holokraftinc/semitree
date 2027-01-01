import type { Metadata } from "next";
import { ApplicationPage } from "@/components/college/ApplicationPage";

export const metadata: Metadata = { title: "College registration" };

export default function Page() {
  return <ApplicationPage />;
}
