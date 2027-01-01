import type { Metadata } from "next";
import { PerformancePage } from "@/components/college/grades/PerformancePage";

export const metadata: Metadata = { title: "My marks" };

export default function Page() {
  return <PerformancePage />;
}
