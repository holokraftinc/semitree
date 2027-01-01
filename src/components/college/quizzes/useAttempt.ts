"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Db } from "@/lib/college/api";
import { flagQuestions, keepDraft, readDraft, saveAnswers, submitQuiz, type Attempt, type Responses } from "@/lib/college/quizzes";

/** Not more often than this, so that an hour of typing stays under the database's limit of 1,200 saves. */
const GAP = 3500;

/**
 * The answers of an open attempt, for quizzes and examinations. Every answer goes to the database a moment after it is given; what it
 * doesn't have yet (no connection) is kept in this browser and sent when it can be. The time is the database's: this clock only shows it,
 * and hands in when it runs out. Should the browser be closed by then, the database closes the attempt itself.
 */
export function useAttempt(db: Db, attempt: Attempt, onDone: (late: boolean) => void, /** Hand in every answer once more, not only what isn't saved. Not in an examination, where the time of a section can be over. */ whole = true) {
  const unsaved = useRef<Responses>(readDraft(attempt.attempt_id));
  const [answers, setAnswers] = useState<Responses>(() => ({ ...attempt.answers, ...unsaved.current }));
  const [flagged, setFlagged] = useState<string[]>(attempt.flagged);
  const [saved, setSaved] = useState<"saved" | "saving" | "offline">(Object.keys(unsaved.current).length ? "saving" : "saved");
  const [refused, setRefused] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handing, setHanding] = useState(false);
  const ahead = useRef(Date.parse(attempt.server_time) - Date.now());
  const deadline = attempt.deadline_at ? Date.parse(attempt.deadline_at) : null;
  const [left, setLeft] = useState<number | null>(deadline === null ? null : (deadline - Date.parse(attempt.server_time)) / 1000);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const last = useRef(0);
  const over = useRef(false);
  const latest = useRef(answers);
  latest.current = answers;
  const done = useRef(onDone);
  done.current = onDone;

  const finish = useCallback(
    (late: boolean) => {
      if (over.current) return;
      over.current = true;
      keepDraft(attempt.attempt_id, {});
      unsaved.current = {};
      done.current(late);
    },
    [attempt.attempt_id],
  );
  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (busy.current || over.current || Object.keys(unsaved.current).length === 0) return;
    busy.current = true;
    last.current = Date.now();
    const sent = { ...unsaved.current };
    setSaved("saving");
    const r = await saveAnswers(db, attempt.attempt_id, sent);
    busy.current = false;
    if (over.current) return;
    if (r.error !== null) {
      setSaved("offline");
      timer.current = setTimeout(() => void flush(), 6000);
      return;
    }
    if (r.data.status === "closed") return finish(true);
    // Of a section whose time was over: sending them again wouldn't help.
    if (r.data.refused?.length) setRefused(r.data.refused);
    for (const [k, v] of Object.entries(sent)) if (unsaved.current[k] === v) delete unsaved.current[k];
    keepDraft(attempt.attempt_id, unsaved.current);
    if (Object.keys(unsaved.current).length === 0) setSaved("saved");
    else timer.current = setTimeout(() => void flush(), GAP);
  }, [db, attempt.attempt_id, finish]);
  const answer = (id: string, v: unknown) => {
    setAnswers((a) => ({ ...a, [id]: v }));
    unsaved.current[id] = v;
    keepDraft(attempt.attempt_id, unsaved.current);
    setSaved("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), Math.max(1000, last.current + GAP - Date.now()));
  };
  useEffect(() => {
    // What was still unsent before a reload, and whatever is unsent when the page goes to the background.
    void flush();
    const go = () => void flush();
    const hide = () => document.visibilityState === "hidden" && go();
    const leave = (e: BeforeUnloadEvent) => {
      if (!over.current && Object.keys(unsaved.current).length) e.preventDefault();
    };
    window.addEventListener("online", go);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("beforeunload", leave);
    return () => {
      window.removeEventListener("online", go);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("beforeunload", leave);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [flush]);

  const handIn = useCallback(
    async (late: boolean): Promise<string | null> => {
      if (over.current) return null;
      setHanding(true);
      const r = await submitQuiz(db, attempt.attempt_id, whole ? latest.current : unsaved.current);
      setHanding(false);
      if (r.error !== null) return r.error;
      finish(late);
      return null;
    },
    [db, attempt.attempt_id, finish, whole],
  );
  const trying = useRef(0);
  useEffect(() => {
    if (deadline === null) return;
    const t = setInterval(() => {
      const s = (deadline - (Date.now() + ahead.current)) / 1000;
      setLeft(s);
      // Within the database's 15 seconds of grace; again every 5 seconds without a connection.
      if (s <= 0 && !over.current && Date.now() - trying.current > 5000) {
        trying.current = Date.now();
        setAsking(false);
        void handIn(true).then((e) => e && setError(`The time is over. ${e}`));
      }
    }, 500);
    return () => clearInterval(t);
  }, [deadline, handIn]);

  const mark = (id: string) => {
    const next = flagged.includes(id) ? flagged.filter((x) => x !== id) : [...flagged, id];
    setFlagged(next);
    void flagQuestions(db, attempt.attempt_id, next);
  };
  return { answers, answer, flagged, mark, saved, refused, flush, left, timeUp: left !== null && left <= 0, ahead, asking, setAsking, error, handing, handIn };
}
