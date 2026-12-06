import type { Metadata } from "next";
import { BookmarksPage } from "@/components/auth/pages/BookmarksPage";
import { workspaceData } from "@/lib/auth/lessonIndex";

export const metadata: Metadata = { title: "Bookmarks" };

export default function Page() {
  return <BookmarksPage data={workspaceData()} />;
}
