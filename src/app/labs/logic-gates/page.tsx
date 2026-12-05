import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { LogicGateLabLoader } from "@/app/lab/electronics/Loaders";

export const metadata: Metadata = pageMeta({
  title: "Logic gate lab",
  description: "AND, OR, NOT, NAND, NOR, XOR and XNOR: flip inputs and see truth tables, Boolean expressions, circuit symbols and the CMOS transistors inside each gate.",
  path: "/labs/logic-gates/",
});

/** Phase 4 brief route. The same lab stays at /lab/electronics/logic/ for old links. */
export default function LogicGatesPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">Logic gate lab</h1>
      <LogicGateLabLoader />
    </div>
  );
}
