import type { Metadata } from "next";
import { LibraryPage } from "@/components/auth/pages/LibraryPage";

export const metadata: Metadata = { title: "My 3D explorations" };

/** The saved 3D explorations (the same page as /dashboard/library/, which keeps working). */
export default function Page() {
  return <LibraryPage />;
}
