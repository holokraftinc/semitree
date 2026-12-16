import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { QuizBrowser, type QuizCard } from "@/components/quizzes/QuizBrowser";
import { ALL_QUIZZES, CATEGORIES, quizHref } from "@/lib/learn/curriculum";
import { difficultyOf } from "@/lib/learn/quiz";
import { pageMeta } from "@/lib/seo";
import { QuizAccess, QuizSignInNote } from "@/components/quizzes/QuizAccess";

export const metadata: Metadata = pageMeta({
  title: "Semiconductor Quizzes – Test Your Knowledge",
  description: "Topic and module-end quizzes with multiple choice, true or false, matching, ordering, logic circuits, calculations and 3D questions. Choose a difficulty, take it timed or untimed and review your results.",
  path: "/quizzes",
});

export default function QuizzesPage() {
  const cards: QuizCard[] = ALL_QUIZZES.map((q) => ({
    id: q.id,
    title: q.title,
    summary: q.summary,
    href: quizHref(q.id),
    categoryLabel: CATEGORIES.find((c) => c.id === q.category)?.title ?? q.category,
    difficulty: difficultyOf(q),
    type: q.type ?? "topic",
    minutes: q.timeLimitSec ? Math.round(q.timeLimitSec / 60) : undefined,
    count: q.questions.length,
    kinds: q.questions.map((x) => x.kind),
  }));
  return (
    <Container className="space-y-8 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Learn", href: "/learn" }, { label: "Quizzes" }]} />
        <h1 className="text-3xl font-bold tracking-tight">Quizzes</h1>
        <p className="max-w-2xl text-muted-foreground">
          Topic quizzes test one idea; module-end quizzes close a lesson or path. Pick a difficulty, then take a quiz untimed or against the clock. Every answer comes with an
          explanation, and every attempt is kept on your account so you can see your scores and progress on your dashboard. Quizzes need a free account.
        </p>
        <QuizSignInNote />
      </div>
      <QuizAccess>
        <QuizBrowser quizzes={cards} />
      </QuizAccess>
    </Container>
  );
}
