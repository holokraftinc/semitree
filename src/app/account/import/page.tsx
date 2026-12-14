import type { Metadata } from "next";
import { ImportWorkPage } from "@/components/auth/pages/ImportWorkPage";

export const metadata: Metadata = { title: "Import work from this browser" };

export default function Page() {
  return <ImportWorkPage />;
}
