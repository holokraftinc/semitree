/**
 * Matching the browser's reading progress ("<domain>:<slug>") with the
 * account's learning_progress rows (module_id = domain, lesson_id = slug).
 */
import type { TopicProgress } from "@/lib/learning-progress";

export interface RemoteProgress {
  module_id: string;
  lesson_id: string;
  completion_percentage: number;
  status: string;
}

const KEY_PART = /^[A-Za-z0-9_./-]{1,100}$/;

export function splitTopicKey(topicKey: string): { module: string; lesson: string } | null {
  const i = topicKey.indexOf(":");
  if (i <= 0) return null;
  const mod = topicKey.slice(0, i);
  const lesson = topicKey.slice(i + 1);
  return KEY_PART.test(mod) && KEY_PART.test(lesson) ? { module: mod, lesson } : null;
}

/** The percentage to send: a completion counts as 100. */
export function percentOf(p: { progress: number; completed: boolean }): number {
  return p.completed ? 100 : Math.max(0, Math.min(99, Math.round(p.progress)));
}

/** Local topics that are ahead of the account, to send up. */
export function toUpload(local: Record<string, TopicProgress>, remote: RemoteProgress[]): Array<{ module: string; lesson: string; pct: number }> {
  const have = new Map(remote.map((r) => [`${r.module_id}:${r.lesson_id}`, r.status === "completed" ? 100 : r.completion_percentage]));
  const out: Array<{ module: string; lesson: string; pct: number }> = [];
  for (const [key, p] of Object.entries(local)) {
    const parts = splitTopicKey(key);
    if (!parts) continue;
    const pct = percentOf(p);
    if (pct > 0 && pct > (have.get(key) ?? -1)) out.push({ ...parts, pct });
  }
  return out;
}

/** Account rows as browser progress entries. */
export function toLocal(remote: RemoteProgress[]): Array<{ topicKey: string; progress: number; completed: boolean }> {
  return remote.map((r) => ({ topicKey: `${r.module_id}:${r.lesson_id}`, progress: r.completion_percentage, completed: r.status === "completed" }));
}
