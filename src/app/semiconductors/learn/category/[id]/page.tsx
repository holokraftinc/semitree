import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { TypeBadges } from "@/components/learn/platform/parts";
import { CATEGORIES, categoryCounts, categoryHref, getCategory, getQuiz, quizHref, resolveLesson } from "@/lib/learn/curriculum";
import { LABS, labHref } from "@/lib/learn/labLaunch";
import { LESSON_TYPES } from "@/lib/learn/types";
import { courseLd, jsonLdGraph, pageMeta } from "@/lib/seo";
import { JsonLd } from "@/components/seo/JsonLd";
import { LAB_ENABLED } from "@/lib/features";

export const dynamicParams = false;

export function generateStaticParams() {
  return CATEGORIES.map((c) => ({ id: c.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const c = getCategory(id);
  if (!c) return { title: "Category not found" };
  return pageMeta({ title: `${c.title} – Learning Path`, description: c.summary, path: categoryHref(c.id) });
}

export default async function CategoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const c = getCategory(id);
  if (!c) notFound();
  const n = categoryCounts(c);
  const i = CATEGORIES.indexOf(c);
  const prev = CATEGORIES[i - 1];
  const next = CATEGORIES[i + 1];
  // The lessons listed on this page, in order (each only once).
  const lessons = [...new Map(
    c.paths.flatMap((p) => p.modules.flatMap((m) => m.items)).flatMap((it) => (it.type === "lesson" ? [resolveLesson(it.ref)] : [])).filter((l): l is NonNullable<typeof l> => !!l).map((l) => [l.href, { name: l.title, path: l.href }]),
  ).values()];
  return (
    <Container className="space-y-8 py-10" data-testid="category-page">
      <JsonLd data={jsonLdGraph([courseLd({ name: c.title, description: c.summary, path: categoryHref(c.id), lessons })])} />
      <div className="space-y-3">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Learn", href: "/learn" },
            { label: "Semiconductors", href: "/semiconductors/learn" },
            { label: c.title },
          ]}
        />
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">Category {c.letter}</p>
        <h1 className="text-3xl font-bold tracking-tight">{c.title}</h1>
        <p className="max-w-2xl text-muted-foreground">{c.summary}</p>
        <p className="text-sm text-muted-foreground">
          {c.paths.length} {c.paths.length === 1 ? "path" : "paths"} · {n.modules} modules · {n.lessons} lessons · {n.activities} lab activities · {n.quizzes} {n.quizzes === 1 ? "quiz" : "quizzes"}
        </p>
      </div>

      {c.paths.map((p, pi) => (
        <section key={p.id} id={`path-${p.id}`} aria-labelledby={`path-h-${p.id}`} className="scroll-mt-24 space-y-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Learning path {pi + 1} · <span className="capitalize text-brand">{p.level}</span>
              {p.featured ? ` · ${p.modules.length} steps` : ""}
            </p>
            <h2 id={`path-h-${p.id}`} className="text-xl font-semibold tracking-tight">
              {p.title}
            </h2>
            <p className="text-sm text-muted-foreground">{p.summary}</p>
          </div>
          <ol className="space-y-4">
            {p.modules.map((m, mi) => (
              <li key={m.id}>
                <Card className="p-5" data-testid={`module-${m.id}`}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Module {mi + 1}</p>
                  <h3 className="text-lg font-semibold">{m.title}</h3>
                  <p className="text-sm text-muted-foreground">{m.summary}</p>
                  <ol className="mt-3 divide-y divide-border border-t border-border">
                    {m.items.map((it, k) => {
                      if (it.type === "lesson") {
                        const l = resolveLesson(it.ref)!;
                        return (
                          <li key={k} className="py-3">
                            <Link href={l.href} className="group block" data-testid="module-lesson">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-foreground group-hover:text-brand">{l.title}</span>
                                <TypeBadges types={l.types} />
                              </span>
                              <span className="mt-0.5 block text-sm text-muted-foreground">{l.summary}</span>
                            </Link>
                          </li>
                        );
                      }
                      if (it.type === "quiz") {
                        const q = getQuiz(it.ref)!;
                        return (
                          <li key={k} className="py-3">
                            <Link href={quizHref(q.id)} className="group block">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="font-medium text-foreground group-hover:text-brand">{q.title}</span>
                                <Badge variant="info" className="text-[11px]">
                                  Quiz · {q.questions.length} questions
                                </Badge>
                              </span>
                              <span className="mt-0.5 block text-sm text-muted-foreground">{q.summary}</span>
                            </Link>
                          </li>
                        );
                      }
                      const a = it.activity;
                      // Lab activities are listed only when the lab is switched on (src/lib/features.ts).
                      if (!LAB_ENABLED) return null;
                      return (
                        <li key={k} className="py-3">
                          <Link href={labHref(a.lab, { task: a.task })} className="group block">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="font-medium text-foreground group-hover:text-brand">{a.title}</span>
                              <Badge variant="brand" className="text-[11px]">
                                {LESSON_TYPES[a.kind]}
                              </Badge>
                              <span className="text-xs text-muted-foreground">{LABS[a.lab.lab].title}</span>
                            </span>
                            <span className="mt-0.5 block text-sm text-muted-foreground">{a.summary}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ol>
                </Card>
              </li>
            ))}
          </ol>
        </section>
      ))}

      <nav className="flex flex-wrap justify-between gap-3 border-t border-border pt-6 text-sm" aria-label="Other categories">
        {prev ? (
          <Link href={categoryHref(prev.id)} className="text-brand hover:underline">
            ← {prev.letter} · {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link href={categoryHref(next.id)} className="text-brand hover:underline">
            {next.letter} · {next.title} →
          </Link>
        )}
      </nav>
    </Container>
  );
}
