import type { Metadata } from "next";
import { QuizFormPage } from "@/components/college/quizzes/QuizFormPage";

export const metadata: Metadata = { title: "Write a quiz" };

export default function Page() {
  return <QuizFormPage />;
}
