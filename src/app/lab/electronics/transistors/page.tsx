import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { TransistorExplorerLoader } from "../Loaders";

export const metadata: Metadata = {
  title: "Transistor explorer",
  description: "Planar, FinFET, gate-all-around nanowire and nanosheet transistors in 3D.",
  robots: { index: false, follow: false },
  // The lab's home is now /labs/transistor/; this route stays so old links keep working.
  alternates: { canonical: "/labs/transistor/" },
};

/** Phase 3 electronics lab. Hidden unless the lab switch is on. */
export default function TransistorsLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Transistor explorer</h1>
      <TransistorExplorerLoader />
    </div>
  );
}
