import { visibleLink } from "@/lib/features";
import Link from "next/link";
import { Container } from "@/components/ui/Container";

/* Footer groups before the Phase 1 revamp (2026-12-05), kept for reference:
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
      { href: "/learn/microfluidics", label: "Microfluidics" },
      { href: "/concepts", label: "Concepts glossary" },
      { href: "/tools", label: "Tools" },
    ],
  },
  {
    title: "Resources",
    links: [
      { href: "/resources", label: "Resources & downloads" },
      { href: "/research", label: "Research" },
      { href: "/directory", label: "Directory" },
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
      { href: "/concepts", label: "Concepts" },
      { href: "/supply-chain", label: "Value chain" },
      { href: "/learn/microfluidics", label: "Microfluidics" },
    ],
  },
  {
    title: "Labs and projects",
    links: [
      { href: "/lab", label: "3D Labs" },
      { href: "/projects", label: "Hands-on projects" },
      { href: "/semiconductors/tools", label: "Calculators and tools" },
      { href: "/tools", label: "Microfluidics tools" },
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
      { href: "/resources", label: "Resources & downloads" },
      { href: "/research", label: "Research" },
      { href: "/directory", label: "Directory" },
      { href: "/insights", label: "Insights" },
      { href: "/newsletter", label: "Newsletter" },
    ],
  },
] as const;

/** Site footer with grouped links, wordmark, and the accuracy note. */
export function SiteFooter() {
  return (
    <footer className="mt-16 border-t border-border bg-muted/30">
      <Container className="py-12">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-3 lg:col-span-1">
            <Link
              href="/"
              className="rounded-sm text-lg font-semibold tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Semi<span className="text-brand">tree</span>
            </Link>
            <p className="max-w-xs text-sm text-muted-foreground">
              Learn how chips work, experiment in 3D labs and build
              hands-on semiconductor projects.
            </p>
          </div>
          {FOOTER_SECTIONS.map((section) => (
            <nav key={section.title} aria-label={section.title}>
              <p className="text-sm font-semibold text-foreground">
                {section.title}
              </p>
              <ul className="mt-3 space-y-2">
                {section.links.filter(visibleLink).map((link) => (
                  <li key={link.href + link.label}>
                    <Link
                      href={link.href}
                      className="rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="mt-10 border-t border-border pt-6 text-xs text-muted-foreground">
          <p>
            Labs and calculators are teaching models built on standard,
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
