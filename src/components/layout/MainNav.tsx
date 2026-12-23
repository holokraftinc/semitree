"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils/cn";
import { track } from "@/lib/analytics";
import { isChipLabNav, PRIMARY_NAV } from "./nav-items";
import { MegaMenu } from "./MegaMenu";

/** Desktop primary navigation with active-route highlighting. */
export function MainNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Primary" className="hidden lg:block">
      <ul className="flex items-center gap-0.5">
        {PRIMARY_NAV.map((item) => {
          if (item.groups) {
            return <MegaMenu key={item.href} item={item} />;
          }
          const active =
            pathname === item.href || pathname.startsWith(`${item.href}/`);
          // Chip Lab stands out a little: it is the product, the others are sections.
          const chipLab = isChipLabNav(item.href);
          return (
            // The wordmark is the home link at every width; the explicit Home item joins it from xl, where there is room.
            <li key={item.href} className={item.href === "/" ? "hidden xl:block" : undefined}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                onClick={chipLab ? () => track("chip_lab_nav_clicked", { placement: "header" }) : undefined}
                className={cn(
                  "whitespace-nowrap rounded-md px-2 py-2 text-sm font-medium transition-colors xl:px-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-muted text-foreground"
                    : chipLab
                      ? "bg-brand/10 font-semibold text-brand hover:bg-brand/20"
                      : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
