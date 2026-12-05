import Link from "next/link";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils/cn";
import type { LabCard } from "./catalog";

/** A grid of lab cards in the site's standard card style. */
export function LabCardGrid({ labs, className, eyebrow }: { labs: LabCard[]; className?: string; eyebrow?: (lab: LabCard, i: number) => string | undefined }) {
  return (
    <ul className={cn("grid gap-4 sm:grid-cols-2 lg:grid-cols-3", className)}>
      {labs.map((lab, i) => (
        <li key={lab.id}>
          <Link href={lab.href} className="group block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Card className="flex h-full flex-col p-5 transition-colors group-hover:border-brand/50 group-hover:shadow-card-hover">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">{eyebrow?.(lab, i) ?? `${lab.kind} lab`}</p>
                <Badge variant="neutral">{lab.kind}</Badge>
              </div>
              <h3 className="mt-2 text-base font-semibold tracking-tight group-hover:text-brand">{lab.title}</h3>
              <p className="mt-1 flex-1 text-sm text-muted-foreground">{lab.blurb}</p>
              {lab.tags.length > 0 && (
                <ul className="mt-4 flex flex-wrap gap-1.5" aria-label="Topics">
                  {lab.tags.map((t) => (
                    <li key={t}>
                      <Badge variant="brand">{t}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </Link>
        </li>
      ))}
    </ul>
  );
}
