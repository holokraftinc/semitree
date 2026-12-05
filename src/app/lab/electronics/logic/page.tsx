import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { LogicGateLabLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "Logic gate lab",
  description: "Logic gates, truth tables and their CMOS transistor implementations.",
  robots: { index: false, follow: false },
  // The lab's home is now /labs/logic-gates/; this route stays so old links keep working.
  alternates: { canonical: "/labs/logic-gates/" },
};

/** Phase 3 electronics lab. Hidden unless the lab switch is on. */
export default function LogicLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Logic gate lab</h1>
      <LogicGateLabLoader />
    </div>
  );
}
