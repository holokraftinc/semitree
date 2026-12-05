import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { QuizRunner } from "@/components/quizzes/QuizRunner";
import { DIFFICULTY_LABEL, KIND_LABEL, difficultyOf } from "@/lib/learn/quiz";
import { ALL_QUIZZES, categoryHref, getAnyQuiz, getCategory, quizHref, sourcesFor } from "@/lib/learn/curriculum";
import { pageMeta } from "@/lib/seo";

export const dynamicParams = false;

export function generateStaticParams() {
  return ALL_QUIZZES.map((q) => ({ id: q.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const q = getAnyQuiz(id);
  if (!q) return { title: "Quiz not found" };
  return pageMeta({ title: `${q.title} · Semiconductor quiz`, description: q.summary, path: quizHref(q.id).replace(/\/$/, "") });
}

export default async function QuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const quiz = getAnyQuiz(id);
  if (!quiz) notFound();
  const category = getCategory(quiz.category);
  const kinds = [...new Set(quiz.questions.map((q) => KIND_LABEL[q.kind]))];
  return (
    <Container size="prose" className="space-y-6 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Learn", href: "/learn" }, { label: "Quizzes", href: "/quizzes" }, { label: quiz.title }]} />
        <h1 className="text-3xl font-bold tracking-tight">{quiz.title}</h1>
        <p className="text-muted-foreground">{quiz.summary}</p>
        <p className="text-sm text-muted-foreground">
          {DIFFICULTY_LABEL[difficultyOf(quiz)]} · {quiz.type === "module-end" ? "Module-end quiz" : "Topic quiz"} · {quiz.questions.length} questions · {kinds.join(", ")}
          {category && (
            <>
              {" · "}
              <Link href={categoryHref(category.id)} className="text-brand hover:underline">
                {category.title}
              </Link>
            </>
          )}
        </p>
      </div>
      <QuizRunner quiz={quiz} sources={sourcesFor(quiz.questions)} />
    </Container>
  );
}
