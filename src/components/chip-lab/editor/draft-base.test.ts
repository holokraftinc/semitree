import { describe, expect, it } from "vitest";
import { draftBaseFields, isStaleDraft, parseDraftBase } from "./draft-base";

const account = { revision: 7, updatedAt: "2026-12-24T10:00:00.123456+00:00" };

describe("isStaleDraft", () => {
  it("accepts a draft written from the account's current copy", () => expect(isStaleDraft(draftBaseFields(account), account)).toBe(false));

  it("finds a draft written from an older revision, whatever the clocks say", () =>
    expect(isStaleDraft({ baseRevision: 6, baseUpdatedAt: account.updatedAt }, account)).toBe(true));

  it("compares times for drafts from before revisions were kept, in either time format", () => {
    expect(isStaleDraft({ baseUpdatedAt: "2026-12-24T10:00:00.123Z" }, account)).toBe(false);
    expect(isStaleDraft({ baseUpdatedAt: "2026-12-24T09:59:00Z" }, account)).toBe(true);
  });

  it("treats an unknown base as stale", () => expect(isStaleDraft({ baseUpdatedAt: null }, account)).toBe(true));
});

describe("parseDraftBase", () => {
  it("keeps a good base and drops damaged values", () => {
    expect(parseDraftBase({ baseRevision: 3, baseUpdatedAt: "x" })).toEqual({ baseRevision: 3, baseUpdatedAt: "x" });
    expect(parseDraftBase({ baseRevision: "3", baseUpdatedAt: 5 } as never)).toEqual({ baseUpdatedAt: null });
  });
});
