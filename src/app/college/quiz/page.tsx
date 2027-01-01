import type { Metadata } from "next";
import { QuizPage } from "@/components/college/quizzes/QuizPage";

export const metadata: Metadata = { title: "Quiz" };

export default function Page() {
  return <QuizPage />;
}
