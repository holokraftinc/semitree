import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Card } from "@/components/ui/Card";
import { LEARNING_PATHS, lessonsOfPath } from "@/lib/knowledge/semi-lessons";
import { pageMeta } from "@/lib/seo";
import { LAB_ENABLED } from "@/lib/features";
import { CATEGORIES, categoryCounts, categoryHref, GLOSSARY, QUIZZES } from "@/lib/learn/curriculum";

export const metadata: Metadata = pageMeta({
  title: "Semiconductor Learning Paths – Learn Chips from Zero",
  description:
    "Semiconductor learning in eleven categories, from fundamentals and materials to manufacturing, chip design, packaging and AI chips, with lessons that open interactive 3D labs.",
  path: "/semiconductors/learn",
});

export default function SemiconductorLearnPage() {
  return (
    <Container className="space-y-10 py-10">
      <div className="space-y-3">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Learn", href: "/learn" },
            { label: "Semiconductors" },
          ]}
        />
        <h1 className="text-3xl font-bold tracking-tight">Learn semiconductors</h1>
        <p className="max-w-2xl text-muted-foreground">
          Eleven categories, each with learning paths, modules, lessons, lab activities and a quiz. Lessons explain each idea at beginner, intermediate and
          advanced level and open the matching 3D lab at the right model, part or process step.
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <Link href="/semiconductors/glossary/" className="font-medium text-brand hover:underline">
            Glossary · {GLOSSARY.length} terms →
          </Link>
          <Link href="/quizzes/" className="font-medium text-brand hover:underline">
            Quizzes · {QUIZZES.length} →
          </Link>
          {LAB_ENABLED && (
            <Link href="/labs/" className="font-medium text-brand hover:underline">
              3D lab →
            </Link>
          )}
        </p>
      </div>

      <section aria-labelledby="categories-h" className="space-y-4">
        <h2 id="categories-h" className="text-xl font-semibold tracking-tight">
          Categories
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="categories">
          {CATEGORIES.map((c) => {
            const n = categoryCounts(c);
            return (
              <li key={c.id}>
                <Link href={categoryHref(c.id)} className="group block h-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Card className="h-full p-5 transition-colors group-hover:border-brand/50">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/10 font-mono font-semibold text-brand">{c.letter}</span>
                      <span className="font-semibold text-foreground group-hover:text-brand">{c.title}</span>
                    </div>
                    <p className="mt-2 text-sm text-muted-foreground">{c.summary}</p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {n.modules} modules · {n.lessons} lessons · {n.activities + n.quizzes} activities and quizzes
                    </p>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Flagship connected journey */}
      <Link
        href="/semiconductors/learn/journey"
        className="group block rounded-2xl border border-brand/30 bg-brand/5 p-6 transition-colors hover:border-brand/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">Start here — the manufacturing journey</p>
        <p className="mt-2 text-lg font-semibold text-foreground group-hover:text-brand">
          How does a silicon wafer become a working packaged chip?
        </p>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          One connected journey through photolithography, etching &amp; deposition, doping, and chip packaging —
          from design all the way to a finished system.
        </p>
        <p className="mt-3 text-sm font-medium text-brand">Explore the journey →</p>
      </Link>

      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">Core lesson paths</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">The original step-by-step paths. Their lessons also appear in the categories above.</p>
      </div>
      <ol className="space-y-6">
        {LEARNING_PATHS.map((path, i) => {
          const lessons = lessonsOfPath(path.id);
          return (
            <li key={path.id}>
              <Card className="p-6">
                <div className="flex flex-col gap-6 sm:flex-row">
                  <div className="sm:w-56 sm:shrink-0">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand/10 font-mono text-base font-semibold text-brand">
                        {i + 1}
                      </span>
                      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        {lessons.length} lessons
                      </span>
                    </div>
                    <h2 className="mt-3 text-lg font-semibold tracking-tight">{path.title}</h2>
                    <p className="mt-1 text-sm text-muted-foreground">{path.summary}</p>
                    {lessons[0] && (
                      <Link
                        href={`/semiconductors/learn/${lessons[0].slug}`}
                        className="mt-3 inline-block rounded-sm text-sm font-medium text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        Start path →
                      </Link>
                    )}
                  </div>

                  <ol className="flex-1 space-y-1 border-t border-border pt-4 sm:border-l sm:border-t-0 sm:pl-6 sm:pt-0">
                    {lessons.map((l, i) => (
                      <li key={l.slug}>
                        <Link
                          href={`/semiconductors/learn/${l.slug}`}
                          className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground transition-colors hover:bg-muted/60 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span className="font-mono text-xs text-muted-foreground">
                            {i + 1}.
                          </span>
                          {l.title}
                        </Link>
                      </li>
                    ))}
                  </ol>
                </div>
              </Card>
            </li>
          );
        })}
      </ol>
    </Container>
  );
}
