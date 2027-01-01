"use client";

import { useEffect, useRef } from "react";
import type { Db } from "@/lib/college/api";
import { browserName, reportEvents, taskBody, type Noticed } from "@/lib/college/exams";
import type { PaperQuestion } from "@/lib/college/quizzes";
import { Brief } from "../assignments/shared";

/** A coding task as its student reads it: on the paper, above the editor and in the review. */
export function TaskBrief({ q }: { q: Pick<PaperQuestion, "prompt" | "body"> }) {
  const b = taskBody(q);
  return <Brief a={{ title: q.prompt, description: "", instructions: b.statement, learning_objective: "", top_module: b.top_module, ports: b.ports as never, expected_behaviour: b.behaviour, timing_requirements: b.timing, design_constraints: b.constraints, sample_tests: b.examples as never, starter_files: {} }} />;
}

/** Shorter than this isn't worth a line: a glance at a notification, a word copied from the question. */
const AWAY = 3;
const LONG = 20;
/**
 * Tells the database what this page notices during an examination: that the student was away from it or offline, and for how long, and how
 * much was pasted. Never what. Students are told so before they start. It can be kept back by somebody who knows how, so it is a hint.
 */
export function useNotices(db: Db, attempt: string) {
  const list = useRef<Noticed[]>([]);
  useEffect(() => {
    const client = browserName();
    let away: number | null = null;
    let off: number | null = null;
    let live = true;
    const send = async () => {
      const now = list.current.splice(0, 50);
      const r = await reportEvents(db, attempt, client, now);
      if (r.error !== null && live) list.current.unshift(...now);
    };
    const since = (t: number) => Math.round((Date.now() - t) / 1000);
    const seen = () => {
      if (document.visibilityState === "hidden") away = Date.now();
      else if (away !== null) {
        if (since(away) >= AWAY) list.current.push({ kind: "left", seconds: since(away) });
        away = null;
      }
    };
    const offline = () => (off = Date.now());
    const online = () => {
      if (off !== null) list.current.push({ kind: "offline", seconds: since(off) });
      off = null;
    };
    const paste = (e: ClipboardEvent) => {
      const characters = e.clipboardData?.getData("text").length ?? 0;
      if (characters >= LONG) list.current.push({ kind: "paste", characters });
    };
    void send();
    const t = setInterval(() => list.current.length > 0 && navigator.onLine && void send(), 5000);
    document.addEventListener("visibilitychange", seen);
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    document.addEventListener("paste", paste, true);
    return () => {
      live = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", seen);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      document.removeEventListener("paste", paste, true);
    };
  }, [db, attempt]);
}
