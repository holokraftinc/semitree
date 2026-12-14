import { describe, expect, it } from "vitest";
import { availableMethods, codeMessage, emailError, maskPhone, normalizeCode, normalizePhone } from "./provider";

describe("sign-in methods", () => {
  it("offers nothing when accounts are off", () => {
    expect(availableMethods({ accounts: false, emailCode: true, phone: true })).toEqual([]);
  });
  it("offers Google, email code and password, and phone only when switched on", () => {
    expect(availableMethods({ accounts: true, emailCode: true, phone: false })).toEqual(["google", "email-code", "password"]);
    expect(availableMethods({ accounts: true, emailCode: true, phone: true })).toEqual(["google", "email-code", "phone-code", "password"]);
    expect(availableMethods({ accounts: true, emailCode: false, phone: false })).toEqual(["google", "password"]);
  });
  it("leaves phone sign-in off by default", () => {
    expect(availableMethods()).not.toContain("phone-code");
  });
});

describe("codes and addresses", () => {
  it("checks emails", () => {
    expect(emailError("")).toMatch(/Enter/);
    expect(emailError("not-an-email")).toMatch(/doesn't look/);
    expect(emailError(" asha@example.in ")).toBeNull();
  });
  it("accepts 6 to 10 digit codes, ignoring spaces and dashes", () => {
    expect(normalizeCode("123 456")).toBe("123456");
    expect(normalizeCode("123-456-78")).toBe("12345678");
    expect(normalizeCode("12345")).toBeNull();
    expect(normalizeCode("12345a")).toBeNull();
    expect(normalizeCode("12345678901")).toBeNull();
  });
  it("normalizes phone numbers to E.164, taking 10-digit numbers as Indian", () => {
    expect(normalizePhone("98765 43210")).toBe("+919876543210");
    expect(normalizePhone("098765-43210")).toBe("+919876543210");
    expect(normalizePhone("+1 (415) 555-0100")).toBe("+14155550100");
    expect(normalizePhone("0044 20 7946 0958")).toBe("+442079460958");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("55555 55555")).toBeNull();
    expect(normalizePhone("")).toBeNull();
  });
  it("masks phone numbers", () => {
    expect(maskPhone("+919876543210")).toBe("+91 ••••• •3210");
  });
  it("explains a wrong or expired code without saying which", () => {
    expect(codeMessage({ code: "otp_expired", message: "Token has expired or is invalid" })).toMatch(/wrong or has expired/);
    expect(codeMessage(null)).toBeNull();
    expect(codeMessage({ code: "over_request_rate_limit" })).toMatch(/Too many/);
  });
});
