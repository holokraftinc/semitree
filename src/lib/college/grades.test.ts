import { describe, expect, it } from "vitest";
import {
  cellForFile,
  collegeSheets,
  doneOf,
  EXAMPLE_GRADES,
  feedbackPlace,
  fileName,
  fileOf,
  gradebookSheets,
  historyText,
  rulesForm,
  rulesPayload,
  rulesProblems,
  share,
  supportReasons,
  waitsFor,
  weightSum,
  type Column,
  type Gradebook,
  type HistoryLine,
  type MyItem,
  type Result,
  type Row,
  type Rules,
} from "./grades";
import { activityText, notificationHref, notificationText } from "./text";

const rules: Rules = { method: "weighted", total_marks: 200, weights: { assignment: 40, quiz: 20, exam: 0, practical: 0, internal: 40 }, passing_marks: 80, boundaries: [{ grade: "A", from: 50 }, { grade: "F", from: 0 }], bonus_max: 2, missing_zero: true };
const form = rulesForm(rules);

describe("grading rules", () => {
  it("come back from the form unchanged", () => {
    expect(rulesProblems(form)).toEqual({});
    expect(rulesPayload(form)).toEqual(rules);
  });
  it("says what is wrong, field by field", () => {
    expect(weightSum({ ...form, weights: { ...form.weights, quiz: "20.5" } })).toBe(100.5);
    expect(rulesProblems({ ...form, weights: { ...form.weights, quiz: "10" } }).weights).toMatch(/add up to 90/);
    expect(rulesProblems({ ...form, method: "points", weights: { ...form.weights, quiz: "10" } })).toEqual({});
    expect(rulesProblems({ ...form, total: "" }).total).toBeTruthy();
    expect(rulesProblems({ ...form, pass: "201" }).pass).toBeTruthy();
    expect(rulesProblems({ ...form, bonus: "-1" }).bonus).toBeTruthy();
    expect(rulesProblems({ ...form, boundaries: [{ grade: "A", from: "50" }] }).boundaries).toMatch(/start at 0/);
    expect(rulesProblems({ ...form, boundaries: [{ grade: "A", from: "0" }, { grade: "a ", from: "5" }] }).boundaries).toMatch(/same name/);
    expect(rulesProblems({ ...form, boundaries: [{ grade: "", from: "0" }] }).boundaries).toMatch(/needs a name/);
    expect(rulesProblems({ ...form, boundaries: EXAMPLE_GRADES })).toEqual({});
  });
});

const col = (id: string, title: string, more: Partial<Column> = {}): Column => ({ id, title, max: 20, weight: 1, category: "assignment", chosen: null, own: false, kind: "assignment", activity_id: "a", section_id: null, section: null, released: true, release_at: null, due: null, can_edit: true, can_release: true, ...more });
const result: Result = { revision: 1, total: 150, total_marks: 200, percent: 75, grade: "A", passed: true, approved_at: "2027-01-01T00:00:00Z", released_at: null, reason: null, categories: null, bonus: 0, weighted: true, passing_marks: 80 };
const row = (more: Partial<Row>): Row => ({
  ...{ id: "1", name: "Asha", roll_number: "E1", section: "A", section_id: "s", status: "active", result: null, visible: null, outdated: false, can_approve: true, cells: {} },
  ...{ marks: 16, max: 20, base: 80, bonus: 0, total: 160, total_marks: 200, percent: 80, grade: "A", passed: true, categories: { assignment: { marks: 16, max: 20, percent: 80, items: 1, counted: 1, weight: 40, weighted: 32 } }, coding: null, by_hand: 16, pending: 0, missing: 0, open: 0, returned: 0, unreleased: 0, empty: [], complete: true },
  ...more,
});
const book: Gradebook = { course: { id: "c", code: "EC1", title: "Digital" }, now: "2027-01-01T00:00:00Z", rules, items: [col("x", "Counter"), col("y", "Quiz", { kind: "quiz", category: "quiz", max: 5, released: false })], can_rules: true, can_columns: [], can_add: true, total: 2, rows: [] };

describe("files", () => {
  it("never show marks that don't count yet as a bare number", () => {
    expect(cellForFile({ m: 7, s: "final" })).toBe(7);
    expect(cellForFile({ m: 7, s: "final", new: true })).toBe("7 (new version waits)");
    expect(cellForFile({ m: 7, s: "pending" })).toBe("7 (pending)");
    expect(cellForFile({ s: "pending" })).toBe("pending");
    expect(cellForFile({ s: "missing" })).toBe("missing");
    expect(cellForFile(undefined)).toBe("");
  });
  it("say what isn't released, what waits, and the state of each result", () => {
    const [sheet, about] = gradebookSheets({
      ...book,
      rows: [
        row({ cells: { x: { m: 16, s: "final" }, y: { m: 2, s: "pending" } }, pending: 1, complete: false }),
        row({ name: "=HYPERLINK(1)", result }),
        row({ result: { ...result, released_at: "2027-01-02T00:00:00Z" } }),
        row({ result, visible: result }),
      ],
    });
    const [head, ...rows] = sheet.rows as string[][];
    const of = (i: number, name: string) => rows[i][head.indexOf(name)];
    expect(rows.every((r) => r.length === head.length)).toBe(true);
    expect(head).toContain("Quiz (of 5, NOT RELEASED)");
    expect(head).toContain("Counter (of 20)");
    expect(of(0, "Quiz (of 5, NOT RELEASED)")).toBe("2 (pending)");
    expect(of(0, "State")).toBe("INCOMPLETE");
    expect(of(0, "Assignments, raw marks")).toBe(16);
    expect(of(0, "Assignments, weighted (of 40)")).toBe(32);
    expect(of(0, "Total so far (of 200)")).toBe(160);
    expect(rows.map((_, i) => of(i, "Final result"))).toEqual(["not approved", "approved, not released", "released", "correction approved, not released"]);
    expect(about.rows).toContainEqual(["Pass mark", 80]);
    // Spreadsheets run text that starts with =.
    expect(fileOf([sheet], "csv")).toContain("'=HYPERLINK(1)");
  });
  it("of a college have a state for every result", () => {
    const [results] = collegeSheets({ courses: [], results: [{ course: "EC1", title: "D", name: "Asha", roll_number: "E1", section: null, result }, { course: "EC1", title: "D", name: null, roll_number: "E2", section: null, result: null }] });
    expect(results.rows.slice(1).map((r) => r.at(-1))).toEqual(["approved, not released", "not approved"]);
  });
  it("have a safe name", () => {
    expect(fileName("EC301 / गणित: gradebook", "xlsx", new Date("2027-01-01T10:00:00Z"))).toMatch(/^EC301-.*-gradebook-2027-01-01\.xlsx$/);
    expect(fileName("///", "csv", new Date("2027-01-01T10:00:00Z"))).toBe("marks-2027-01-01.csv");
  });
});

describe("words", () => {
  const line = (more: Partial<HistoryLine>): HistoryLine => ({ id: 1, at: "", action: "update", entity: "grade_entries", old: null, new: null, reason: null, student: null, roll_number: null, item: null, max: null, question: null, question_max: null, actor: null, ...more });
  it("of the history name the old and the new marks", () => {
    expect(historyText(line({ old: { marks: 8, status: "final", source: "teacher" }, new: { marks: 9, status: "final", source: "teacher" } }))).toBe("8 → 9");
    expect(historyText(line({ old: { marks: 8, source: "automatic" }, new: { marks: 9, source: "teacher" } }))).toBe("8 → 9, replaced the automatic marks");
    expect(historyText(line({ action: "insert", new: { marks: 3, status: "provisional", source: "automatic" } }))).toBe("Marked automatically: 3 (not final)");
    expect(historyText(line({ entity: "course_results", action: "insert", new: { revision: 2, total: 150, total_marks: 200, grade: "A" } }))).toBe("Corrected final result approved: 150 of 200, A");
    expect(historyText(line({ entity: "grade_items", new: { released_at: "x" } }))).toBe("Marks released");
  });
  it("say why a result waits and why somebody may need support", () => {
    expect(waitsFor(row({}))).toBe("");
    expect(waitsFor(row({ pending: 2, open: 1, empty: ["quiz"] }))).toBe('2 pieces of work to mark, 1 piece of work still open, no work of the kind "Quiz", which has a share');
    expect(supportReasons({ id: "", name: "", roll_number: null, section: null, percent: 20, missing: 2, low: 0, nothing: false }, 40)).toEqual(["20% so far", "2 missing"]);
  });
  it("count what a student has done", () => {
    const i = (state: MyItem["state"], kind: MyItem["kind"] = "assignment") => ({ state, kind }) as MyItem;
    expect(doneOf([i("final"), i("pending"), i("returned"), i("missing"), i("open"), i("excused"), i("final", "quiz")], "assignment")).toEqual({ done: 3, all: 5 });
    expect(share(0, 0)).toBeNull();
    expect(share(2, 3)).toBe(67);
    expect(feedbackPlace({ file: "a.v", line: 3 })).toBe("a.v, line 3");
  });
  it("tell a student about the final result, and lead there", () => {
    const n = { kind: "result_released", data: { course: "Digital", course_id: "c1" } };
    expect(notificationText(n)).toBe("Your final result in Digital is out.");
    expect(notificationText({ ...n, data: { ...n.data, corrected: true } })).toMatch(/was corrected/);
    expect(notificationHref(n)).toContain("c1");
  });
  it("name what happened in the activity list", () => {
    const a = (entity: string, action: string, now: Record<string, unknown>) => activityText({ id: 1, at: "", actor: "Ravi", about: "Asha", entity, action, detail: { new: now } } as never);
    expect(a("grade_entries", "update", { source: "teacher", marks: 2 })).toBe("Ravi changed marks of Asha");
    expect(a("grade_entries", "update", { reviewed: true })).toBe("Ravi reviewed the work of Asha");
    expect(a("course_results", "insert", { revision: 2 })).toBe("Ravi approved a corrected final result of Asha");
    expect(a("course_results", "update", { released_at: "x" })).toBe("Ravi released the final result of Asha");
    expect(a("grade_export", "insert", {})).toBe("Ravi exported marks of Asha");
  });
});
