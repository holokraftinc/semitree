import type { Metadata } from "next";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { QuizBrowser, type QuizCard } from "@/components/quizzes/QuizBrowser";
import { ALL_QUIZZES, CATEGORIES, quizHref } from "@/lib/learn/curriculum";
import { difficultyOf } from "@/lib/learn/quiz";
import { pageMeta } from "@/lib/seo";
import { ACCOUNTS_ENABLED } from "@/lib/features";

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
          explanation, and your scores and attempts are kept in this browser.{" "}
          {ACCOUNTS_ENABLED ? "Sign in to keep them on your account and see them on your dashboard." : "Accounts are not available yet, so results stay on this device."}
        </p>
      </div>
      <QuizBrowser quizzes={cards} />
    </Container>
  );
}
