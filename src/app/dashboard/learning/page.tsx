import type { Metadata } from "next";
import { LearningPage } from "@/components/auth/pages/LearningPage";
import { workspaceData } from "@/lib/auth/lessonIndex";

export const metadata: Metadata = { title: "My learning" };

export default function Page() {
  return <LearningPage data={workspaceData()} />;
}
