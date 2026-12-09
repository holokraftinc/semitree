import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Container } from "@/components/ui/Container";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { QuizPlayer } from "@/components/learn/platform/QuizPlayer";
import { KIND_LABEL } from "@/lib/learn/quiz";
import { QUIZZES, categoryHref, getCategory, getQuiz, quizHref, sourcesFor } from "@/lib/learn/curriculum";
import { pageMeta } from "@/lib/seo";
import { quizDescription } from "@/lib/seo-content";

export const dynamicParams = false;

export function generateStaticParams() {
  return QUIZZES.map((q) => ({ id: q.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const q = getQuiz(id);
  if (!q) return { title: "Quiz not found" };
  return pageMeta({ title: `${q.title} – Semiconductor Quiz`, description: quizDescription(q), path: quizHref(q.id) });
}

export default async function QuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const quiz = getQuiz(id);
  if (!quiz) notFound();
  const category = getCategory(quiz.category);
  const kinds = [...new Set(quiz.questions.map((q) => KIND_LABEL[q.kind]))];
  return (
    <Container size="prose" className="space-y-6 py-10">
      <div className="space-y-3">
        <Breadcrumbs
          items={[
            { label: "Home", href: "/" },
            { label: "Semiconductors", href: "/semiconductors/learn" },
            { label: "Quizzes", href: "/semiconductors/learn/quiz" },
            { label: quiz.title },
          ]}
        />
        <h1 className="text-3xl font-bold tracking-tight">{quiz.title}</h1>
        <p className="text-muted-foreground">{quiz.summary}</p>
        <p className="text-sm text-muted-foreground">
          {quiz.questions.length} questions · {kinds.join(", ")}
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
      <QuizPlayer quiz={quiz} sources={sourcesFor(quiz.questions)} />
    </Container>
  );
}
