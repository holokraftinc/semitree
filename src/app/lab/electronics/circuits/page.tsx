import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { CircuitBuilderLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "Circuit builder",
  description: "Build and test digital logic circuits from switches, gates and lamps.",
  robots: { index: false, follow: false },
  // The lab's home is now /labs/circuit-builder/; this route stays so old links keep working.
  alternates: { canonical: "/labs/circuit-builder/" },
};

/** Phase 3 electronics lab. Hidden unless the lab switch is on. */
export default function CircuitsLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Circuit builder</h1>
      <CircuitBuilderLoader />
    </div>
  );
}
