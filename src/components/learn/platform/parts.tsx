import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { citation, getReference, glossaryHref } from "@/lib/learn/curriculum";
import { LESSON_TYPES, type GlossaryEntry, type LessonType } from "@/lib/learn/types";

/** Badges for the kinds of material a lesson contains. */
export function TypeBadges({ types }: { types: LessonType[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {types.map((t) => (
        <Badge key={t} variant={t === "3d-model" || t === "guided" || t === "simulation" || t === "animation" ? "brand" : t === "quiz" || t === "check" ? "info" : "neutral"} className="text-[11px]">
          {LESSON_TYPES[t]}
        </Badge>
      ))}
    </span>
  );
}

/** Numbered list of sources. Only published, checkable sources are listed. */
export function ReferenceList({ ids }: { ids: string[] }) {
  const refs = ids.map(getReference).filter((r): r is NonNullable<typeof r> => !!r);
  if (!refs.length) return null;
  return (
    <ol className="ml-5 list-decimal space-y-1.5 text-sm text-muted-foreground">
      {refs.map((r) => (
        <li key={r.id}>
          {r.url ? (
            <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
              {citation(r)} ↗
            </a>
          ) : (
            citation(r)
          )}
        </li>
      ))}
    </ol>
  );
}

/** Glossary terms as chips linking to their entries. */
export function TermChips({ terms }: { terms: GlossaryEntry[] }) {
  if (!terms.length) return null;
  return (
    <ul className="flex flex-wrap gap-2">
      {terms.map((g) => (
        <li key={g.id}>
          <Link href={glossaryHref(g.id)} title={g.definition} className="inline-block rounded-full border border-border px-3 py-1 text-sm text-brand hover:bg-brand/10">
            {g.term}
          </Link>
        </li>
      ))}
    </ul>
  );
}
