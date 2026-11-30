/**
 * Quiz engine: question kinds, grading and the result shape. Pure functions;
 * the UI is in src/components/learn/quiz and content in src/content/learn/quizzes.
 */
import type { LabTarget } from "./labLaunch";

interface Base {
  id: string;
  prompt: string;
  /** Why the answer is what it is; shown after answering. */
  explanation: string;
  /** Source for the fact being tested (reference id from the references list). */
  source?: string;
}

/** One correct option. */
export interface MultipleChoice extends Base {
  kind: "mcq";
  options: string[];
  answer: number;
}

export interface TrueFalse extends Base {
  kind: "true-false";
  answer: boolean;
}

/** Click the named part in a 2D cross-section of the example process flow. */
export interface IdentifyInSection extends Base {
  kind: "identify";
  scene: { type: "cross-section"; step: string };
  /** Accepted cross-section materials (RenderMaterial ids). */
  answer: string[];
}

/** Put steps in order. `items` is the correct order; the player shuffles. */
export interface ProcessOrder extends Base {
  kind: "order";
  items: string[];
}

/** Click a part of a live 3D model. */
export interface ModelQuestion extends Base {
  kind: "model";
  modelId: string;
  level?: string;
  /** Accepted component ids (a child counts if its parent is listed). */
  answer: string[];
  /** Lab to open for a closer look after answering. */
  lab?: LabTarget;
}

export type Question = MultipleChoice | TrueFalse | IdentifyInSection | ProcessOrder | ModelQuestion;
export type QuestionKind = Question["kind"];

export const KIND_LABEL: Record<QuestionKind, string> = {
  mcq: "Multiple choice",
  "true-false": "True or false",
  identify: "Identify the part",
  order: "Put in order",
  model: "Find it in 3D",
};

export type Response =
  | { kind: "mcq"; choice: number }
  | { kind: "true-false"; choice: boolean }
  | { kind: "identify"; choice: string }
  | { kind: "order"; choice: string[] }
  | { kind: "model"; choice: string; ancestors?: string[] };

export interface Quiz {
  id: string;
  title: string;
  summary: string;
  category: string;
  /** Sample quizzes can be taken by anyone; results are never saved for anonymous visitors. */
  sample: boolean;
  questions: Question[];
}

/** Whether a response is correct. */
export function grade(q: Question, r: Response): boolean {
  if (q.kind !== r.kind) return false;
  switch (q.kind) {
    case "mcq":
      return (r as Extract<Response, { kind: "mcq" }>).choice === q.answer;
    case "true-false":
      return (r as Extract<Response, { kind: "true-false" }>).choice === q.answer;
    case "identify":
      return q.answer.includes((r as Extract<Response, { kind: "identify" }>).choice);
    case "order": {
      const c = (r as Extract<Response, { kind: "order" }>).choice;
      return c.length === q.items.length && c.every((v, i) => v === q.items[i]);
    }
    case "model": {
      const m = r as Extract<Response, { kind: "model" }>;
      return [m.choice, ...(m.ancestors ?? [])].some((id) => q.answer.includes(id));
    }
  }
}

/** Partial credit for ordering: share of items in the right place (shown as feedback only). */
export function orderScore(q: ProcessOrder, choice: string[]): number {
  return q.items.filter((v, i) => choice[i] === v).length / q.items.length;
}

export interface QuizAttempt {
  quizId: string;
  answers: Array<{ questionId: string; response: Response; correct: boolean }>;
  score: number;
  total: number;
  finishedAt: string;
}

export function summarize(quiz: Quiz, answers: QuizAttempt["answers"]): QuizAttempt {
  return { quizId: quiz.id, answers, score: answers.filter((a) => a.correct).length, total: quiz.questions.length, finishedAt: new Date().toISOString() };
}

/** Deterministic shuffle (so server and client render the same order). */
export function shuffled<T>(items: T[], seed: string): T[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    const j = h % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  // Never start in the solved order.
  if (out.length > 1 && out.every((v, i) => v === items[i])) out.push(out.shift()!);
  return out;
}
