import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { SwitchingSimulatorLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "Transistor switching simulator",
  description: "Set gate, drain and source voltages and watch an educational transistor model switch.",
  robots: { index: false, follow: false },
};

/** Phase 3 electronics lab. Hidden unless the lab switch is on. */
export default function SwitchingLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Transistor switching simulator</h1>
      <SwitchingSimulatorLoader />
    </div>
  );
}
