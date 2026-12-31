import type { Metadata } from "next";
import { MyCollegesPage } from "@/components/college/MyCollegesPage";

export const metadata: Metadata = { title: "My colleges" };

export default function Page() {
  return <MyCollegesPage />;
}
