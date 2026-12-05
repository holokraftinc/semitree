import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";
import { FAB_MODULES, fabModule } from "@/lib/labs/fabModules";
import { FabLessonLoader } from "@/app/lab/manufacturing/Loaders";

export const dynamicParams = false;
export function generateStaticParams() {
  return FAB_MODULES.map((m) => ({ lesson: m.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ lesson: string }> }): Promise<Metadata> {
  const m = fabModule((await params).lesson);
  if (!m) return {};
  return pageMeta({ title: `${m.title}: 3D manufacturing lesson`, description: m.purpose, path: `/labs/manufacturing/${m.id}/` });
}

/** One of the fourteen manufacturing lessons (Phase 5 brief). */
export default async function FabLessonPage({ params }: { params: Promise<{ lesson: string }> }) {
  if (!LAB_ENABLED) notFound();
  const m = fabModule((await params).lesson);
  if (!m) notFound();
  return (
    <div className="bg-background">
      <h1 className="sr-only">{m.title}</h1>
      <FabLessonLoader moduleId={m.id} />
    </div>
  );
}
