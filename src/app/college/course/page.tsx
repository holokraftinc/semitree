import type { Metadata } from "next";
import { CoursePage } from "@/components/college/courses/CoursePage";

export const metadata: Metadata = { title: "Course" };

export default function Page() {
  return <CoursePage />;
}
