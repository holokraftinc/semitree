import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { JsonLd } from "@/components/seo/JsonLd";
import { StudentOpportunities } from "@/components/opportunities/StudentOpportunities";
import { pageMeta, jsonLdGraph, breadcrumbLd } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Student opportunities in semiconductors",
  description:
    "Internships, workshops, hackathons, events, training and research programmes for students in India's semiconductor field. Verified items link to an official source; educational examples are clearly labelled.",
  path: "/opportunities/student",
});

export default function StudentOpportunitiesPage() {
  return (
    <Container className="space-y-8 py-10">
      <JsonLd
        data={jsonLdGraph([
          breadcrumbLd([
            { name: "Home", path: "/" },
            { name: "Opportunities", path: "/opportunities" },
            { name: "Student opportunities", path: "/opportunities/student" },
          ]),
        ])}
      />
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Opportunities", href: "/opportunities" }, { label: "Student opportunities" }]} />
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Student opportunities</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">
          Places for a student to learn, build and meet the industry. Every item marked <strong>Verified</strong> links to an official source and shows the date we
          checked it. An <strong>Educational example</strong> is not a listing: it only shows what to look for.
        </p>
        <p className="max-w-2xl text-sm text-muted-foreground">
          Deadlines are shown only where the official source states one. Always confirm on the official page before you apply. Looking for roles instead? See{" "}
          <Link href="/opportunities/careers" className="font-medium text-brand hover:underline">
            careers and skills
          </Link>
          .
        </p>
      </div>
      <StudentOpportunities />
    </Container>
  );
}
