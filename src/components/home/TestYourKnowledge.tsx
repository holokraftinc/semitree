import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { CATEGORIES, QUIZZES, quizHref } from "@/lib/learn/curriculum";
import { HomeSection } from "./HomeSection";

const FEATURED_QUIZZES = ["fundamentals-sample", "transistors-sample", "manufacturing-sample", "packaging-sample"];

/** Featured quizzes on the homepage. */
export function TestYourKnowledge() {
  const quizzes = FEATURED_QUIZZES.map((id) => QUIZZES.find((q) => q.id === id)).filter((q): q is NonNullable<typeof q> => !!q);
  return (
    <HomeSection
      id="quizzes-h"
      eyebrow="Test your knowledge"
      title="Quick quizzes, with answers explained"
      lead="Five-minute checks for each topic. Some questions ask you to find a part in a 3D model."
      action={{ label: "All quizzes", href: "/semiconductors/learn/quiz" }}
      tinted
    >
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {quizzes.map((q) => {
          const c = CATEGORIES.find((x) => x.id === q.category);
          return (
            <li key={q.id}>
              <Link href={quizHref(q.id)} className="group block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Card className="flex h-full flex-col p-5 transition-colors group-hover:border-brand/50 group-hover:shadow-card-hover">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{c?.title ?? "Quiz"}</p>
                  <h3 className="mt-1 text-base font-semibold tracking-tight group-hover:text-brand">{q.title}</h3>
                  <p className="mt-1 flex-1 text-sm text-muted-foreground">{q.summary}</p>
                  <p className="mt-4 text-xs font-medium text-brand">{q.questions.length} questions →</p>
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </HomeSection>
  );
}
