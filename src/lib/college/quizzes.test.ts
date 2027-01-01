import { describe, expect, it } from "vitest";
import { answerWords, checkQuestion, checkQuiz, clock, isAnswered, readLines, shownQuizStatus, standing, totalMarks, verdict, type QuestionInput, type QuizInput } from "./quizzes";

const q = (v: Partial<QuestionInput>): QuestionInput => ({ kind: "mcq", prompt: "Which?", body: {}, key: {}, subject: "other", topic: "", difficulty: "", tags: [], default_marks: 1, negative_marks: 0, status: "active", image_path: null, image_alt: "", ...v });
const fields = (v: Partial<QuestionInput>) => checkQuestion(q(v)).map((p) => p.field);

describe("questions", () => {
  it("accepts a complete one of every type", () => {
    for (const v of [
      { kind: "mcq", body: { options: ["a", "b"] }, key: { answer: 0 } },
      { kind: "multi", body: { options: ["a", "b"] }, key: { answer: [0, 1] } },
      { kind: "true-false", key: { answer: false } },
      { kind: "blanks", key: { answer: [["x"]] } },
      { kind: "calculation", key: { answer: 0, tolerance: 0.5 } },
      { kind: "text" },
      { kind: "output", body: { code: "x" }, key: { answer: "1" } },
      { kind: "error-line", body: { code: "a\nb" }, key: { answer: [2] } },
      { kind: "code" },
      { kind: "testbench" },
    ] as Array<Partial<QuestionInput>>)
      expect(fields(v), v.kind).toEqual([]);
  });
  it("says what is missing", () => {
    expect(fields({ body: { options: ["a", ""] }, key: { answer: 0 } })).toEqual(["options"]);
    expect(fields({ body: { options: ["a", "a "] }, key: { answer: 0 } })).toEqual(["options"]);
    expect(fields({ body: { options: ["a", "b"] } })).toEqual(["options"]);
    expect(fields({ kind: "error-line", body: { code: "a" }, key: { answer: [2] } })).toEqual(["answer"]);
    expect(fields({ kind: "true-false", key: { answer: true }, negative_marks: 2 })).toEqual(["negative_marks"]);
    expect(fields({ kind: "true-false", key: { answer: true }, image_path: "x" })).toEqual(["image_alt"]);
    expect(fields({ status: "draft" })).toEqual([]);
  });
  it("reads line numbers", () => expect(readLines(" 2, 5;5 ")).toEqual([2, 5]));
});

const quiz = (v: Partial<QuizInput>): QuizInput => ({
  title: "Quiz", description: "", instructions: "", section_id: null, opens_at: null, closes_at: null, duration_minutes: null, max_attempts: 1, passing_marks: null, shuffle_questions: false, shuffle_options: false, negative_marking: false,
  release_mode: "manual", release_at: null, release_level: "score", status: "published", items: [{ question_id: "1", marks: 2, negative_marks: 0, position: 1 }], pools: [], ...v,
});
const pool = { bank_id: "b", pick: 3, marks: 1.5, negative_marks: 0, position: 2, subject: "", topic: "", difficulty: "", kind: "", tag: "" };
describe("quizzes", () => {
  const now = Date.parse("2027-01-10T00:00:00Z");
  const bad = (v: Partial<QuizInput>) => checkQuiz(quiz(v), now).map((p) => p.field);
  it("checks before publishing, and lets a draft be unfinished", () => {
    expect(bad({})).toEqual([]);
    expect(bad({ items: [] })).toEqual(["questions"]);
    expect(bad({ items: [], status: "draft" })).toEqual([]);
    expect(bad({ closes_at: "2027-01-09T00:00:00Z" })).toEqual(["closes_at"]);
    expect(bad({ opens_at: "2027-01-12T00:00:00Z", closes_at: "2027-01-11T00:00:00Z" })).toEqual(["closes_at"]);
    expect(bad({ release_mode: "after_close" })).toEqual(["closes_at"]);
    expect(bad({ release_mode: "on_date", closes_at: "2027-01-12T00:00:00Z", release_at: "2027-01-11T00:00:00Z" })).toEqual(["release_at"]);
    expect(bad({ passing_marks: 3 })).toEqual(["passing_marks"]);
    expect(bad({ passing_marks: 3, pools: [pool] })).toEqual([]);
    expect(bad({ duration_minutes: 0.5 })).toEqual(["duration"]);
  });
  it("adds up fixed and drawn questions", () => expect(totalMarks([{ marks: 0.1 }, { marks: 0.2 }], [pool])).toBe(4.8));
  it("puts the clock into the status", () => {
    const s = (status: string, opens_at: string | null, closes_at: string | null) => shownQuizStatus({ status, opens_at, closes_at }, now);
    expect([s("draft", null, null), s("scheduled", "2027-01-11T00:00:00Z", null), s("scheduled", "2027-01-09T00:00:00Z", null), s("published", null, "2027-01-09T00:00:00Z"), s("closed", null, null)]).toEqual(["draft", "scheduled", "open", "over", "closed"]);
  });
  it("knows what a student can do next", () => {
    const one = { id: "", number: 1, started_at: "", submitted_at: null, score: null };
    expect(standing({ open: false, upcoming: false, max_attempts: 1, attempts: [{ ...one, status: "in_progress" }] })).toBe("continue");
    expect(standing({ open: true, upcoming: false, max_attempts: 2, attempts: [{ ...one, status: "submitted" }] })).toBe("start");
    expect(standing({ open: true, upcoming: false, max_attempts: 1, attempts: [{ ...one, status: "submitted" }] })).toBe("used");
    expect(standing({ open: false, upcoming: true, max_attempts: 1, attempts: [] })).toBe("upcoming");
    expect(standing({ open: false, upcoming: false, max_attempts: 1, attempts: [] })).toBe("closed");
  });
});

describe("answers", () => {
  it("knows an answer from none, as the database does", () => {
    expect([0, false, "x", [0], ["", "a"]].every(isAnswered)).toBe(true);
    expect([null, undefined, " \n", [], ["", " "], {}].some(isAnswered)).toBe(false);
  });
  it("says them in words", () => {
    const o = { options: ["AND", "OR", "XOR"] };
    expect(answerWords({ kind: "mcq", body: o }, 2)).toBe("XOR");
    expect(answerWords({ kind: "multi", body: o }, [0, 1])).toBe("AND, OR");
    expect(answerWords({ kind: "blanks", body: {} }, [["a", "b"], ["c"]], true)).toBe("1: a or b, 2: c");
    expect(answerWords({ kind: "blanks", body: {} }, ["a", ""])).toBe("1: a, 2: empty");
    expect(answerWords({ kind: "calculation", body: { unit: "ns" } }, 20)).toBe("20 ns");
    expect(answerWords({ kind: "error-line", body: {} }, [2, 3], true)).toBe("Line 2 or 3");
    expect(answerWords({ kind: "true-false", body: {} }, null)).toBe("No answer");
  });
  it("shows the clock", () => expect([clock(598.9), clock(3725), clock(-3)]).toEqual(["9:58", "1:02:05", "0:00"]));
  it("judges a marked question", () => {
    const v = (answered: boolean, awarded: number | null) => verdict({ answered, awarded, marks: 2 });
    expect([v(false, 0), v(true, null), v(true, 2), v(true, 1), v(true, -0.5)]).toEqual(["empty", "waiting", "right", "partly", "wrong"]);
  });
});
