import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { QuizAccess, QuizSignInNote } from "@/components/quizzes/QuizAccess";
import { ServerQuizPlayer } from "@/components/quizzes/ServerQuizPlayer";
import { DIFFICULTY_LABEL, KIND_LABEL, difficultyOf } from "@/lib/learn/quiz";
import { ALL_QUIZZES, categoryHref, getAnyQuiz, getCategory, quizHref, sourcesFor } from "@/lib/learn/curriculum";
import { jsonLdGraph, learningResourceLd, pageMeta } from "@/lib/seo";
import { JsonLd } from "@/components/seo/JsonLd";
import { quizDescription } from "@/lib/seo-content";

export const dynamicParams = false;

export function generateStaticParams() {
  return ALL_QUIZZES.map((q) => ({ id: q.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const q = getAnyQuiz(id);
  if (!q) return { title: "Quiz not found" };
  return pageMeta({ title: `${q.title} – Semiconductor Quiz`, description: quizDescription(q), path: quizHref(q.id) });
}

export default async function QuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const quiz = getAnyQuiz(id);
  if (!quiz) notFound();
  const category = getCategory(quiz.category);
  const kinds = [...new Set(quiz.questions.map((q) => KIND_LABEL[q.kind]))];
  return (
    <Container size="prose" className="space-y-6 py-10">
      {/* Describes the quiz only: no questions or answers go into structured data. */}
      <JsonLd
        data={jsonLdGraph([
          learningResourceLd({ name: quiz.title, description: quiz.summary, path: quizHref(quiz.id), type: "quiz", level: DIFFICULTY_LABEL[difficultyOf(quiz)], teaches: category ? [category.title] : undefined }),
        ])}
      />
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
      <QuizSignInNote />
      {/*
        Since 2026-12-16 quizzes need an account and are graded by the database (migration 17). Only the title,
        counts and citations are in this page; the questions come from Supabase after sign-in, without answers.
        (Was: <QuizRunner quiz={quiz} …/>, which put every question and answer into the page.)
      */}
      <QuizAccess>
        <ServerQuizPlayer quizId={quiz.id} title={quiz.title} questionCount={quiz.questions.length} timeLimitSec={quiz.timeLimitSec} sources={sourcesFor(quiz.questions)} />
      </QuizAccess>
    </Container>
  );
}
