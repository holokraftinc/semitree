import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { LEVEL_META, PROJECT_LEVELS, projectsAt } from "@/lib/projects/build-projects";
import { HomeSection } from "./HomeSection";

/** Hands-on projects, by level. Each links to its steps on /projects. */
export function HandsOnProjects() {
  return (
    <HomeSection
      id="projects-h"
      eyebrow="Hands-on projects"
      title="Learn by building"
      lead="Guided projects you do in the labs: switch a transistor, wire an adder, take a package apart, make a transistor step by step."
      action={{ label: "All projects", href: "/projects" }}
    >
      <div className="grid gap-4 lg:grid-cols-3">
        {PROJECT_LEVELS.map((level) => (
          <Card key={level} className="flex flex-col p-5">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">{LEVEL_META[level].label}</p>
            <p className="mt-1 text-sm text-muted-foreground">{LEVEL_META[level].blurb}</p>
            <ul className="mt-4 flex-1 divide-y divide-border">
              {projectsAt(level).map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/projects#${p.id}`}
                    className="group flex items-baseline justify-between gap-3 py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="text-sm font-medium group-hover:text-brand">{p.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{p.minutes} min</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </HomeSection>
  );
}
