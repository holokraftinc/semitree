import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Badge } from "@/components/ui/Badge";
import { ProjectWorkspace } from "@/components/projects/ProjectWorkspace";
import { BUILD_PROJECTS, LEVEL_META, getBuildProject, projectHref } from "@/lib/projects/build-projects";
import { categoryHref, getCategory } from "@/lib/learn/curriculum";
import { pageMeta } from "@/lib/seo";

export const dynamicParams = false;

export function generateStaticParams() {
  return BUILD_PROJECTS.map((p) => ({ id: p.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const p = getBuildProject(id);
  if (!p) return { title: "Project not found" };
  return pageMeta({ title: `${p.title} · Project`, description: p.summary, path: projectHref(p.id).replace(/\/$/, "") });
}

export default async function BuildProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = getBuildProject(id);
  if (!project) notFound();
  const category = getCategory(project.category);
  return (
    <Container className="space-y-6 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Projects", href: "/projects" }, { label: project.title }]} />
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="brand">{LEVEL_META[project.level].label}</Badge>
          <Badge variant="neutral">About {project.minutes} min</Badge>
          {category && (
            <Link href={categoryHref(category.id)} className="text-xs font-medium text-muted-foreground hover:text-brand">
              {category.title}
            </Link>
          )}
        </div>
        <h1 className="text-3xl font-bold tracking-tight">{project.title}</h1>
        <p className="max-w-2xl text-lg text-muted-foreground">{project.summary}</p>
      </div>
      <ProjectWorkspace project={project} />
    </Container>
  );
}
