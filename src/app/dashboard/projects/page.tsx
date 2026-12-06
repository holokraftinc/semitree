import type { Metadata } from "next";
import { ProjectsPage } from "@/components/auth/pages/ProjectsPage";
import { workspaceData } from "@/lib/auth/lessonIndex";

export const metadata: Metadata = { title: "My projects" };

export default function Page() {
  return <ProjectsPage data={workspaceData()} />;
}
