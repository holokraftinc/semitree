import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { LabCardGrid } from "@/components/lab/LabCardGrid";
import { MANUFACTURING_LABS } from "@/components/lab/manufacturing/labs";

export const metadata: Metadata = pageMeta({
  title: "Wafer manufacturing lab",
  description: "Interactive wafer, process and cross-section labs.",
  // The lab's home is now /labs/manufacturing/; this hub stays for old links.
  path: "/labs/manufacturing/",
});

/** Lab group hub, in the site's card style. Hidden unless the lab switch is on. */
export default function Page() {
  if (!LAB_ENABLED) notFound();
  return (
    <Container className="space-y-8 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "3D Labs", href: "/lab/" }, { label: "Wafer manufacturing lab" }]} />
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Wafer manufacturing lab</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">How a wafer becomes chips</h1>
        <p className="max-w-2xl text-muted-foreground">
          Follow one wafer from sand to a tested wafer map. The models are educational: dimensions that are drawn differently from real are labelled, and the process follows one simplified example flow, not the flow of any particular fab.
        </p>
      </div>
      <LabCardGrid
        labs={MANUFACTURING_LABS.map((l) => ({ id: l.id, title: l.title, href: l.href, blurb: l.summary, tags: [], kind: (["logic", "circuits", "cross-section"].includes(l.id) ? "2D" : "3D") as "2D" | "3D" }))}
        eyebrow={(l, i) => `Lab ${i + 1} · ${l.kind}`}
      />
    </Container>
  );
}
