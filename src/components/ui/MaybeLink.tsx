import Link from "next/link";
import { isHiddenHref } from "@/lib/features";

/**
 * A Link that degrades to plain text when its destination is hidden or retired
 * (see lib/features). Used where shared data still names an entity whose page
 * left the site, e.g. company names now that the Industry directory is gone:
 * the name stays readable, but there is no dead link.
 */
export function MaybeLink({
  href,
  className,
  plainClassName,
  children,
}: {
  href: string;
  className?: string;
  /** Classes for the plain-text fallback. Defaults to `className`. */
  plainClassName?: string;
  children: React.ReactNode;
}) {
  if (isHiddenHref(href)) return <span className={plainClassName ?? className}>{children}</span>;
  return (
    <Link href={href} className={className}>
      {children}
    </Link>
  );
}
