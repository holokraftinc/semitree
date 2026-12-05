import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { CATEGORIES, categoryCounts, categoryHref } from "@/lib/learn/curriculum";
import { HomeSection } from "./HomeSection";

/** The six learning paths featured on the homepage, in the brief's order. */
const FEATURED: { id: string; title: string; blurb: string }[] = [
  { id: "fundamentals", title: "Semiconductor Fundamentals", blurb: "What a semiconductor is, and how a tiny switch made of silicon works." },
  { id: "vlsi-design", title: "VLSI and Chip Design", blurb: "How an idea becomes a chip design that a factory can make." },
  { id: "manufacturing", title: "Semiconductor Manufacturing", blurb: "From sand to a finished wafer of chips, one step at a time." },
  { id: "transistors", title: "Transistor Technology", blurb: "How transistors switch, and how their shape changed as they shrank." },
  { id: "packaging", title: "Semiconductor Packaging", blurb: "How a bare chip is protected, connected and kept cool." },
  { id: "testing", title: "Testing and Validation", blurb: "How every chip is checked, and how bad ones are found." },
];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function FeaturedLearningPaths() {
  const paths = FEATURED.map((f) => ({ ...f, category: CATEGORIES.find((c) => c.id === f.id) })).filter((p) => p.category);
  return (
    <HomeSection
      id="paths-h"
      eyebrow="Featured learning paths"
      title="Start from zero, one topic at a time"
      lead="Each path is a set of short lessons, hands-on lab activities and a quiz. Pick a level, beginner to advanced, inside every lesson."
      action={{ label: "See all topics", href: "/semiconductors/learn" }}
    >
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {paths.map((p) => {
          const n = categoryCounts(p.category!);
          return (
            <li key={p.id}>
              <Link href={categoryHref(p.id)} className="group block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Card className="flex h-full flex-col p-5 transition-colors group-hover:border-brand/50 group-hover:shadow-card-hover">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-brand">Learning path</p>
                  <h3 className="mt-2 text-base font-semibold tracking-tight group-hover:text-brand">{p.title}</h3>
                  <p className="mt-1 flex-1 text-sm text-muted-foreground">{p.blurb}</p>
                  <p className="mt-4 text-xs text-muted-foreground">
                    {plural(n.lessons, "lesson")} · {plural(n.activities, "activity", "activities")}{n.quizzes ? ` · ${plural(n.quizzes, "quiz", "quizzes")}` : ""}
                  </p>
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </HomeSection>
  );
}
