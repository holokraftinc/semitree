import { describe, expect, it, vi } from "vitest";
import type { QuizAttempt } from "@/lib/learn/quiz";
import { anonymousRecorder } from "@/lib/learn/recorder";
import { QUIZ_EVENT, QUIZ_STORE_KEY, localQuizAttempts, recordLocally, withLocalRecord } from "./quizRecords";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const attempt = (n: number): QuizAttempt => ({ quizId: "fab-oxidation", answers: [{ questionId: "q1", response: { kind: "mcq", choice: 1 }, correct: true }], score: n, total: 3, finishedAt: "2026-12-05T12:00:00.000Z" });

describe("lab quiz records", () => {
  it("keeps attempts in storage and announces each one", () => {
    const store = memory();
    const target = new EventTarget();
    const seen: unknown[] = [];
    target.addEventListener(QUIZ_EVENT, (e) => seen.push((e as CustomEvent).detail));
    recordLocally(attempt(1), store, target);
    recordLocally(attempt(2), store, target);
    expect(localQuizAttempts(store).map((a) => a.score)).toEqual([1, 2]);
    expect(seen).toHaveLength(2);
    expect(store.m.has(QUIZ_STORE_KEY)).toBe(true);
  });
  it("ignores corrupt storage", () => {
    const store = memory();
    store.setItem(QUIZ_STORE_KEY, "{oops");
    expect(localQuizAttempts(store)).toEqual([]);
    store.setItem(QUIZ_STORE_KEY, JSON.stringify([{ nope: 1 }, attempt(3)]));
    expect(localQuizAttempts(store).map((a) => a.score)).toEqual([3]);
  });
  it("records locally and still passes the attempt to the site recorder", async () => {
    const record = vi.fn();
    const inner = { canSave: true, saveAttempt: vi.fn(async () => ({ saved: true, note: "Saved." })) };
    const r = withLocalRecord(inner, record);
    expect(await r.saveAttempt(attempt(2))).toEqual({ saved: true, note: "Saved." });
    expect(record).toHaveBeenCalledOnce();
    expect(inner.saveAttempt).toHaveBeenCalledOnce();
  });
  it("tells an anonymous visitor the result is kept in this browser", async () => {
    const r = withLocalRecord(anonymousRecorder, () => {});
    const o = await r.saveAttempt(attempt(1));
    expect(o.saved).toBe(false);
    expect(o.note).toMatch(/kept in this browser/);
    expect(r.requestSave).toBeUndefined();
  });
});
