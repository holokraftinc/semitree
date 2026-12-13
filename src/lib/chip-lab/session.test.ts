import { describe, expect, it } from "vitest";
import { isSessionGone, reasonText, REFRESH_MARGIN_S, REVALIDATE_EVERY_MS, sessionHealth, shouldRevalidate } from "./session";

const now = Date.UTC(2026, 11, 13, 10, 0, 0);
const s = Math.floor(now / 1000);

describe("Chip Lab session rules", () => {
  it("knows when the access token is fine, nearly out, or out", () => {
    expect(sessionHealth(null, now)).toBe("none");
    expect(sessionHealth(s + 3600, now)).toBe("ok");
    expect(sessionHealth(s + REFRESH_MARGIN_S, now)).toBe("refresh");
    expect(sessionHealth(s + 30, now)).toBe("refresh");
    expect(sessionHealth(s, now)).toBe("expired");
    expect(sessionHealth(s - 7200, now)).toBe("expired");
  });
  it("re-checks with the server at most every few minutes", () => {
    expect(shouldRevalidate(null, now)).toBe(true);
    expect(shouldRevalidate(now - 1000, now)).toBe(false);
    expect(shouldRevalidate(now - REVALIDATE_EVERY_MS, now)).toBe(true);
  });
  it("treats an ended session as gone, but not a network error", () => {
    expect(isSessionGone({ code: "session_not_found" })).toBe(true);
    expect(isSessionGone({ code: "refresh_token_not_found", status: 400 })).toBe(true);
    expect(isSessionGone({ status: 401 })).toBe(true);
    expect(isSessionGone({ status: 403, code: "user_not_found" })).toBe(true);
    expect(isSessionGone({ name: "AuthRetryableFetchError", status: 0 })).toBe(false);
    expect(isSessionGone(null)).toBe(false);
  });
  it("explains why sign-in is needed", () => {
    expect(reasonText("expired")).toMatch(/session has ended/);
    expect(reasonText(null)).toMatch(/rest of the site stays open/);
  });
});
