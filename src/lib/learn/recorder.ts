/**
 * Where quiz results go. The brief: record answers and results only for
 * signed-in users; anonymous visitors can try sample quizzes without saving.
 *
 * Accounts (Supabase Auth) are not built yet, so the default recorder is the
 * anonymous one: it never stores anything. A later phase supplies a recorder
 * that writes attempts for the signed-in user (e.g. a `quiz_attempts` table
 * with row-level security) through <LearningRecorderProvider>.
 */
import type { QuizAttempt } from "./quiz";

export interface SaveOutcome {
  saved: boolean;
  /** Plain-language note for the UI. */
  note: string;
}

export interface LearningRecorder {
  /** True only for a signed-in user. */
  readonly canSave: boolean;
  saveAttempt(attempt: QuizAttempt): Promise<SaveOutcome>;
}

export const anonymousRecorder: LearningRecorder = {
  canSave: false,
  async saveAttempt() {
    return { saved: false, note: "You're not signed in, so this result isn't saved. Sign-in is coming soon." };
  },
};
