import type { Metadata } from "next";
import { ManagePage } from "@/components/college/ManagePage";

export const metadata: Metadata = { title: "College administration" };

export default function Page() {
  return <ManagePage />;
}
