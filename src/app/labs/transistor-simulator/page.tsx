import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { SwitchingSimulatorLoader } from "@/app/lab/electronics/Loaders";

export const metadata: Metadata = pageMeta({
  title: "Transistor simulator",
  description: "Set gate, drain and source voltages and watch an educational transistor model switch on and off, with the channel, electric field, carrier movement and an I–V graph.",
  path: "/labs/transistor-simulator/",
});

/** Phase 4 brief route. The same lab stays at /lab/electronics/switching/ for old links. */
export default function TransistorSimulatorPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Transistor simulator</h1>
      <SwitchingSimulatorLoader />
    </div>
  );
}
