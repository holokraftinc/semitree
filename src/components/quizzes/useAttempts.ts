"use client";

import { useEffect, useState } from "react";
import type { QuizAttempt } from "@/lib/learn/quiz";
import { QUIZ_EVENT, localQuizAttempts } from "@/lib/labs/quizRecords";

/** Quiz attempts kept in this browser (newest last). Updates when a quiz finishes. */
export function useLocalAttempts(): QuizAttempt[] | null {
  const [attempts, setAttempts] = useState<QuizAttempt[] | null>(null);
  useEffect(() => {
    const read = () => setAttempts(localQuizAttempts());
    read();
    window.addEventListener(QUIZ_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(QUIZ_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);
  return attempts;
}
