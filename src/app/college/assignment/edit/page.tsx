import type { Metadata } from "next";
import { AssignmentFormPage } from "@/components/college/assignments/AssignmentFormPage";

export const metadata: Metadata = { title: "Write an assignment" };

export default function Page() {
  return <AssignmentFormPage />;
}
