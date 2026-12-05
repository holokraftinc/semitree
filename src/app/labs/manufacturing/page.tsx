import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { LabCardGrid } from "@/components/lab/LabCardGrid";
import { MANUFACTURING_LABS } from "@/components/lab/manufacturing/labs";
import { FAB_MODULES, fabModuleHref } from "@/lib/labs/fabModules";

export const metadata: Metadata = pageMeta({
  title: "Semiconductor manufacturing 3D lab",
  description: "Fourteen interactive 3D lessons from silicon purification to wafer testing, a photolithography lab, a wafer explorer and a layer-by-layer cross-section, each with a knowledge check.",
  path: "/labs/manufacturing/",
});

/** Phase 5 hub: the explorers and the fourteen lessons. */
export default function ManufacturingLabPage() {
  if (!LAB_ENABLED) notFound();
  return (
    <Container className="space-y-10 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "3D Labs", href: "/lab/" }, { label: "Manufacturing lab" }]} />
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Manufacturing lab</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">How a wafer becomes chips</h1>
        <p className="max-w-2xl text-muted-foreground">
          Fourteen short 3D lessons take one wafer from purified silicon to tested dies. Each has a 3D model, before and after views, an animation, explanations for beginners and engineers, materials, equipment and a knowledge check.
        </p>
        <p className="max-w-2xl rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm text-foreground/85" data-testid="flow-disclaimer">
          The lessons follow one simplified teaching sequence for a basic n-channel transistor. Real manufacturing flows have hundreds of steps and differ between technologies, products and fabs, so this is not a production recipe, and no proprietary process settings are shown.
        </p>
      </div>
      <section className="space-y-4" aria-labelledby="lessons">
        <h2 id="lessons" className="text-xl font-semibold tracking-tight">
          Fourteen lessons
        </h2>
        <LabCardGrid
          labs={FAB_MODULES.map((m) => ({ id: m.id, title: m.title, href: fabModuleHref(m.id), blurb: m.purpose, tags: [], kind: "3D" as const }))}
          eyebrow={(l, i) => `Lesson ${i + 1}${l.id === "photolithography" ? " · interactive lab" : ""}`}
        />
      </section>
      <section className="space-y-4" aria-labelledby="explorers">
        <h2 id="explorers" className="text-xl font-semibold tracking-tight">
          Explorers
        </h2>
        <LabCardGrid
          labs={MANUFACTURING_LABS.map((l) => ({ id: l.id, title: l.title, href: l.href, blurb: l.summary, tags: [], kind: (l.id === "cross-section" ? "2D" : "3D") as "2D" | "3D" }))}
          eyebrow={(l) => `${l.kind} explorer`}
        />
      </section>
    </Container>
  );
}
