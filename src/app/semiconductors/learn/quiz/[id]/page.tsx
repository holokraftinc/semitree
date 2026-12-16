import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MovedPage, movedMetadata } from "@/components/layout/MovedPage";
import { QUIZZES, getQuiz, quizHref } from "@/lib/learn/curriculum";

/**
 * Old address of the sample quizzes. Until 2026-12-16 this page played the quiz itself, with every question and
 * answer inside the page. Quizzes now need an account and are graded by the database, so this forwards to the
 * one quiz page, /quizzes/<id>/ (which was already the canonical address).
 */
export const dynamicParams = false;

export function generateStaticParams() {
  return QUIZZES.map((q) => ({ id: q.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const q = getQuiz(id);
  if (!q) return { title: "Quiz not found" };
  return movedMetadata(quizHref(q.id), `${q.title} – Semiconductor Quiz`);
}

export default async function QuizPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const quiz = getQuiz(id);
  if (!quiz) notFound();
  return <MovedPage to={quizHref(quiz.id)} message={`${quiz.title} has moved to the Quizzes section.`} />;
}
