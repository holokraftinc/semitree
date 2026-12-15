import { describe, expect, it } from "vitest";
import { KINDS, OPPORTUNITIES, opportunitiesOfKind, stateOf } from "./student";
import { resolveLesson } from "@/lib/learn/curriculum";

describe("student opportunities", () => {
  it("has a section for every kind in the brief", () => {
    expect(KINDS.map((k) => k.id)).toEqual(["internship", "workshop", "hackathon", "event", "training", "research"]);
    for (const k of KINDS) expect(opportunitiesOfKind(k.id).length).toBeGreaterThan(0);
  });
  it("keeps verified items sourced and examples source-free", () => {
    for (const o of OPPORTUNITIES) {
      if (o.verified) {
        expect(o.source?.url, o.id).toMatch(/^https:\/\//);
        expect(o.lastVerified, o.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      } else {
        expect(o.source, o.id).toBeUndefined();
        expect(o.deadline ?? o.opens ?? o.starts, o.id).toBeUndefined();
        expect(o.organiser).toBe("Not a real listing");
      }
    }
  });
  it("lists no internship as verified, since none has been confirmed", () => {
    expect(opportunitiesOfKind("internship").every((o) => !o.verified)).toBe(true);
  });
  it("states no money amounts", () => {
    expect(JSON.stringify(OPPORTUNITIES)).not.toMatch(/₹|\bLPA\b|stipend|salary/i);
  });
  it("links examples only to projects that exist", () => {
    // "Practise" links go to lessons (the Projects section was removed on 2026-12-15).
    for (const o of OPPORTUNITIES) {
      if (!o.practise) continue;
      const slug = o.practise.href.replace(/^\/semiconductors\/learn\//, "").replace(/\/$/, "");
      expect(resolveLesson(`semi:${slug}`) ?? resolveLesson(`learn:${slug}`), o.id).toBeTruthy();
    }
  });
  it("works out open, closed and ended from the dates", () => {
    const h = OPPORTUNITIES.find((o) => o.id === "semicon-india-hackathon-2026")!;
    expect(stateOf(h, Date.parse("2026-08-01T00:00:00+05:30"))).toBe("open");
    expect(stateOf(h, Date.parse("2026-12-06T00:00:00+05:30"))).toBe("closed");
    expect(stateOf(h, Date.parse("2026-07-01T00:00:00+05:30"))).toBe("upcoming");
    const e = OPPORTUNITIES.find((o) => o.id === "semicon-india-2026")!;
    expect(stateOf(e, Date.parse("2026-09-18T12:00:00+05:30"))).toBe("ongoing");
    expect(stateOf(e, Date.parse("2026-12-06T00:00:00+05:30"))).toBe("ended");
    expect(stateOf(OPPORTUNITIES.find((o) => o.kind === "internship")!)).toBe("example");
  });
});
