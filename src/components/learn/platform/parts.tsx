import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { LABS, labHref } from "@/lib/learn/labLaunch";
import { LAB_ENABLED } from "@/lib/features";
import { citation, getReference, glossaryHref } from "@/lib/learn/curriculum";
import { LESSON_TYPES, type Activity, type GlossaryEntry, type LessonType } from "@/lib/learn/types";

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

/** A lab activity: what to do, and a link that opens the lab at the right model, part or step. */
export function ActivityCard({ activity, lesson }: { activity: Activity; lesson?: { slug: string; title: string } }) {
  const lab = LABS[activity.lab.lab];
  const href = labHref(activity.lab, lesson ? { from: lesson.slug, title: lesson.title, task: activity.task } : { task: activity.task });
  return (
    <div className="rounded-xl border border-brand/30 bg-brand/5 p-5" data-testid={`activity-${activity.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="brand" className="text-[11px]">
          {LESSON_TYPES[activity.kind]}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {lab.title} · {lab.kind === "3d" ? "3D" : "2D"}
        </span>
      </div>
      <p className="mt-2 text-base font-semibold text-foreground">{activity.title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{activity.summary}</p>
      <p className="mt-2 text-sm text-foreground">
        <span className="font-semibold">Try this: </span>
        {activity.task}
      </p>
      {activity.steps && activity.steps.length > 0 && (
        <ol className="ml-5 mt-2 list-decimal space-y-1 text-sm text-foreground">
          {activity.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      )}
      {LAB_ENABLED ? (
        <Link
          href={href}
          className="mt-3 inline-flex items-center gap-1 rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="open-lab"
        >
          Open the {lab.title} →
        </Link>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">The interactive lab is not available yet.</p>
      )}
    </div>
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
