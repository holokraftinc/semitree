import { notFound } from "next/navigation";
import { MovedPage, movedMetadata } from "@/components/layout/MovedPage";
import { FAB_LESSON_FORWARDS, fabLessonForward } from "@/lib/removed/labs-and-projects";

// The manufacturing lab's lessons were removed on 2026-12-15 with the 3D Labs section
// (docs/LABS_AND_PROJECTS_REMOVAL.md). Each old lesson URL forwards to the step of the
// manufacturing explorer that covers the same process. Their module-end quizzes are still
// at /quizzes/fab-<lesson>/.
export const dynamicParams = false;

export function generateStaticParams() {
  return Object.keys(FAB_LESSON_FORWARDS).map((lesson) => ({ lesson }));
}

export async function generateMetadata({ params }: { params: Promise<{ lesson: string }> }) {
  const { lesson } = await params;
  const to = fabLessonForward(lesson);
  return to ? movedMetadata(to, "Semiconductor manufacturing") : {};
}

export default async function Page({ params }: { params: Promise<{ lesson: string }> }) {
  const { lesson } = await params;
  const to = fabLessonForward(lesson);
  if (!to) notFound();
  return <MovedPage to={to} message="This manufacturing lesson is now part of the manufacturing explorer." />;
}
