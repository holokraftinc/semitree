import type { Metadata } from "next";
import { AssignmentPage } from "@/components/college/assignments/AssignmentPage";

export const metadata: Metadata = { title: "Assignment" };

export default function Page() {
  return <AssignmentPage />;
}
