import type { Metadata } from "next";
import { CoursesPage } from "@/components/college/courses/CoursesPage";

export const metadata: Metadata = { title: "My courses" };

export default function Page() {
  return <CoursesPage />;
}
