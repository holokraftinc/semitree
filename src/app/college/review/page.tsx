import type { Metadata } from "next";
import { ReviewPage } from "@/components/college/ReviewPage";

export const metadata: Metadata = { title: "College registrations" };

export default function Page() {
  return <ReviewPage />;
}
