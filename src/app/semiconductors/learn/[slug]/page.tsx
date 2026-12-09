import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { SemiLessonView } from "@/components/semiconductors/SemiLessonView";
import { TrackView } from "@/components/analytics/TrackView";
import { JsonLd } from "@/components/seo/JsonLd";
import { SEMI_LESSONS, getSemiLesson } from "@/lib/knowledge/semi-lessons";
import { STRUCTURED_LESSONS, getCategory, getStructuredLesson } from "@/lib/learn/curriculum";
import { IndustryConnection } from "@/components/learn/IndustryConnection";
import { StructuredLessonView } from "@/components/learn/platform/StructuredLessonView";
import { pageMeta, jsonLdGraph, learningResourceLd } from "@/lib/seo";

export const dynamicParams = false;

/** Readable names of the semi-lesson learning paths (SemiLesson.pathId), for disambiguating titles. */
const PATH_NAMES: Record<string, string> = { fundamentals: "Semiconductor Fundamentals", manufacturing: "Chip Manufacturing" };

export function generateStaticParams() {
  // Existing lessons plus the learning-platform lessons in src/content/learn/lessons.
  return [...SEMI_LESSONS, ...STRUCTURED_LESSONS].map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const lesson = getSemiLesson(slug) ?? getStructuredLesson(slug);
  if (!lesson) return { title: "Lesson not found" };
  // Two lessons can share a title (e.g. "Doping" in Fundamentals and in Manufacturing):
  // name the learning path then, so every page title stays unique.
  const sameTitle = [...SEMI_LESSONS, ...STRUCTURED_LESSONS].filter((l) => l.title === lesson.title);
  const pathName = "pathId" in lesson ? PATH_NAMES[lesson.pathId] ?? lesson.pathId : undefined;
  const title = sameTitle.length > 1 && pathName ? `${lesson.title} in ${pathName}` : lesson.title;
  return pageMeta({
    title: `${title} – Semiconductor Lesson`,
    description: lesson.summary,
    path: `/semiconductors/learn/${slug}`,
  });
}

export default async function SemiLessonPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const structured = getStructuredLesson(slug);
  if (structured) {
    const path = `/semiconductors/learn/${slug}`;
    const category = getCategory(structured.category);
    return (
      <Container className="py-10">
        <TrackView event="lesson_opened" payload={{ lesson: `learn:${slug}` }} />
        <JsonLd
          data={jsonLdGraph([
            learningResourceLd({ name: structured.title, description: structured.summary, path, teaches: category ? [category.title] : undefined }),
          ])}
        />
        <StructuredLessonView lesson={structured} />
        <IndustryConnection lessonRef={`learn:${slug}`} />
      </Container>
    );
  }
  const lesson = getSemiLesson(slug);
  if (!lesson) notFound();

  const path = `/semiconductors/learn/${slug}`;
  return (
    <Container className="py-10">
      <TrackView event="lesson_opened" payload={{ lesson: `semi:${slug}` }} />
      <JsonLd
        data={jsonLdGraph([
          learningResourceLd({
            name: lesson.title,
            description: lesson.summary,
            path,
          }),
        ])}
      />
      <SemiLessonView lesson={lesson} />
      <IndustryConnection lessonRef={`semi:${slug}`} />
    </Container>
  );
}
