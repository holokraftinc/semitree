import { describe, expect, it, vi } from "vitest";
import { handleCapture, type CaptureDeps, type LocationRow } from "./capture.ts";
import type { LookupOutcome } from "./geo.ts";

const BLR: LookupOutcome = { status: "ok", location: { countryCode: "IN", country: "India", region: "Karnataka", city: "Bengaluru", timezone: "Asia/Kolkata" } };

function deps(row: LocationRow | null, over: Partial<CaptureDeps> = {}) {
  const d = {
    allowedOrigins: ["https://semitree.in"],
    now: () => Date.parse("2026-12-16T10:00:00Z"),
    userIdFor: vi.fn(async (t: string) => (t === "good" ? "user-1" : null)),
    locationRow: vi.fn(async () => row),
    record: vi.fn(async () => ({ stored: true })),
    lookup: vi.fn(async () => BLR),
    ...over,
  };
  return d;
}

const req = (opts: { token?: string; body?: unknown; origin?: string; method?: string; headers?: Record<string, string> } = {}) =>
  new Request("https://x.supabase.co/functions/v1/capture-location", {
    method: opts.method ?? "POST",
    headers: { origin: opts.origin ?? "https://semitree.in", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), "cf-connecting-ip": "49.36.10.1", ...opts.headers },
    body: opts.method === "OPTIONS" ? undefined : JSON.stringify(opts.body ?? {}),
  });

const granted: LocationRow = { consent: "granted", location_collected_at: null, location_source: null };

describe("capture-location", () => {
  it("answers the CORS preflight for the site only", async () => {
    const r = await handleCapture(req({ method: "OPTIONS" }), deps(granted));
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://semitree.in");
    expect((await handleCapture(req({ token: "good", origin: "https://evil.example" }), deps(granted))).status).toBe(403);
  });

  it("refuses a request without a valid session", async () => {
    const d = deps(granted);
    expect((await handleCapture(req(), d)).status).toBe(401);
    expect((await handleCapture(req({ token: "forged" }), d)).status).toBe(401);
    expect(d.lookup).not.toHaveBeenCalled();
  });

  it("stores nothing without consent", async () => {
    for (const row of [null, { ...granted, consent: "declined" as const }]) {
      const d = deps(row);
      const r = await handleCapture(req({ token: "good" }), d);
      expect(r.status).toBe(409);
      expect(d.lookup).not.toHaveBeenCalled();
      expect(d.record).not.toHaveBeenCalled();
    }
  });

  it("looks up the edge network's IP and stores the approximate location, without returning the IP", async () => {
    const d = deps(granted);
    const r = await handleCapture(req({ token: "good", body: { user_id: "someone-else", ip: "1.2.3.4" } }), d);
    expect(r.status).toBe(200);
    expect(d.lookup).toHaveBeenCalledWith("49.36.10.1");
    expect(d.record).toHaveBeenCalledWith("user-1", BLR, false);
    const body = await r.json();
    expect(body).toMatchObject({ stored: true, location: { country: "India", region: "Karnataka", city: "Bengaluru" } });
    expect(JSON.stringify(body)).not.toContain("49.36");
  });

  it("keeps the registration snapshot unless the student asks to update, at most once a day", async () => {
    const collected: LocationRow = { consent: "granted", location_collected_at: "2026-12-16T09:00:00Z", location_source: "ip_geolocation" };
    const d = deps(collected);
    expect(await (await handleCapture(req({ token: "good" }), d)).json()).toMatchObject({ reason: "already_collected" });
    expect((await handleCapture(req({ token: "good", body: { refresh: true } }), d)).status).toBe(429);
    expect(d.lookup).not.toHaveBeenCalled();
    const old = deps({ ...collected, location_collected_at: "2026-12-14T09:00:00Z" });
    expect((await handleCapture(req({ token: "good", body: { refresh: true } }), old)).status).toBe(200);
    expect(old.record).toHaveBeenCalledWith("user-1", BLR, true);
  });

  it("records a failed lookup without blocking anything", async () => {
    const d = deps(granted, { lookup: vi.fn(async () => ({ status: "failed" as const, location: null })), record: vi.fn(async () => ({ stored: false, reason: "failed" })) });
    const r = await handleCapture(req({ token: "good" }), d);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ stored: false, reason: "failed", location: null });
  });

  it("treats a request with no IP header as not found", async () => {
    const d = deps(granted);
    const r = new Request("https://x/functions/v1/capture-location", { method: "POST", headers: { authorization: "Bearer good" }, body: "{}" });
    await handleCapture(r, d);
    expect(d.lookup).not.toHaveBeenCalled();
    expect(d.record).toHaveBeenCalledWith("user-1", { status: "not_found", location: null }, false);
  });
});
