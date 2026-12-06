"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Card } from "@/components/ui/Card";
import { cn } from "@/lib/utils/cn";
import { DIFFICULTY_LABEL, KIND_LABEL, type Difficulty, type QuestionKind } from "@/lib/learn/quiz";
import { useLocalAttempts } from "./useAttempts";

export interface QuizCard {
  id: string;
  title: string;
  summary: string;
  href: string;
  categoryLabel: string;
  difficulty: Difficulty;
  type: "topic" | "module-end";
  minutes?: number;
  count: number;
  kinds: QuestionKind[];
}

const DIFFS: Array<Difficulty | "all"> = ["all", "easy", "medium", "hard"];
const TYPES = [
  { id: "all", label: "All quizzes" },
  { id: "topic", label: "Topic quizzes" },
  { id: "module-end", label: "Module-end quizzes" },
] as const;

/** Filter by difficulty and type; shows your best score per quiz from this browser. */
export function QuizBrowser({ quizzes }: { quizzes: QuizCard[] }) {
  const [diff, setDiff] = useState<Difficulty | "all">("all");
  const [type, setType] = useState<(typeof TYPES)[number]["id"]>("all");
  const attempts = useLocalAttempts();
  const best = useMemo(() => {
    const m = new Map<string, { best: number; n: number }>();
    for (const a of attempts ?? []) {
      const p = Math.round((a.score / Math.max(1, a.total)) * 100);
      const cur = m.get(a.quizId);
      m.set(a.quizId, { best: Math.max(cur?.best ?? 0, p), n: (cur?.n ?? 0) + 1 });
    }
    return m;
  }, [attempts]);
  const shown = quizzes.filter((q) => (diff === "all" || q.difficulty === diff) && (type === "all" || q.type === type));
  const pill = (on: boolean) => cn("rounded-full border px-3 py-1 text-sm", on ? "border-brand bg-brand/10 font-semibold text-brand" : "border-border text-muted-foreground hover:bg-muted");
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-x-6 gap-y-2" data-testid="quiz-filters">
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Difficulty">
          {DIFFS.map((d) => (
            <button key={d} type="button" role="radio" aria-checked={diff === d} onClick={() => setDiff(d)} className={pill(diff === d)} data-testid={`diff-${d}`}>
              {d === "all" ? "Any difficulty" : DIFFICULTY_LABEL[d]}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Quiz type">
          {TYPES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={type === t.id} onClick={() => setType(t.id)} className={pill(type === t.id)} data-testid={`type-${t.id}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {shown.length} {shown.length === 1 ? "quiz" : "quizzes"}
      </p>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="quiz-list">
        {shown.map((q) => {
          const b = best.get(q.id);
          return (
            <li key={q.id}>
              <Link href={q.href} className="group block h-full" data-testid={`quiz-${q.id}`}>
                <Card className="h-full p-5 transition-colors group-hover:border-brand/50">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {q.categoryLabel} · {DIFFICULTY_LABEL[q.difficulty]}
                  </p>
                  <p className="mt-1 font-semibold text-foreground group-hover:text-brand">{q.title}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{q.summary}</p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {q.count} questions · {[...new Set(q.kinds.map((k) => KIND_LABEL[k]))].join(", ")}
                    {q.minutes ? ` · timed option, ${q.minutes} min` : " · untimed"}
                  </p>
                  {b && (
                    <p className="mt-2 text-xs font-medium text-brand">
                      Best {b.best} % · {b.n} {b.n === 1 ? "attempt" : "attempts"}
                    </p>
                  )}
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
