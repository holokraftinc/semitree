import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { LogicGateLabLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "Logic gate builder",
  description: "Logic gates, truth tables and their CMOS transistor implementations.",
  robots: { index: false, follow: false },
};

/** Phase 3 electronics lab. Hidden unless the lab switch is on. */
export default function LogicLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Logic gate builder</h1>
      <LogicGateLabLoader />
    </div>
  );
}
