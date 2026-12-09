/**
 * Meta descriptions built from page content, for pages whose own summary is
 * too short to describe them in search results. They only restate what the
 * page visibly shows (counts, difficulty, topic); quiz answers and anything
 * behind a sign-in are never included.
 */
import { getCategory } from "@/lib/learn/curriculum";
import { DIFFICULTY_LABEL, difficultyOf, type Quiz } from "@/lib/learn/quiz";
import type { ResearchTopic } from "@/lib/research/types";

const sentence = (s: string) => {
  const t = s.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
};

export function quizDescription(q: Quiz): string {
  const category = getCategory(q.category);
  const n = q.questions.length;
  const kind = q.type === "module-end" ? "module-end quiz" : "quiz";
  const topic = category ? ` from the ${category.title} learning path` : "";
  return `${sentence(q.summary)} A ${n}-question ${DIFFICULTY_LABEL[difficultyOf(q)].toLowerCase()} ${kind}${topic}, with explanations and links back to the lessons.`;
}

export function researchTopicDescription(t: ResearchTopic): string {
  const parts = [sentence(t.summary)];
  const focus = [...t.technologies, ...t.devices].slice(0, 3);
  if (focus.length) parts.push(`Covers ${focus.join(", ")}, the materials and processes involved, and open research questions.`);
  return parts.join(" ");
}
