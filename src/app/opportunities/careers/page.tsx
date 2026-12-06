import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { JsonLd } from "@/components/seo/JsonLd";
import { CAREER_ROLES } from "@/lib/careers/roles";
import { CATEGORIES, categoryHref, resolveLesson } from "@/lib/learn/curriculum";
import { getBuildProject, projectHref } from "@/lib/projects/build-projects";
import { SEGMENTS } from "@/lib/india/explorer";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta, jsonLdGraph, breadcrumbLd } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Careers and skills in semiconductors",
  description:
    "What RTL design, verification, physical design, DFT, process, equipment, packaging, test and supply chain jobs in the semiconductor industry involve, the skills they use, and the Semitree learning paths and labs that prepare you for them.",
  path: "/opportunities/careers",
});

/** Careers and skills (Phase 1): connects learning topics with industry roles. */
export default function CareersPage() {
  return (
    <Container className="space-y-10 py-10">
      <JsonLd
        data={jsonLdGraph([
          breadcrumbLd([
            { name: "Home", path: "/" },
            { name: "Opportunities", path: "/opportunities" },
            { name: "Careers and skills", path: "/opportunities/careers" },
          ]),
        ])}
      />
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Opportunities", href: "/opportunities" }, { label: "Careers and skills" }]} />
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Careers and skills</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          The semiconductor industry needs people at every step, from designing a chip to making, packaging and testing it. Here is what some common
          roles involve, and where to start learning for each one on Semitree.
        </p>
        <p className="max-w-2xl text-sm text-muted-foreground">
          These are general role descriptions, not job listings. Semitree shows no vacancies and no salaries. For openings, check the official careers pages of the companies in the{" "}
          <Link href="/industry/companies" className="font-medium text-brand hover:underline">
            company directory
          </Link>{" "}
          and the{" "}
          <Link href="/india#projects-h" className="font-medium text-brand hover:underline">
            projects being built in India
          </Link>
          .
        </p>
      </div>

      <ul className="grid gap-5 md:grid-cols-2">
        {CAREER_ROLES.map((r) => (
          <li key={r.id} id={r.id} className="scroll-mt-24">
            <Card className="flex h-full flex-col p-6">
              <Link href={`/supply-chain/${r.stage}`} className="self-start">
                <Badge variant="neutral">{r.stageLabel}</Badge>
              </Link>
              <h2 className="mt-2 text-lg font-semibold tracking-tight">{r.title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{r.summary}</p>
              <dl className="mt-4 flex-1 space-y-3 text-sm">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">What they do</dt>
                  <dd className="mt-1">
                    <ul className="list-disc space-y-0.5 pl-5">
                      {r.does.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Skills</dt>
                  <dd className="mt-1 flex flex-wrap gap-1.5">
                    {r.skills.map((s) => (
                      <Badge key={s} variant="brand">
                        {s}
                      </Badge>
                    ))}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Typical starting background</dt>
                  <dd className="mt-1">{r.background}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Learning path</dt>
                  <dd className="mt-1">
                    <ol data-testid="role-learning" className="list-decimal space-y-0.5 pl-5">
                      {r.learning.map((ref) => {
                        const l = resolveLesson(ref);
                        return l ? (
                          <li key={ref}>
                            <Link href={l.href} className="font-medium text-brand hover:underline">
                              {l.title}
                            </Link>
                          </li>
                        ) : null;
                      })}
                    </ol>
                    <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {r.paths.map((id) => (
                        <Link key={id} href={categoryHref(id)} className="font-medium text-brand hover:underline">
                          {CATEGORIES.find((c) => c.id === id)?.title ?? id} →
                        </Link>
                      ))}
                    </p>
                  </dd>
                </div>
                {LAB_ENABLED && (
                  <div>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">3D labs</dt>
                    <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {r.labs.map((l) => (
                        <Link key={l.href} href={l.href} className="font-medium text-brand hover:underline">
                          {l.label} →
                        </Link>
                      ))}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recommended projects</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {r.projects.map((id) => (
                      <Link key={id} href={projectHref(id)} className="font-medium text-brand hover:underline">
                        {getBuildProject(id)?.title ?? id} →
                      </Link>
                    ))}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Related industry segments</dt>
                  <dd className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    <Link href={`/supply-chain/${r.stage}`} className="font-medium text-brand hover:underline">
                      {r.stageLabel} stage →
                    </Link>
                    {r.segments.map((id) => (
                      <Link key={id} href={`/industry/map/india/?segment=${id}#explorer`} className="font-medium text-brand hover:underline">
                        {SEGMENTS.find((x) => x.id === id)?.plural ?? id} in India →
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
