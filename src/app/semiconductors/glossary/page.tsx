import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { GlossarySearch, type GlossaryItem } from "@/components/learn/platform/GlossarySearch";
import { GLOSSARY, citation, getGlossaryEntry, getReference, resolveLesson } from "@/lib/learn/curriculum";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Semiconductor Glossary – Key Terms Explained",
  description: "Searchable glossary of semiconductor terms, each with a simple and a technical explanation, related concepts, lessons and sources.",
  path: "/semiconductors/glossary",
});

export default function GlossaryPage() {
  const items: GlossaryItem[] = GLOSSARY.map((g) => ({
    id: g.id,
    term: g.term,
    definition: g.definition,
    beginner: g.beginner,
    technical: g.technical,
    related: g.related.map((r) => ({ id: r, term: getGlossaryEntry(r)?.term ?? r })),
    lessons: g.lessons.map(resolveLesson).filter((l): l is NonNullable<typeof l> => !!l).map((l) => ({ title: l.title, href: l.href })),
    references: g.references.map(getReference).filter((r): r is NonNullable<typeof r> => !!r).map(citation),
  }));
  return (
    <Container size="prose" className="space-y-6 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Semiconductors", href: "/semiconductors/learn" }, { label: "Glossary" }]} />
        <h1 className="text-3xl font-bold tracking-tight">Semiconductor glossary</h1>
        <p className="text-muted-foreground">
          Each term has a one-line definition, a simple explanation and a technical one, with links to lessons and related terms.
        </p>
      </div>
      <GlossarySearch items={items} />
    </Container>
  );
}
