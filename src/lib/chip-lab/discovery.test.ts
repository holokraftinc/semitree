import { afterEach, describe, expect, it, vi } from "vitest";
import { track } from "@/lib/analytics";
import { STRUCTURED_LESSONS } from "@/lib/learn/curriculum";
import { SEMI_LESSONS } from "@/lib/knowledge/semi-lessons";
import { CHIP_LAB_LESSONS } from "@/components/chip-lab/ChipLabCta";
import { isFirstVisit, takeChipLabSignIn } from "./discovery";

describe("sign-ins started from Chip Lab", () => {
  const at = 1_000_000_000;
  it("are matched for half an hour, by a known method only", () => {
    const raw = JSON.stringify({ method: "google", at });
    expect(takeChipLabSignIn(raw, at + 60_000)).toBe("google");
    expect(takeChipLabSignIn(raw, at + 31 * 60_000)).toBeNull();
    expect(takeChipLabSignIn(raw, at - 1)).toBeNull();
    expect(takeChipLabSignIn(JSON.stringify({ method: "someone@example.test", at }), at)).toBeNull();
    for (const bad of [null, "", "{", "null", "{}"]) expect(takeChipLabSignIn(bad, at)).toBeNull();
  });

  it("the first visit is the one where the database set both times together", () => {
    expect(isFirstVisit({ created_at: "2026-12-23T05:00:00+00:00", last_seen_at: "2026-12-23T05:00:00+00:00" })).toBe(true);
    expect(isFirstVisit({ created_at: "2026-12-23T05:00:00+00:00", last_seen_at: "2026-12-23T06:00:00+00:00" })).toBe(false);
  });
});

describe("analytics", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends Chip Lab events to Google without the address's query, waits until it has loaded, and sends nothing else", () => {
    const sent: unknown[][] = [];
    const w = Object.assign(new EventTarget(), { location: { origin: "https://semitree.in", pathname: "/chip-lab/design/", search: "?id=secret" } }) as unknown as Window & { gtag?: (...a: unknown[]) => void };
    vi.stubGlobal("window", w);
    track("chip_lab_overview_viewed", {});
    track("search_performed", { query: "finfet", results: 2 });
    expect(sent).toEqual([]);
    w.gtag = (...a) => sent.push(a);
    w.dispatchEvent(new Event("semitree:analytics-ready"));
    track("chip_lab_nav_clicked", { placement: "footer" });
    const page_location = "https://semitree.in/chip-lab/design/";
    expect(sent).toEqual([
      ["event", "chip_lab_overview_viewed", { page_location }],
      ["event", "chip_lab_nav_clicked", { placement: "footer", page_location }],
    ]);
  });
});

describe("lessons that point to Chip Lab", () => {
  it("all exist", () => {
    const slugs = new Set([...SEMI_LESSONS, ...STRUCTURED_LESSONS].map((l) => l.slug));
    for (const s of Object.keys(CHIP_LAB_LESSONS)) expect(slugs.has(s), s).toBe(true);
  });
});
