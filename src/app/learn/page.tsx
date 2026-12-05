import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Card } from "@/components/ui/Card";
import { pageMeta } from "@/lib/seo";
import { CATEGORIES, GLOSSARY, QUIZZES, categoryCounts, categoryHref, resolveLesson } from "@/lib/learn/curriculum";
import { LEVELS } from "@/lib/learn/types";
import { LAB_ENABLED } from "@/lib/features";

export const metadata: Metadata = pageMeta({
  title: "Learn semiconductors & technology",
  description:
    "Learn across Semitree's knowledge domains — semiconductors (fundamentals, chip design, manufacturing, packaging, materials, equipment and the industry) and the specialized microfluidics domain.",
  path: "/learn",
});

const DOMAINS = [
  {
    href: "/semiconductors/learn",
    label: "Semiconductors",
    description:
      "Learn semiconductor fundamentals, chip design, manufacturing, wafer fabrication, lithography, materials, equipment, packaging, and the industry ecosystem.",
    primary: true,
  },
  {
    href: "/learn/microfluidics",
    label: "Microfluidics",
    description:
      "Learn microfluidics fundamentals, lab-on-chip systems, devices, manufacturing, and applications.",
    primary: false,
  },
];

const ALL_PATHS = CATEGORIES.flatMap((c) => c.paths.map((p) => ({ ...p, category: c })));
const FEATURED = ALL_PATHS.filter((p) => p.featured && p.category.id !== "india");
const lessonCount = (p: (typeof ALL_PATHS)[number]) => p.modules.reduce((n, m) => n + m.items.filter((i) => i.type === "lesson").length, 0);

export default function LearnPage() {
  return (
    <Container className="space-y-10 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Learn" }]} />
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Learn</h1>
        <p className="max-w-2xl text-muted-foreground">
          Build your understanding of the technologies shaping the future. Choose
          a domain to start.
        </p>
      </div>

      <section aria-labelledby="paths-h" className="space-y-4" data-testid="learn-hub">
        <div className="space-y-1">
          <h2 id="paths-h" className="text-2xl font-semibold tracking-tight">
            Semiconductor learning paths
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Follow a structured path one step at a time. Each lesson explains the idea at beginner, intermediate and advanced level, and opens the matching 3D lab
            {LAB_ENABLED ? "" : " (labs are switched off on this build)"}.
          </p>
          <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm">
            <Link href="/semiconductors/glossary/" className="font-medium text-brand hover:underline">
              Glossary · {GLOSSARY.length} terms →
            </Link>
            <Link href="/semiconductors/learn/quiz/" className="font-medium text-brand hover:underline">
              Quizzes · {QUIZZES.length} →
            </Link>
            <Link href="/labs/" className="font-medium text-brand hover:underline">
              3D laboratories →
            </Link>
          </p>
        </div>

        <ul className="grid gap-4 lg:grid-cols-3" data-testid="featured-paths">
          {FEATURED.map((p) => (
            <li key={p.id}>
              <Card className="flex h-full flex-col p-5" data-testid={`path-${p.id}`}>
                <span className="inline-flex w-fit rounded-full bg-brand/10 px-2 py-0.5 text-xs font-medium capitalize text-brand">{p.level}</span>
                <h3 className="mt-2 font-semibold leading-snug">{p.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{p.summary}</p>
                <ol className="mt-3 flex-1 space-y-1 text-sm">
                  {p.modules.map((m) => {
                    const first = m.items.find((i) => i.type === "lesson");
                    const l = first && first.type === "lesson" ? resolveLesson(first.ref) : undefined;
                    return (
                      <li key={m.id}>
                        {l ? (
                          <Link href={l.href} className="text-foreground hover:text-brand hover:underline">
                            {m.title}
                          </Link>
                        ) : (
                          m.title
                        )}
                      </li>
                    );
                  })}
                </ol>
                <Link href={categoryHref(p.category.id) + "#path-" + p.id} className="mt-4 text-sm font-medium text-brand hover:underline">
                  Open the path →
                </Link>
              </Card>
            </li>
          ))}
        </ul>

        <div className="space-y-3" data-testid="paths-by-level">
          {LEVELS.map((lv) => (
            <div key={lv.id}>
              <h3 className="text-sm font-semibold">
                {lv.label} paths <span className="font-normal text-muted-foreground">· {lv.about}</span>
              </h3>
              <ul className="mt-1 flex flex-wrap gap-2">
                {ALL_PATHS.filter((p) => p.level === lv.id).map((p) => (
                  <li key={p.id}>
                    <Link href={categoryHref(p.category.id) + "#path-" + p.id} className="inline-block rounded-full border border-border px-3 py-1 text-sm hover:border-brand/50 hover:text-brand">
                      {p.title} <span className="text-xs text-muted-foreground">({lessonCount(p)} lessons)</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="cats-h" className="space-y-4">
        <h2 id="cats-h" className="text-2xl font-semibold tracking-tight">
          Categories
        </h2>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="learn-categories">
          {CATEGORIES.map((c) => {
            const n = categoryCounts(c);
            return (
              <li key={c.id}>
                <Link href={categoryHref(c.id)} className="group block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Card className="h-full p-5 transition-colors group-hover:border-brand/50">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/10 font-mono font-semibold text-brand">{c.letter}</span>
                      <span className="font-semibold group-hover:text-brand">{c.title}</span>
                    </div>
                    <p className="mt-2 text-sm text-muted-foreground">{c.summary}</p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {n.modules} modules · {n.lessons} lessons · {n.activities} lab activities
                    </p>
                  </Card>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <h2 className="text-2xl font-semibold tracking-tight">Other knowledge domains</h2>
      <div className="grid gap-5 lg:grid-cols-2">
        {DOMAINS.map((d) => (
          <Link
            key={d.href}
            href={d.href}
            className="group rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Card
              className={
                "flex h-full flex-col p-6 transition-colors group-hover:border-brand/50 " +
                (d.primary ? "border-brand/40 bg-brand/5 sm:p-8" : "")
              }
            >
              {d.primary && (
                <span className="mb-2 inline-flex w-fit items-center rounded-full bg-brand/10 px-2 py-0.5 text-xs font-medium text-brand">
                  Primary domain
                </span>
              )}
              <h2
                className={
                  "font-bold tracking-tight group-hover:text-brand " +
                  (d.primary ? "text-2xl" : "text-xl")
                }
              >
                {d.label}
              </h2>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground">
                {d.description}
              </p>
              <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand">
                Start learning
                <span aria-hidden="true">→</span>
              </span>
            </Card>
          </Link>
        ))}
      </div>
    </Container>
  );
}
