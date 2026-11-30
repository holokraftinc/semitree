import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";

export const metadata: Metadata = {
  title: "Lab",
  robots: { index: false, follow: false },
};

/** Lab hub. Hidden unless NEXT_PUBLIC_LAB_ENABLED=true at build time. */
export default function LabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <p className="text-xs font-semibold uppercase tracking-wider text-teal-600">Preview</p>
      <h1 className="mt-1 text-3xl font-semibold">Semitree 3D lab</h1>
      <p className="mt-3 text-slate-600">
        The lab is in development. Start with the chip depth explorer, or open the engine sandbox the explorers
        are built on.
      </p>
      <ul className="mt-6 space-y-3">
        <li>
          <Link href="/lab/chip/" className="font-medium text-teal-700 underline underline-offset-4">
            Chip depth explorer
          </Link>
          <span className="text-slate-600"> — travel from a processor package down to a single transistor channel in six levels, with a guided tour.</span>
        </li>
        <li>
          <Link href="/lab/electronics/" className="font-medium text-teal-700 underline underline-offset-4">
            Electronics lab
          </Link>
          <span className="text-slate-600"> — transistor explorer, switching simulator, logic gates, circuit builder and a CPU architecture explorer.</span>
        </li>
        <li>
          <Link href="/lab/manufacturing/" className="font-medium text-teal-700 underline underline-offset-4">
            Manufacturing lab
          </Link>
          <span className="text-slate-600"> — a 3D wafer explorer, a ten-stage process explorer from crystal growth to wafer test, and a cross-section view.</span>
        </li>
        <li>
          <Link href="/lab/engine/" className="font-medium text-teal-700 underline underline-offset-4">
            3D engine sandbox
          </Link>
          <span className="text-slate-600"> — load a model, rotate, zoom, select parts, explode, X-ray, cutaway and export the exploration state.</span>
        </li>
      </ul>
    </div>
  );
}
