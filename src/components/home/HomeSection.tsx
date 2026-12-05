import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { cn } from "@/lib/utils/cn";

/**
 * The homepage section frame used by the existing home sections (eyebrow,
 * heading, optional lead and "see all" link, full-bleed band with a bottom
 * border), so new sections look exactly like the existing ones.
 */
export function HomeSection({
  id,
  eyebrow,
  title,
  lead,
  action,
  tinted = false,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  lead?: string;
  action?: { label: string; href: string };
  tinted?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className={cn("border-b border-border", tinted && "bg-muted/20")}>
      <Container className="py-16 sm:py-20">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">{eyebrow}</p>
            <h2 id={id} className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
              {title}
            </h2>
            {lead && <p className="mt-3 text-muted-foreground">{lead}</p>}
          </div>
          {action && (
            <Link
              href={action.href}
              className="inline-flex items-center rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:border-brand/50 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {action.label} →
            </Link>
          )}
        </div>
        <div className="mt-8">{children}</div>
      </Container>
    </section>
  );
}
