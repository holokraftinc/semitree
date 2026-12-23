import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { MaybeLink } from "@/components/ui/MaybeLink";
import { OPPORTUNITIES_ENABLED } from "@/lib/features";
import { industryConnection } from "@/lib/india/learningLinks";

/** "In industry" panel on a lesson page: supply-chain stage, equipment, companies and career roles. */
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
                <MaybeLink key={x.href} href={x.href} className="font-medium text-brand hover:underline" plainClassName="font-medium text-foreground">
                  {x.label}
                </MaybeLink>
              ))}
            </p>
          </div>
        )}
        {c.roles.length > 0 && (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Career roles</h3>
            <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1" data-testid="industry-roles">
              {c.roles.map((r) => (
                <MaybeLink key={r.id} href={`/opportunities/careers#${r.id}`} className="font-medium text-brand hover:underline" plainClassName="font-medium text-foreground">
                  {r.title}
                  {OPPORTUNITIES_ENABLED && " →"}
                </MaybeLink>
              ))}
            </p>
          </div>
        )}
        {/* The "In India" block (Indian entries and links into the India explorer)
            was removed on 2026-12-08 with the Explore India section. */}
      </Card>
    </section>
  );
}
