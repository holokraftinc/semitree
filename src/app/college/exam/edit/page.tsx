import type { Metadata } from "next";
import { ExamFormPage } from "@/components/college/exams/ExamFormPage";

export const metadata: Metadata = { title: "Write an examination" };

export default function Page() {
  return <ExamFormPage />;
}
