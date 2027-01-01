import { describe, expect, it } from "vitest";
import { checkExam, eventText, shareMarks, unusual, warningAt, type ExamInput } from "./exams";
import { standing } from "./quizzes";

const now = Date.parse("2027-01-01T10:00:00Z");
const P = "00000000-0000-4000-8000-000000000001";
const item = { question_id: "q", marks: 4, negative_marks: 0, position: 1, part_id: P };
const exam = (v: Partial<ExamInput> = {}): ExamInput => ({
  kind: "exam",
  title: "Mid term",
  description: "",
  instructions: "",
  exam_type: "theory",
  section_id: null,
  section_ids: null,
  opens_at: "2027-01-02T10:00:00Z",
  closes_at: "2027-01-02T12:00:00Z",
  duration_minutes: 60,
  late_start_minutes: null,
  max_attempts: 1,
  passing_marks: null,
  shuffle_questions: true,
  shuffle_options: true,
  negative_marking: false,
  release_mode: "manual",
  release_at: null,
  release_level: "score",
  status: "published",
  parts: [{ id: P, position: 0, title: "Section A", instructions: "", minutes: null, marks: null, marking: "automatic" }],
  items: [item],
  pools: [],
  tasks: [],
  ...v,
});
const says = (v: Partial<ExamInput>, tasks: Parameters<typeof checkExam>[1] = []) => checkExam(exam(v), tasks, now).map((p) => p.text).join(" ");
const part = (v: object) => ({ parts: [{ ...exam().parts![0], ...v }] });

describe("checkExam", () => {
  it("has nothing against a complete examination", () => expect(says({})).toBe(""));
  it("lets a draft be unfinished", () => expect(says({ status: "draft", opens_at: null, closes_at: null, duration_minutes: null, items: [] })).toBe(""));
  it("wants start, end and duration before publishing", () => expect(says({ opens_at: null, closes_at: null, duration_minutes: null })).toMatch(/start.*end.*duration/i));
  it("sees an end that comes before the duration is over", () => expect(says({ duration_minutes: 180 })).toContain("shorter than the duration"));
  it("compares the marks of a section with its questions", () => {
    expect(says(part({ marks: 10 }))).toContain("should have 10 marks, and its questions add up to 4");
    expect(says({ ...part({ marks: 10 }), exam_type: "combined" }, [{ part_id: P, max_marks: 6 }])).toBe("");
  });
  it("wants something in every section, and no more time for one than for all", () => {
    expect(says({ items: [] })).toContain("Section A has no questions yet");
    expect(says(part({ minutes: 90 }))).toContain("more time than the whole");
  });
  it("keeps the types apart", () => {
    expect(says({ exam_type: "practical" }, [{ part_id: P, max_marks: 1 }])).toContain("coding tasks only");
    expect(says({}, [{ part_id: P, max_marks: 1 }])).toContain("practical or a combined");
  });
  it("counts coding tasks in the total for passing", () => {
    expect(says({ exam_type: "combined", passing_marks: 9 }, [{ part_id: P, max_marks: 5 }])).toBe("");
    expect(says({ exam_type: "combined", passing_marks: 10 }, [{ part_id: P, max_marks: 5 }])).toContain("total of 9");
  });
  it("says examination where a quiz says quiz", () => expect(says({ closes_at: "2026-12-01T10:00:00Z", opens_at: null })).toContain("take this examination"));
});

describe("shareMarks", () => {
  it("shares out evenly, with the remainder on the first question", () => {
    expect(shareMarks(10, 4, [])).toEqual({ chosen: [2.5, 2.5, 2.5, 2.5], picks: [] });
    expect(shareMarks(10, 3, [])).toEqual({ chosen: [3.34, 3.33, 3.33], picks: [] });
    expect(shareMarks(10, 1, [4])).toEqual({ chosen: [2], picks: [2] });
  });
  it("leaves the marks of coding tasks alone", () => expect(shareMarks(20, 2, [], 10)).toEqual({ chosen: [5, 5], picks: [] }));
  it("says when it can't", () => {
    expect(shareMarks(10, 0, [3])).toBeNull();
    expect(shareMarks(10, 0, [])).toBeNull();
    expect(shareMarks(10, 2, [], 10)).toBeNull();
  });
});

describe("the clock", () => {
  it("warns 10, 5 and 1 minutes before the end", () => expect([3600, 600, 299, 59, 0].map((s) => warningAt(s, 3600))).toEqual([null, 10, 5, 1, null]));
  it("doesn't warn from the start of a short time", () => {
    expect(warningAt(300, 300)).toBeNull();
    expect(warningAt(50, 300)).toBe(1);
  });
  it("doesn't offer a first start after the latest one", () => {
    const q = { open: true, upcoming: false, attempts: [] as never[], max_attempts: 2, late_until: "2027-01-01T09:00:00Z" };
    expect(standing(q, now)).toBe("closed");
    expect(standing({ ...q, late_until: null }, now)).toBe("start");
    expect(standing({ ...q, attempts: [{ id: "a", number: 1, status: "submitted", started_at: "", submitted_at: "", score: null }] }, now)).toBe("start");
  });
});

describe("what happened", () => {
  it("lists only what a teacher may want to look into", () => {
    expect(unusual({ events: { started: 1, resumed: 3, submitted: 1, code_opened: 1, evaluation_failed: 1 }, away: 0 })).toEqual([]);
    expect(unusual({ events: { left: 2, paste: 1, other_device: 1 }, away: 130 })).toEqual(["Used another browser", "Left the page 2 times, 2 min", "Pasted 1 time"]);
  });
  it("marks what only the browser says", () => {
    expect(eventText({ at: "", kind: "left", detail: { seconds: 40 } })).toEqual({ text: "Was away from the page for 40 s", noticed: true, odd: true });
    expect(eventText({ at: "", kind: "time_up", detail: {} }).noticed).toBe(false);
  });
});
