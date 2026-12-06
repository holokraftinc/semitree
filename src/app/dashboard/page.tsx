import type { Metadata } from "next";
import { DashboardPage } from "@/components/auth/pages/DashboardPage";
import { workspaceData } from "@/lib/auth/lessonIndex";

export const metadata: Metadata = { title: "My dashboard" };

export default function Page() {
  return <DashboardPage data={workspaceData()} />;
}
