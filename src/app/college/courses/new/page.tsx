import type { Metadata } from "next";
import { NewCoursePage } from "@/components/college/courses/NewCoursePage";

export const metadata: Metadata = { title: "Add a course" };

export default function Page() {
  return <NewCoursePage />;
}
