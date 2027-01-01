import { visibleLink } from "@/lib/features";
import Link from "next/link";
import { TrackedLink } from "@/components/analytics/TrackedLink";
import { Container } from "@/components/ui/Container";
import { cn } from "@/lib/utils/cn";

/* Footer groups before the Phase 1 revamp (2026-12-05), kept for reference.
   The Microfluidics, Concepts, Tools, Resources and Directory links were removed
   with the Microfluidics domain on 2026-12-13 (docs/MICROFLUIDICS_REMOVAL.md):
const FOOTER_SECTIONS = [
  {
    title: "Explore",
    links: [
      { href: "/explore", label: "Explore" },
    ],
  },
  {
    title: "Learn",
    links: [
      { href: "/semiconductors/learn", label: "Semiconductors" },
    ],
  },
  {
    title: "Resources",
    links: [
      { href: "/research", label: "Research" },
    ],
  },
  {
    title: "Community",
    links: [
      { href: "/insights", label: "Insights" },
      { href: "/newsletter", label: "Newsletter" },
      { href: "/about", label: "About" },
    ],
  },
] as const;
*/

const FOOTER_SECTIONS = [
  {
    title: "Learn",
    links: [
      { href: "/semiconductors/learn", label: "Learning paths" },
      { href: "/quizzes", label: "Quizzes" },
      { href: "/semiconductors/learn/journey", label: "How chips are made" },
      { href: "/semiconductors/glossary", label: "Glossary" },
      { href: "/supply-chain", label: "Value chain" },
      // Microfluidics and the old /concepts glossary were removed on 2026-12-13.
    ],
  },
  {
    // Was "Labs and projects" (3D Labs, Hands-on projects) until those sections
    // were removed on 2026-12-15 (docs/LABS_AND_PROJECTS_REMOVAL.md).
    title: "Platform",
    links: [
      { href: "/chip-lab", label: "Chip Lab" },
      // Shown only while the academic platform is switched on (visibleLink).
      { href: "/college/register", label: "For colleges" },
      { href: "/semiconductors/tools", label: "Calculators and tools" },
    ],
  },
  {
    // Was "India and industry" (Explore India, Industry, Company directory,
    // Value chain, Suppliers, Opportunities) until those sections were removed
    // on 2026-12-08. Value chain moved to Learn.
    title: "Opportunities",
    links: [
      { href: "/opportunities", label: "Opportunities" },
      { href: "/opportunities/careers", label: "Careers and skills" },
      { href: "/opportunities/student", label: "Student opportunities" },
      { href: "/opportunities#problems-h", label: "Problems worth solving" },
    ],
  },
  {
    title: "Semitree",
    links: [
      { href: "/about", label: "About" },
      { href: "/explore", label: "Explore" },
      { href: "/research", label: "Research" },
      { href: "/insights", label: "Insights" },
      { href: "/newsletter", label: "Newsletter" },
      { href: "/privacy", label: "Privacy" },
    ],
  },
] as const;

/** Groups with at least one visible link: a hidden section (lib/features) takes its whole group with it. */
const VISIBLE_SECTIONS = FOOTER_SECTIONS.map((s) => ({ title: s.title, links: s.links.filter(visibleLink) })).filter((s) => s.links.length > 0);

const LINK = "rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Site footer with grouped links, wordmark, and the accuracy note. */
export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-border bg-muted/30">
      <Container className="py-12">
        <div className={cn("grid gap-10 sm:grid-cols-2", VISIBLE_SECTIONS.length < FOOTER_SECTIONS.length ? "lg:grid-cols-4" : "lg:grid-cols-5")}>
          <div className="space-y-3 lg:col-span-1">
            <Link
              href="/"
              className="rounded-sm text-lg font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Semi<span className="text-brand">tree</span>
            </Link>
            <p className="max-w-xs text-sm text-muted-foreground">
              Learn how chips work, from first principles to
              manufacturing, packaging and design.
            </p>
          </div>
          {VISIBLE_SECTIONS.map((section) => (
            <nav key={section.title} aria-label={section.title}>
              <p className="text-sm font-semibold text-foreground">
                {section.title}
              </p>
              <ul className="mt-3 space-y-2">
                {section.links.map((link) => (
                  <li key={link.href + link.label}>
                    {link.href === "/chip-lab" ? (
                      <TrackedLink href={link.href} event="chip_lab_nav_clicked" payload={{ placement: "footer" }} className={LINK}>
                        {link.label}
                      </TrackedLink>
                    ) : (
                      <Link href={link.href} className={LINK}>
                        {link.label}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="mt-10 border-t border-border pt-6 text-xs text-muted-foreground">
          <p>
            Calculators and interactive figures are teaching models built on standard,
            published equations and simplified on purpose. Always verify
            against primary sources for critical work.
          </p>
          <p className="mt-2">
            Semitree · A Holokraft Apps
          </p>
        </div>
      </Container>
    </footer>
  );
}
