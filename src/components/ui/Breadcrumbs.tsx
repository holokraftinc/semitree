import Link from "next/link";
import { cn } from "@/lib/utils/cn";
import { JsonLd } from "@/components/seo/JsonLd";
import { breadcrumbLd, jsonLdGraph } from "@/lib/seo";

export type Crumb = { label: string; href?: string };

/**
 * Accessible breadcrumb trail. The final crumb is marked aria-current.
 *
 * It also emits the matching schema.org BreadcrumbList, built from the same
 * crumbs, so the structured data always agrees with what the visitor sees.
 * Pages must not add a second BreadcrumbList of their own (the SEO audit,
 * scripts/seo/audit.mjs, fails on duplicates).
 */
export function Breadcrumbs({
  items,
  className,
  structuredData = true,
}: {
  items: Crumb[];
  className?: string;
  /** Set false only where the page already emits its BreadcrumbList. */
  structuredData?: boolean;
}) {
  return (
    <>
    {structuredData && items.length > 1 && (
      <JsonLd data={jsonLdGraph([breadcrumbLd(items.map((c, i) => ({ name: c.label, path: i === items.length - 1 ? undefined : c.href })))])} />
    )}
    <nav aria-label="Breadcrumb" className={cn("text-sm", className)}>
      <ol className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li key={`${item.label}-${i}`} className="flex items-center gap-1.5">
              {item.href && !last ? (
                <Link
                  href={item.href}
                  className="rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  className={last ? "font-medium text-foreground" : undefined}
                  aria-current={last ? "page" : undefined}
                >
                  {item.label}
                </span>
              )}
              {!last && (
                <span aria-hidden="true" className="text-border">
                  /
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
    </>
  );
}
