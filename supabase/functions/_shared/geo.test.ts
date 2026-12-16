import { describe, expect, it, vi } from "vitest";
import { clientIp, fromIpinfo, fromMaxMind, isPublicIp, lookup } from "./geo.ts";

const headers = (h: Record<string, string>) => new Headers(h);

describe("client IP", () => {
  it("prefers the edge network's cf-connecting-ip", () => {
    expect(clientIp(headers({ "cf-connecting-ip": "49.36.10.1", "x-forwarded-for": "1.1.1.1" }))).toBe("49.36.10.1");
  });
  it("uses only the last x-forwarded-for entry (a client can spoof the first)", () => {
    expect(clientIp(headers({ "x-forwarded-for": "8.8.8.8, 49.36.10.1" }))).toBe("49.36.10.1");
    expect(clientIp(headers({ "x-forwarded-for": "spoofed" }))).toBeNull();
  });
  it("returns null without a usable header", () => {
    expect(clientIp(headers({}))).toBeNull();
  });
  it("knows private and reserved addresses", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "192.168.1.2", "172.20.0.1", "100.64.0.1", "169.254.1.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) expect(isPublicIp(ip), ip).toBe(false);
    for (const ip of ["49.36.10.1", "2401:4900:1c0e::1", "::ffff:49.36.10.1"]) expect(isPublicIp(ip), ip).toBe(true);
  });
});

const maxmind = {
  city: { names: { en: "Bengaluru" } },
  country: { iso_code: "IN", names: { en: "India" } },
  subdivisions: [{ iso_code: "KA", names: { en: "Karnataka" } }],
  location: { latitude: 12.97, longitude: 77.59, accuracy_radius: 20, time_zone: "Asia/Kolkata" },
  postal: { code: "560001" },
  traits: { ip_address: "49.36.10.1" },
};

describe("provider responses", () => {
  it("keeps only country, region, city and time zone from MaxMind", () => {
    const l = fromMaxMind(maxmind);
    expect(l).toEqual({ countryCode: "IN", country: "India", region: "Karnataka", city: "Bengaluru", timezone: "Asia/Kolkata" });
    expect(JSON.stringify(l)).not.toMatch(/12\.97|77\.59|560001|49\.36/);
  });
  it("reads the IPinfo core and Lite shapes", () => {
    expect(fromIpinfo({ ip: "49.36.10.1", city: "Pune", region: "Maharashtra", country: "IN", loc: "18.5,73.8", timezone: "Asia/Kolkata" })).toEqual({ countryCode: "IN", country: "India", region: "Maharashtra", city: "Pune", timezone: "Asia/Kolkata" });
    expect(fromIpinfo({ ip: "49.36.10.1", country_code: "IN", country: "India", asn: "AS1" })).toEqual({ countryCode: "IN", country: "India", region: null, city: null, timezone: null });
    expect(fromIpinfo({ ip: "10.0.0.1", bogon: true })).toBeNull();
  });
  it("treats a response without a country as not found", () => {
    expect(fromMaxMind({ traits: {} })).toBeNull();
  });
});

describe("lookup", () => {
  const ok = (body: unknown, status = 200) => vi.fn(async () => ({ ok: status < 400, status, json: async () => body }));
  it("calls the GeoLite2 City web service with HTTP basic auth", async () => {
    const f = ok(maxmind);
    const r = await lookup("49.36.10.1", { provider: "maxmind", maxmindAccountId: "123", maxmindLicenseKey: "key" }, f);
    expect(r.status).toBe("ok");
    const [url, init] = f.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toBe("https://geolite.info/geoip/v2.1/city/49.36.10.1");
    expect(init.headers.authorization).toBe(`Basic ${btoa("123:key")}`);
  });
  it("never looks up a private address", async () => {
    const f = ok(maxmind);
    expect((await lookup("192.168.0.4", { provider: "maxmind", maxmindAccountId: "1", maxmindLicenseKey: "k" }, f)).status).toBe("not_found");
    expect(f).not.toHaveBeenCalled();
  });
  it("fails safely without a key, on errors and on network failure", async () => {
    expect((await lookup("49.36.10.1", { provider: "maxmind" }, ok(maxmind))).status).toBe("failed");
    expect((await lookup("49.36.10.1", { provider: "ipinfo", ipinfoToken: "t" }, ok({}, 500))).status).toBe("failed");
    expect((await lookup("49.36.10.1", { provider: "ipinfo", ipinfoToken: "t" }, ok({}, 404))).status).toBe("not_found");
    expect((await lookup("49.36.10.1", { provider: "ipinfo", ipinfoToken: "t" }, vi.fn(async () => { throw new Error("offline"); }))).status).toBe("failed");
    expect((await lookup("49.36.10.1", { provider: "none" }, ok(maxmind))).status).toBe("failed");
  });
});
