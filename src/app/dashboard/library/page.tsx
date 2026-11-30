import type { Metadata } from "next";
import { LibraryPage } from "@/components/auth/pages/LibraryPage";

export const metadata: Metadata = { title: "My chip library" };

export default function Page() {
  return <LibraryPage />;
}
