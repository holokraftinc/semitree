"use client";

import { useEffect } from "react";
import type { SemitreeSupabase } from "@/lib/supabase/client";
import { PROGRESS_EVENT, mergeTopicProgress, type ProgressChange } from "@/lib/learning-progress";
import { percentOf, splitTopicKey, toLocal } from "@/lib/auth/progress";

/**
 * Keeps reading progress in step between this browser and the account.
 * On sign-in: the account's progress is merged into the browser. Progress the
 * browser had from before signing in is NOT sent automatically (decision of
 * 2026-12-13): it is offered in the import prompt (ImportWork.tsx) and sent
 * only if the user confirms. While signed in, each change is sent as it
 * happens (only when it moves by 10 points or completes, to keep requests
 * few). The database applies the same "never goes down" rule.
 */
export function ProgressSync({ db }: { db: SemitreeSupabase }) {
  useEffect(() => {
    let live = true;
    const sent = new Map<string, number>();
    const send = async (module: string, lesson: string, pct: number) => {
      sent.set(`${module}:${lesson}`, pct);
      await db.rpc("record_progress", { p_module_id: module, p_lesson_id: lesson, p_percentage: pct });
    };

    void (async () => {
      const { data } = await db.from("learning_progress").select("module_id, lesson_id, completion_percentage, status").limit(1000);
      if (!live || !data) return;
      for (const r of data) sent.set(`${r.module_id}:${r.lesson_id}`, r.status === "completed" ? 100 : r.completion_percentage);
      mergeTopicProgress(toLocal(data));
      // Switched off 2026-12-13: uploading the browser's earlier progress without asking.
      // for (const u of toUpload(allTopicProgress(), data)) {
      //   if (!live) return;
      //   await send(u.module, u.lesson, u.pct);
      // }
    })();

    const onChange = (e: Event) => {
      const c = (e as CustomEvent<ProgressChange>).detail;
      const parts = c && splitTopicKey(c.topicKey);
      if (!parts) return;
      const pct = percentOf(c);
      const last = sent.get(c.topicKey) ?? 0;
      if (pct === 100 ? last < 100 : pct >= last + 10) void send(parts.module, parts.lesson, pct);
    };
    window.addEventListener(PROGRESS_EVENT, onChange);
    return () => {
      live = false;
      window.removeEventListener(PROGRESS_EVENT, onChange);
    };
  }, [db]);
  return null;
}
