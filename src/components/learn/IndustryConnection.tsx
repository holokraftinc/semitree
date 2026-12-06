import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { ENTRY_STATUS_LABEL } from "@/lib/india/explorer";
import { industryConnection } from "@/lib/india/learningLinks";

/** "In industry" panel on a lesson page: process stage, equipment, companies, Indian entries and career roles. */
export function IndustryConnection({ lessonRef }: { lessonRef: string }) {
  const c = industryConnection(lessonRef);
  if (!c) return null;
  return (
    <section aria-labelledby="industry-h" data-testid="industry-connection" className="mt-10 space-y-4">
      <div>
        <h2 id="industry-h" className="text-xl font-semibold tracking-tight">
          In industry: {c.topic}
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{c.note}</p>
      </div>
      <Card className="grid gap-5 p-5 text-sm md:grid-cols-2">
        {c.stages.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Where it sits in the supply chain</h3>
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
              {c.stages.map((s) => (
                <Link key={s.href} href={s.href} className="font-medium text-brand hover:underline">
                  {s.label} →
                </Link>
              ))}
            </p>
          </div>
        )}
        {c.equipment.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Equipment categories</h3>
            <p className="mt-1 flex flex-wrap gap-1.5" data-testid="industry-equipment">
              {c.equipment.map((e) => (
                <Badge key={e} variant="neutral">
                  {e}
                </Badge>
              ))}
            </p>
          </div>
        )}
        {c.companies.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Companies in this area (worldwide)</h3>
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1" data-testid="industry-companies">
              {c.companies.map((x) => (
                <Link key={x.href} href={x.href} className="font-medium text-brand hover:underline">
                  {x.label}
                </Link>
              ))}
            </p>
          </div>
        )}
        {c.roles.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Career roles</h3>
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1" data-testid="industry-roles">
              {c.roles.map((r) => (
                <Link key={r.id} href={`/opportunities/careers#${r.id}`} className="font-medium text-brand hover:underline">
                  {r.title} →
                </Link>
              ))}
            </p>
          </div>
        )}
        <div className="md:col-span-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">In India</h3>
          {c.indiaEmpty ? (
            <p className="mt-1 text-muted-foreground" data-testid="industry-india-empty">
              No verified Indian entry is listed for this area yet. We list only what an official source confirms.
            </p>
          ) : (
            <ul className="mt-1 space-y-1" data-testid="industry-india">
              {c.indian.map((e) => (
                <li key={e.id} className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{e.name}</span>
                  <span className="text-muted-foreground">
                    {e.city}, {e.state} · {ENTRY_STATUS_LABEL[e.status]}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            {c.segments.map((s) => (
              <Link key={s.id} href={`/industry/map/india/?segment=${s.id}#explorer`} className="font-medium text-brand hover:underline">
                {s.plural} in India ({s.count}) →
              </Link>
            ))}
          </p>
        </div>
      </Card>
    </section>
  );
}
