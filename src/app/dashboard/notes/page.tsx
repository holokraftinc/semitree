import type { Metadata } from "next";
import { NotesPage } from "@/components/auth/pages/NotesPage";
import { lessonIndex } from "@/lib/auth/lessonIndex";

export const metadata: Metadata = { title: "My notes" };

export default function Page() {
  return <NotesPage lessons={lessonIndex()} />;
}
