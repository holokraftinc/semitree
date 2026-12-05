import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { PROJECTS, PROJECT_STATUS_META, headlineStat } from "@/lib/projects/projects";
import { BUILD_PROJECTS, LEVEL_META, PROJECT_LEVELS, projectsAt, stepHref } from "@/lib/projects/build-projects";
import { resolveLesson, getCategory, categoryHref } from "@/lib/learn/curriculum";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { LAB_ENABLED } from "@/lib/features";
import { JsonLd } from "@/components/seo/JsonLd";
import { pageMeta, jsonLdGraph, breadcrumbLd } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Projects",
  description:
    "Hands-on semiconductor projects for beginners to advanced learners, done in Semitree's 3D labs and simulators, plus Semitree's own research projects: the India semiconductor map, company and supplier databases and more.",
  path: "/projects",
});

function formatDate(iso: string): string {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", {
    year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
  });
}

export default function ProjectsPage() {
  return (
    <Container className="space-y-10 py-10">
      <JsonLd data={jsonLdGraph([breadcrumbLd([{ name: "Home", path: "/" }, { name: "Projects", path: "/projects" }])])} />
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Projects" }]} />
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Projects</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          Learn by building. Each project is a short set of steps you do in
          Semitree&rsquo;s labs and tools, from switching your first transistor
          to building an adder and making a transistor in a virtual fab.
        </p>
        <nav aria-label="Project levels" className="flex flex-wrap gap-2 pt-1">
          {PROJECT_LEVELS.map((l) => (
            <a key={l} href={`#${l}`} className="rounded-full border border-border px-3 py-1 text-sm font-medium text-muted-foreground hover:border-brand/50 hover:text-brand">
              {LEVEL_META[l].label} · {projectsAt(l).length}
            </a>
          ))}
          <a href="#research-h" className="rounded-full border border-border px-3 py-1 text-sm font-medium text-muted-foreground hover:border-brand/50 hover:text-brand">
            Semitree research
          </a>
        </nav>
      </div>

      <section aria-labelledby="build-h" className="space-y-10">
        <h2 id="build-h" className="sr-only">
          Hands-on projects
        </h2>
        {PROJECT_LEVELS.map((level) => (
          <div key={level} id={level} className="scroll-mt-24 space-y-4">
            <div>
              <h3 className="text-2xl font-semibold tracking-tight">{LEVEL_META[level].label}</h3>
              <p className="text-sm text-muted-foreground">{LEVEL_META[level].blurb}</p>
            </div>
            <ul className="grid gap-4 lg:grid-cols-2">
              {projectsAt(level).map((p) => {
                const cat = getCategory(p.category);
                return (
                  <li key={p.id} id={p.id} className="scroll-mt-24">
                    <Card className="flex h-full flex-col p-6">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="brand">{LEVEL_META[p.level].label}</Badge>
                        <Badge variant="neutral">About {p.minutes} min</Badge>
                        {cat && (
                          <Link href={categoryHref(cat.id)} className="text-xs font-medium text-muted-foreground hover:text-brand">
                            {cat.title}
                          </Link>
                        )}
                      </div>
                      <h4 className="mt-3 text-lg font-semibold tracking-tight">{p.title}</h4>
                      <p className="mt-1 text-sm text-muted-foreground">{p.summary}</p>
                      <ol className="mt-4 flex-1 space-y-2">
                        {p.steps.map((step, i) => {
                          const href = step.lab && !LAB_ENABLED ? undefined : stepHref(step);
                          return (
                            <li key={i} className="flex gap-3 text-sm">
                              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-muted text-[11px] font-semibold text-muted-foreground">{i + 1}</span>
                              <span>
                                {step.text}
                                {href && (
                                  <>
                                    {" "}
                                    <Link href={href} className="whitespace-nowrap font-medium text-brand hover:underline">
                                      {step.linkLabel ?? "Open the lab"} →
                                    </Link>
                                  </>
                                )}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
                      <div className="mt-5 border-t border-border pt-4">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">You&rsquo;ll practise</p>
                        <p className="mt-1 text-sm">{p.skills.join(" · ")}</p>
                        {p.lessons.length > 0 && (
                          <p className="mt-3 text-sm text-muted-foreground">
                            Read first:{" "}
                            {p.lessons.map((ref, i) => {
                              const l = resolveLesson(ref);
                              return l ? (
                                <span key={ref}>
                                  {i > 0 && ", "}
                                  <Link href={l.href} className="font-medium text-brand hover:underline">
                                    {l.title}
                                  </Link>
                                </span>
                              ) : null;
                            })}
                          </p>
                        )}
                      </div>
                    </Card>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <p className="text-sm text-muted-foreground">
          {BUILD_PROJECTS.length} projects so far. Saving your progress on projects is coming; lessons and quizzes already save when you sign in.
        </p>
      </section>

      <section aria-labelledby="research-h" className="space-y-5 border-t border-border pt-10">
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Semitree research</p>
          <h2 id="research-h" className="scroll-mt-24 text-2xl font-semibold tracking-tight">
            What Semitree is researching and mapping
          </h2>
          <p className="max-w-2xl text-muted-foreground">
            Each research project is a living asset with its own coverage, findings and open questions, and live statistics drawn straight from the data.
          </p>
        </div>

      <ul className="grid gap-5 sm:grid-cols-2">
        {PROJECTS.map((p) => {
          const meta = PROJECT_STATUS_META[p.status];
          const stat = headlineStat(p);
          return (
            <li key={p.slug}>
              <Link
                href={`/projects/${p.slug}`}
                className="group flex h-full flex-col rounded-2xl border border-border bg-card p-6 shadow-card transition-colors hover:border-brand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${meta.className}`}>
                    {meta.label}
                  </span>
                  <span className="text-xs text-muted-foreground">Updated {formatDate(p.lastUpdated)}</span>
                </div>
                <h3 className="mt-3 text-lg font-semibold tracking-tight group-hover:text-brand">{p.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{p.tagline}</p>
                {stat && (
                  <div className="mt-4 flex items-baseline gap-2">
                    <span className="text-2xl font-bold tracking-tight">{stat.value}</span>
                    <span className="text-xs text-muted-foreground">{stat.label}</span>
                  </div>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
      </section>

      <p className="text-sm text-muted-foreground">
        These research projects feed the{" "}
        <Link href="/india" className="font-medium text-brand hover:underline">India ecosystem</Link>,{" "}
        <Link href="/supply-chain" className="font-medium text-brand hover:underline">supply chain</Link>, and{" "}
        <Link href="/opportunities" className="font-medium text-brand hover:underline">opportunities</Link>. Spot a gap?{" "}
        <Link href="/submit" className="font-medium text-brand hover:underline">Tell us →</Link>
      </p>
    </Container>
  );
}
