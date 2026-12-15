import { describe, expect, it } from "vitest";
import { ALL_STEPS, stepIndex } from "@/lib/lab/fab/flow";
import { checkQuestion } from "@/lib/learn/validate";
import { MFG_PROCESSES } from "@/lib/knowledge/manufacturing";
import { FAB_LESSON_FORWARDS } from "@/lib/removed/labs-and-projects";
import { FAB_MODULES, fabModule } from "./fabModules";

describe("manufacturing lessons", () => {
  it("are the fourteen lessons of the brief, in order", () => {
    expect(FAB_MODULES.map((m) => m.title)).toEqual([
      "Silicon purification",
      "Crystal growth",
      "Wafer slicing",
      "Wafer polishing",
      "Oxidation",
      "Photolithography",
      "Etching",
      "Deposition",
      "Ion implantation",
      "Doping",
      "Chemical mechanical planarization",
      "Metallization",
      "Inspection",
      "Wafer testing",
    ]);
    expect(FAB_MODULES.map((m) => m.n)).toEqual(FAB_MODULES.map((_, i) => i + 1));
    expect(new Set(FAB_MODULES.map((m) => m.id)).size).toBe(14);
  });

  it("together cover every step of the example flow exactly once, in flow order", () => {
    const steps = FAB_MODULES.flatMap((m) => m.steps);
    expect(steps).toEqual(ALL_STEPS.map((s) => s.step.id));
    for (const m of FAB_MODULES) for (const id of m.steps) expect(stepIndex(id), id).toBeGreaterThanOrEqual(0);
  });

  it("have everything the brief asks for", () => {
    for (const m of FAB_MODULES) {
      for (const k of ["purpose", "beginner", "engineering", "variation"] as const) expect(m[k].length, `${m.id}.${k}`).toBeGreaterThan(40);
      expect(m.materials.length, m.id).toBeGreaterThan(0);
      expect(m.equipment.length, m.id).toBeGreaterThan(0);
      for (const id of m.steps) {
        const s = ALL_STEPS[stepIndex(id)].step;
        expect(s.beginner && s.engineering && s.change, id).toBeTruthy();
      }
    }
  });

  it("each end with a valid knowledge check of at least three questions", () => {
    for (const m of FAB_MODULES) {
      expect(m.quiz.id).toBe(`fab-${m.id}`);
      expect(m.quiz.id).toMatch(/^[A-Za-z0-9_:/.-]{1,200}$/); // accepted by the learning_activity resource key check
      expect(m.quiz.questions.length).toBeGreaterThanOrEqual(3);
      for (const q of m.quiz.questions) expect(checkQuestion(q, `${m.id} ${q.id}`)).toEqual([]);
    }
    expect(fabModule("photolithography")!.quiz.questions[0].prompt).toBe("What is the purpose of photoresist?");
  });

  it("each old lesson page forwards to a real step of the manufacturing explorer (lab lessons removed 2026-12-15)", () => {
    expect(Object.keys(FAB_LESSON_FORWARDS).sort()).toEqual(FAB_MODULES.map((m) => m.id).sort());
    for (const step of Object.values(FAB_LESSON_FORWARDS)) expect(MFG_PROCESSES.some((p) => p.slug === step), step).toBe(true);
  });
});
