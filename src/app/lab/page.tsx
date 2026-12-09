import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { itemListLd, jsonLdGraph, pageMeta } from "@/lib/seo";
import { JsonLd } from "@/components/seo/JsonLd";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Section } from "@/components/ui/Section";
import { LabCardGrid } from "@/components/lab/LabCardGrid";
import { FEATURED_LABS, MORE_LABS } from "@/components/lab/catalog";

export const metadata: Metadata = pageMeta({
  title: "Interactive 3D Semiconductor Labs – Explore Inside a Chip",
  description:
    "Interactive semiconductor labs: look inside a chip, compare transistors, follow a wafer through the fab, build logic gates and open a chip package in 3D.",
  path: "/lab/",
});

/** 3D Labs hub. Hidden unless NEXT_PUBLIC_LAB_ENABLED=true at build time. */
export default function LabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <Container className="space-y-12 py-10">
      <JsonLd data={jsonLdGraph([itemListLd("Semitree 3D labs", [...FEATURED_LABS, ...MORE_LABS].map((l) => ({ name: l.title, path: l.href })))])} />
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "3D Labs" }]} />
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">3D Labs</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">See how chips work, in 3D</h1>
        <p className="max-w-2xl text-muted-foreground">
          Rotate, take apart and experiment with the parts of a chip. Every lab is a teaching model: simplified on purpose, and each one tells you what
          it leaves out.
        </p>
      </div>
      <Section title="Start here" description="Five labs that take you from a whole chip down to a single transistor and back out to the package." headingId="featured-labs">
        <LabCardGrid labs={FEATURED_LABS} />
      </Section>
      <Section title="More labs" description="Simulators and close-up views that go deeper." headingId="more-labs">
        <LabCardGrid labs={MORE_LABS} />
      </Section>
      <p className="text-sm text-muted-foreground">
        Building your own view or testing a model? The{" "}
        <Link href="/lab/engine/" className="font-medium text-brand hover:underline">
          3D engine sandbox
        </Link>{" "}
        has every control in one place.
      </p>
    </Container>
  );
}
