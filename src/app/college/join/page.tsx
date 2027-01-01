import type { Metadata } from "next";
import { JoinPage } from "@/components/college/courses/JoinPage";

export const metadata: Metadata = { title: "Join a course" };

export default function Page() {
  return <JoinPage />;
}
