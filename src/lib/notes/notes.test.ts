import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, plainText, safeHref } from "./markdown";
import { groupNotes, noteHeading, noteScope, notesForModel, viewNotes, type NoteRow } from "./notes";

describe("note Markdown", () => {
  it("parses headings, lists, quotes, code and paragraphs", () => {
    const b = parseMarkdown("# Gate\n\nThe **gate** wraps the *fin*.\n\n- one\n- two\n\n1. first\n2. second\n\n> quoted\n\n```\nVth = 0.3 V\n```");
    expect(b.map((x) => x.t)).toEqual(["h", "p", "ul", "ol", "quote", "code"]);
    expect(b[5]).toEqual({ t: "code", v: "Vth = 0.3 V" });
  });
  it("never produces HTML, and keeps only safe links", () => {
    expect(parseInline("<script>alert(1)</script>")).toEqual([{ t: "text", v: "<script>alert(1)</script>" }]);
    expect(parseInline("[x](javascript:alert)")).toEqual([{ t: "text", v: "x" }]);
    expect(parseInline("[x](javascript:alert(1))").some((i) => i.t === "link")).toBe(false);
    expect(parseInline("[lesson](/semiconductors/learn/finfet/)")[0]).toMatchObject({ t: "link", href: "/semiconductors/learn/finfet/" });
    expect(safeHref("//evil.example")).toBeNull();
    expect(safeHref("https://example.org/a")).toBe("https://example.org/a");
  });
  it("leaves snake_case alone", () => {
    expect(parseInline("gate_metal_work")).toEqual([{ t: "text", v: "gate_metal_work" }]);
  });
  it("gives plain text for search and previews", () => {
    expect(plainText("## Fins\n\n**Tall** fins, `3 nm`")).toBe("Fins Tall fins, 3 nm");
  });
});

const n = (over: Partial<NoteRow>): NoteRow => ({
  id: "x",
  title: null,
  content: "text",
  is_pinned: false,
  model_id: null,
  level_id: null,
  component_id: null,
  exploration_id: null,
  learning_module_id: null,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
  revision: 1,
  ...over,
});

describe("note lists", () => {
  const now = new Date("2026-11-30T12:00:00Z");
  const notes = [
    n({ id: "chip", model_id: "processor-package", content: "Heat goes up", updated_at: "2026-11-29T00:00:00Z" }),
    n({ id: "part", model_id: "finfet", component_id: "gate", title: "Gate", content: "Wraps three sides", is_pinned: true }),
    n({ id: "lesson", learning_module_id: "learn:finfet", content: "Revise before the quiz", updated_at: "2026-11-28T00:00:00Z" }),
    n({ id: "part2", model_id: "finfet", component_id: "fins", content: "Tall and thin", updated_at: "2026-11-30T00:00:00Z" }),
  ];
  it("knows what a note is attached to", () => {
    expect(notes.map(noteScope)).toEqual(["chip", "component", "lesson", "component"]);
  });
  it("shows pinned first, then newest", () => {
    expect(viewNotes(notes, "all", "", now).map((x) => x.id)).toEqual(["part", "part2", "chip", "lesson"]);
  });
  it("has views for pinned, recent, components, chips and lessons", () => {
    expect(viewNotes(notes, "pinned", "", now).map((x) => x.id)).toEqual(["part"]);
    expect(viewNotes(notes, "recent", "", now).map((x) => x.id)).toEqual(["part2", "chip", "lesson"]);
    expect(viewNotes(notes, "component", "", now).map((x) => x.id)).toEqual(["part", "part2"]);
    expect(viewNotes(notes, "module", "", now).map((x) => x.id)).toEqual(["lesson"]);
  });
  it("searches titles and text", () => {
    expect(viewNotes(notes, "all", "three SIDES", now).map((x) => x.id)).toEqual(["part"]);
    expect(viewNotes(notes, "all", "quiz", now).map((x) => x.id)).toEqual(["lesson"]);
  });
  it("groups by chip and by component", () => {
    const byChip = groupNotes(viewNotes(notes, "chip", "", now), "chip")!;
    expect(byChip.map((g) => [g.key, g.notes.length])).toEqual([["finfet", 2], ["processor-package", 1]]);
    const byPart = groupNotes(viewNotes(notes, "component", "", now), "component")!;
    expect(byPart.map((g) => g.key)).toEqual(["finfet/gate", "finfet/fins"]);
    expect(groupNotes(notes, "all")).toBeNull();
  });
  it("picks the notes for the model open in the explorer", () => {
    expect(notesForModel(notes, "finfet").map((x) => x.id)).toEqual(["part", "part2"]);
  });
  it("uses the first words when a note has no title", () => {
    expect(noteHeading(n({ content: "**Bold** start of a long note" }), 12)).toBe("Bold start…");
    expect(noteHeading(n({ title: "Mine", content: "x" }))).toBe("Mine");
  });
});
