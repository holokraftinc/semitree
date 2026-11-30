/**
 * Where quiz results go. The brief: record answers and results only for
 * signed-in users; anonymous visitors can try sample quizzes without saving.
 *
 * The default recorder is the anonymous one: it never stores anything. With
 * accounts on, AuthProvider supplies `supabaseRecorder` for a signed-in user
 * (rows in learning_activity, protected by RLS) through
 * <LearningRecorderProvider>, and a recorder that offers sign-in otherwise.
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
  /**
   * When accounts are on but the visitor is signed out: ask them to sign in,
   * then save this attempt. Absent when there is nothing to offer.
   */
  requestSave?(attempt: QuizAttempt): void;
}

export const anonymousRecorder: LearningRecorder = {
  canSave: false,
  async saveAttempt() {
    return { saved: false, note: "This result isn't saved: accounts aren't available yet." };
  },
};
