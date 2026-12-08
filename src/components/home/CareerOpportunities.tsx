import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { CAREER_ROLES } from "@/lib/careers/roles";
import { CATEGORIES, categoryHref } from "@/lib/learn/curriculum";
import { HomeSection } from "./HomeSection";

const FEATURED_ROLES = ["design-engineer", "process-engineer", "packaging-engineer", "test-engineer"];

/** Careers: connects learning paths to real roles and skills. */
export function CareerOpportunities() {
  const roles = FEATURED_ROLES.map((id) => CAREER_ROLES.find((r) => r.id === id)!).filter(Boolean);
  return (
    <HomeSection
      id="careers-h"
      eyebrow="Career and industry opportunities"
      title="Where this learning can take you"
      lead="Chips need designers, process engineers, packaging and test specialists. Here is what some of the jobs involve, and which Semitree paths prepare you for them."
      action={{ label: "All roles and skills", href: "/opportunities/careers" }}
    >
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {roles.map((r) => (
          <li key={r.id}>
            <Card className="flex h-full flex-col p-5">
              <Badge variant="neutral" className="self-start">
                {r.stageLabel}
              </Badge>
              <h3 className="mt-2 text-base font-semibold tracking-tight">{r.title}</h3>
              <p className="mt-1 flex-1 text-sm text-muted-foreground">{r.summary}</p>
              <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Learn</p>
              <ul className="mt-1 space-y-1">
                {r.paths.map((id) => (
                  <li key={id}>
                    <Link href={categoryHref(id)} className="text-sm font-medium text-brand hover:underline">
                      {CATEGORIES.find((c) => c.id === id)?.title ?? id}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </li>
        ))}
      </ul>
      <p className="mt-6 text-sm text-muted-foreground">
        Looking for something to build instead?{" "}
        <Link href="/opportunities" className="font-medium text-brand hover:underline">
          See problems worth solving and supplier gaps
        </Link>
        .
      </p>
    </HomeSection>
  );
}
