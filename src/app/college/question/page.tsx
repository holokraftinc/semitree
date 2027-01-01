import type { Metadata } from "next";
import { QuestionPage } from "@/components/college/quizzes/QuestionPage";

export const metadata: Metadata = { title: "Question" };

export default function Page() {
  return <QuestionPage />;
}
