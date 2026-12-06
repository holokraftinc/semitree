import type { SupabaseClient } from "@supabase/supabase-js";
import type { LearningRecorder } from "@/lib/learn/recorder";
import type { Database } from "./database.types";

/**
 * Quiz results for a signed-in user, as rows in learning_activity
 * (activity_type 'quiz_attempt'). Pass it to <LearningRecorderProvider> once
 * the user has a session; RLS makes the row the user's own.
 */
export function supabaseRecorder(db: SupabaseClient<Database>): LearningRecorder {
  return {
    canSave: true,
    async saveAttempt(a) {
      const { error } = await db.from("learning_activity").insert({
        activity_type: "quiz_attempt",
        resource_type: "quiz",
        resource_id: a.quizId,
        metadata: { score: a.score, total: a.total, finishedAt: a.finishedAt, difficulty: a.difficulty ?? "medium", timed: a.timed ?? false, seconds: a.seconds ?? null, answers: a.answers.map((x) => ({ q: x.questionId, correct: x.correct })) },
      });
      return error ? { saved: false, note: "Your result could not be saved. Please try again later." } : { saved: true, note: "Your result is saved to your account." };
    },
  };
}
