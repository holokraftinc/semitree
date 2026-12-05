/**
 * Quiz engine: question kinds, grading and the result shape. Pure functions;
 * the UI is in src/components/learn/quiz and content in src/content/learn/quizzes.
 */
import type { LabTarget } from "./labLaunch";
import { GATES, type Bit, type GateType } from "@/lib/lab/logic";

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

/** Match each item on the left with its description on the right (the player shuffles the right side). */
export interface MatchQuestion extends Base {
  kind: "match";
  pairs: Array<{ left: string; right: string }>;
}

/**
 * Read a small logic circuit. `nodes` are gates in order; each takes the named
 * inputs or earlier nodes. The answer is computed from the circuit with the
 * same gate definitions as the Logic gate lab, so it can never disagree with it.
 */
export interface LogicQuestion extends Base {
  kind: "logic";
  inputs: Record<string, Bit>;
  nodes: Array<{ id: string; gate: GateType; from: string[] }>;
  /** The node whose output is asked for. */
  ask: string;
  /** Lab to open for a closer look after answering. */
  lab?: LabTarget;
}

/** A number. Correct when within `tolerance` (absolute) of `answer`. */
export interface CalculationQuestion extends Base {
  kind: "calculation";
  answer: number;
  tolerance: number;
  unit?: string;
  /** Worked solution shown after answering. */
  working: string;
}

export type Question = MultipleChoice | TrueFalse | IdentifyInSection | ProcessOrder | ModelQuestion | MatchQuestion | LogicQuestion | CalculationQuestion;
export type QuestionKind = Question["kind"];

export const KIND_LABEL: Record<QuestionKind, string> = {
  mcq: "Multiple choice",
  "true-false": "True or false",
  identify: "Identify the part",
  order: "Put in order",
  model: "Find it in 3D",
  match: "Match the pairs",
  logic: "Read the logic circuit",
  calculation: "Calculation",
};

/** Output of the asked-for node of a logic question (computed, never typed in). */
export function logicOutput(q: LogicQuestion): Bit {
  const v: Record<string, Bit> = { ...q.inputs };
  for (const n of q.nodes) v[n.id] = GATES[n.gate].evaluate(n.from.map((f) => v[f]));
  return v[q.ask];
}

/** Every node's value, in order, for the explanation. */
export function logicTrace(q: LogicQuestion): Array<{ id: string; gate: GateType; from: string[]; value: Bit }> {
  const v: Record<string, Bit> = { ...q.inputs };
  return q.nodes.map((n) => {
    v[n.id] = GATES[n.gate].evaluate(n.from.map((f) => v[f]));
    return { ...n, value: v[n.id] };
  });
}

export type Response =
  | { kind: "mcq"; choice: number }
  | { kind: "true-false"; choice: boolean }
  | { kind: "identify"; choice: string }
  | { kind: "order"; choice: string[] }
  | { kind: "model"; choice: string; ancestors?: string[] }
  | { kind: "match"; choice: Record<string, string> }
  | { kind: "logic"; choice: Bit }
  | { kind: "calculation"; choice: number };

export interface Quiz {
  id: string;
  title: string;
  summary: string;
  category: string;
  /** Sample quizzes can be taken by anyone; results are never saved for anonymous visitors. */
  sample: boolean;
  questions: Question[];
  /** How hard the quiz is overall (new quizzes set it; older sample quizzes are "medium"). */
  difficulty?: Difficulty;
  /** Topic quizzes cover one idea; module-end quizzes close a lesson or module. */
  type?: "topic" | "module-end";
  /** Suggested time limit in seconds. Always optional for the learner: a quiz can be taken untimed. */
  timeLimitSec?: number;
}

export type Difficulty = "easy" | "medium" | "hard";
export const DIFFICULTY_LABEL: Record<Difficulty, string> = { easy: "Easy", medium: "Medium", hard: "Hard" };
export const difficultyOf = (q: Quiz): Difficulty => q.difficulty ?? "medium";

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
    case "match": {
      const c = (r as Extract<Response, { kind: "match" }>).choice;
      return q.pairs.every((p) => c[p.left] === p.right);
    }
    case "logic":
      return (r as Extract<Response, { kind: "logic" }>).choice === logicOutput(q);
    case "calculation": {
      const n = (r as Extract<Response, { kind: "calculation" }>).choice;
      return Number.isFinite(n) && Math.abs(n - q.answer) <= q.tolerance;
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
  /** Seconds taken, when the player timed it. */
  seconds?: number;
  /** True when the learner chose the timed mode. */
  timed?: boolean;
  /** True when the time limit ran out before the last question. */
  timedOut?: boolean;
  difficulty?: Difficulty;
}

export function summarize(quiz: Quiz, answers: QuizAttempt["answers"], extra: Pick<QuizAttempt, "seconds" | "timed" | "timedOut"> = {}): QuizAttempt {
  const a: QuizAttempt = { quizId: quiz.id, answers, score: answers.filter((x) => x.correct).length, total: quiz.questions.length, finishedAt: new Date().toISOString(), difficulty: difficultyOf(quiz) };
  if (extra.seconds !== undefined) a.seconds = extra.seconds;
  if (extra.timed) a.timed = true;
  if (extra.timedOut) a.timedOut = true;
  return a;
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
