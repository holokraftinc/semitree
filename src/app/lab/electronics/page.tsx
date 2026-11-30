import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { ELECTRONICS_LABS } from "@/components/lab/electronics/labs";

export const metadata: Metadata = {
  title: "Electronics lab",
  description: "Interactive transistor, logic and processor labs.",
  robots: { index: false, follow: false },
};

/** Hub for the Phase 3 electronics labs. Hidden unless the lab switch is on. */
export default function ElectronicsLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <p className="text-xs font-semibold uppercase tracking-wider text-teal-600">Preview</p>
      <h1 className="mt-1 text-3xl font-semibold">Semiconductor electronics lab</h1>
      <p className="mt-3 text-slate-600">
        Five connected labs, from a single transistor to a whole processor. Every model here is educational: simplified on purpose, and each lab says
        what it leaves out.
      </p>
      <ol className="mt-8 space-y-4">
        {ELECTRONICS_LABS.map((l) => (
          <li key={l.id} className="rounded-lg border border-slate-200 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Lab {l.n}</p>
            <Link href={l.href} className="text-lg font-semibold text-teal-700 underline underline-offset-4">
              {l.title}
            </Link>
            <p className="mt-1 text-slate-600">{l.summary}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
