import type { Metadata } from "next";
import { QuizzesPage } from "@/components/auth/pages/QuizzesPage";
import { workspaceData } from "@/lib/auth/lessonIndex";

export const metadata: Metadata = { title: "My quizzes" };

export default function Page() {
  return <QuizzesPage data={workspaceData()} />;
}
