import type { Metadata } from "next";
import Link from "next/link";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Card } from "@/components/ui/Card";
import { KIND_LABEL } from "@/lib/learn/quiz";
import { CATEGORIES, QUIZZES, quizHref } from "@/lib/learn/curriculum";
import { pageMeta } from "@/lib/seo";
import { QuizAccess, QuizSignInNote } from "@/components/quizzes/QuizAccess";

export const metadata: Metadata = pageMeta({
  title: "Sample Semiconductor Quizzes by Topic",
  description:
    "Sample quizzes for each learning category: multiple choice, true or false, process ordering, and finding parts in cross-sections and 3D models.",
  path: "/semiconductors/learn/quiz",
});

export default function QuizIndexPage() {
  return (
    <Container className="space-y-8 py-10">
      <div className="space-y-3">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Semiconductors", href: "/semiconductors/learn" },
            { label: "Quizzes" },
          ]}
        />
        <h1 className="text-3xl font-bold tracking-tight">Quizzes</h1>
        <p className="max-w-2xl text-muted-foreground">
          One sample quiz per category. Quizzes need a free account; every
          attempt is kept on your account and shown on your dashboard.
        </p>
        <QuizSignInNote />
      </div>
      <QuizAccess>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CATEGORIES.map((c) => {
            const qs = QUIZZES.filter((q) => q.category === c.id);
            return qs.map((q) => (
              <li key={q.id}>
                <Link href={quizHref(q.id)} className="group block h-full">
                  <Card className="h-full p-5 transition-colors group-hover:border-brand/50">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {c.letter} · {c.title}
                    </p>
                    <p className="mt-1 font-semibold text-foreground group-hover:text-brand">
                      {q.title}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {q.summary}
                    </p>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {q.questions.length} questions ·{" "}
                      {[
                        ...new Set(q.questions.map((x) => KIND_LABEL[x.kind])),
                      ].join(", ")}
                    </p>
                  </Card>
                </Link>
              </li>
            ));
          })}
        </ul>
      </QuizAccess>
    </Container>
  );
}
