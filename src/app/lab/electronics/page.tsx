import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { LabCardGrid } from "@/components/lab/LabCardGrid";
import { ELECTRONICS_LABS } from "@/components/lab/electronics/labs";

export const metadata: Metadata = pageMeta({
  title: "Electronics Labs – Transistors, Logic Gates and a CPU",
  description: "Interactive electronics labs: switch a transistor, wire logic gates, build circuits and step a simple processor through its instructions.",
  path: "/lab/electronics/",
});

/** Lab group hub, in the site's card style. Hidden unless the lab switch is on. */
export default function Page() {
  if (!LAB_ENABLED) notFound();
  return (
    <Container className="space-y-8 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "3D Labs", href: "/lab/" }, { label: "Electronics lab" }]} />
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Electronics lab</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">From one transistor to a whole processor</h1>
        <p className="max-w-2xl text-muted-foreground">
          Five connected labs, from a single transistor to a whole processor. Every model here is educational: simplified on purpose, and each lab says what it leaves out.
        </p>
      </div>
      <LabCardGrid
        labs={ELECTRONICS_LABS.map((l) => ({ id: l.id, title: l.title, href: l.href, blurb: l.summary, tags: [], kind: (["logic", "circuits", "cross-section"].includes(l.id) ? "2D" : "3D") as "2D" | "3D" }))}
        eyebrow={(l, i) => `Lab ${i + 1} · ${l.kind}`}
      />
    </Container>
  );
}
