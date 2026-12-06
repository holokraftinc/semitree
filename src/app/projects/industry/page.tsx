import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { JsonLd } from "@/components/seo/JsonLd";
import { INDUSTRY_PROBLEMS } from "@/lib/projects/industry-problems";
import { getBuildProject, projectHref } from "@/lib/projects/build-projects";
import { resolveLesson } from "@/lib/learn/curriculum";
import { CAREER_ROLES } from "@/lib/careers/roles";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta, jsonLdGraph, breadcrumbLd } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Projects linked to real industry problems",
  description:
    "Educational projects that practise the ideas behind real semiconductor industry problems: material identification, supplier discovery, equipment maintenance, packaging and wafer defect classification.",
  path: "/projects/industry",
});

const label = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

export default function IndustryProjectsPage() {
  return (
    <Container className="space-y-8 py-10">
      <JsonLd
        data={jsonLdGraph([
          breadcrumbLd([
            { name: "Home", path: "/" },
            { name: "Projects", path: "/projects" },
            { name: "Industry problems", path: "/projects/industry" },
          ]),
        ])}
      />
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Projects", href: "/projects" }, { label: "Industry problems" }]} />
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Projects linked to industry problems</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          Real semiconductor companies solve problems like these every day. Each one below is paired with a Semitree project, lab and lessons that teach the idea
          behind it.
        </p>
        <p className="max-w-2xl text-sm text-muted-foreground" data-testid="industry-disclaimer">
          These are educational versions. They are not company tools, data or tasks, and they do not use any company&rsquo;s private information.
        </p>
      </div>

      <ul className="space-y-5" data-testid="industry-problems">
        {INDUSTRY_PROBLEMS.map((p) => (
          <li key={p.id} id={p.id} className="scroll-mt-24" data-testid="industry-problem">
            <Card className="space-y-4 p-6">
              <div>
                <Badge variant="neutral">Educational concept</Badge>
                <h2 className="mt-2 text-xl font-semibold tracking-tight">{p.title}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  <strong className="text-foreground">The industry problem:</strong> {p.problem}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  <strong className="text-foreground">What you practise:</strong> {p.concept}
                </p>
              </div>
              <dl className="grid gap-4 text-sm md:grid-cols-2">
                <div>
                  <dt className={label}>Projects</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {p.projects.map((id) => (
                      <Link key={id} href={projectHref(id)} className="font-medium text-brand hover:underline">
                        {getBuildProject(id)?.title} →
                      </Link>
                    ))}
                  </dd>
                </div>
                <div>
                  <dt className={label}>Labs and tools</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {p.labs
                      .filter((l) => LAB_ENABLED || l.href.startsWith("/semiconductors/"))
                      .map((l) => (
                        <Link key={l.href} href={l.href} className="font-medium text-brand hover:underline">
                          {l.label} →
                        </Link>
                      ))}
                  </dd>
                </div>
                <div>
                  <dt className={label}>Lessons</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {p.lessons.map((r) => {
                      const l = resolveLesson(r);
                      return l ? (
                        <Link key={r} href={l.href} className="font-medium text-brand hover:underline">
                          {l.title} →
                        </Link>
                      ) : null;
                    })}
                  </dd>
                </div>
                <div>
                  <dt className={label}>In the industry</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {p.industry.map((l) => (
                      <Link key={l.href} href={l.href} className="font-medium text-brand hover:underline">
                        {l.label} →
                      </Link>
                    ))}
                  </dd>
                </div>
                <div className="md:col-span-2">
                  <dt className={label}>Careers that work on it</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {p.roles.map((id) => (
                      <Link key={id} href={`/opportunities/careers#${id}`} className="font-medium text-brand hover:underline">
                        {CAREER_ROLES.find((r) => r.id === id)?.title} →
                      </Link>
                    ))}
                  </dd>
                </div>
              </dl>
            </Card>
          </li>
        ))}
      </ul>
    </Container>
  );
}
