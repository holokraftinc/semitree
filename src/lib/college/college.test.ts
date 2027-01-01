import { describe, expect, it, vi } from "vitest";
import { applicationErrors, tidyWebsite, websiteError } from "./application";
import { ask, maybeSaved, NO_ANSWER, plainError, type Application } from "./api";
import { csvCell, MAX_ROWS, readClassList, sampleCsv } from "./csv";
import { forgetToken, keepToken, keptToken, tokenFromHash, type TokenStore } from "./invitation-token";
import { invitationLink } from "./routes";
import { academicYear, activityText, notificationText } from "./text";

describe("class lists", () => {
  it("reads quoted cells, commas, line breaks and Excel's BOM, with the spreadsheet's row numbers", () => {
    const r = readClassList('\ufeffEmail,Full Name,Roll No\r\na@b.co,"Rao, Asha ""A""",1\r\n\r\nc@d.co,"Two\nlines",2\r\ne@f.co,Last,3');
    expect(r.error).toBeNull();
    expect(r.rows.map((x) => [x.line, x.email, x.name, x.roll_number])).toEqual([
      [2, "a@b.co", 'Rao, Asha "A"', "1"],
      [4, "c@d.co", "Two\nlines", "2"],
      [6, "e@f.co", "Last", "3"],
    ]);
  });
  it("reads semicolons and tabs", () => {
    expect(readClassList("email;name\na@b.co;Asha").rows[0].name).toBe("Asha");
    expect(readClassList("email\tname\na@b.co\tAsha").rows[0].name).toBe("Asha");
  });
  it("never reads a role, and says which columns it leaves out", () => {
    const r = readClassList("email,name,role,Phone\na@b.co,Asha,institution_admin,1");
    expect(r.ignored).toEqual(["role", "Phone"]);
    expect(JSON.stringify(r.rows)).not.toContain("institution_admin");
  });
  it.each([
    ["", "empty"],
    ["name,roll\nAsha,1", "Missing: email"],
    ["asha@b.co,Asha\n", "Missing: email and name"],
    ["email,name", "no students"],
    ["email,name,email\na@b.co,A,b@c.co", "two columns"],
    ['email,name\na@b.co,"Asha', "never closed"],
    ["email,name\na@b.co,Rao, Asha", "Row 2 has more cells"],
    ["PK\u0000\u0003,x", "isn't a CSV"],
  ])("refuses a file it can't trust (%#)", (text, why) => {
    const r = readClassList(text);
    expect(r.error).toContain(why);
    expect(r.rows).toEqual([]);
  });
  it("refuses more rows than one import takes", () => {
    const file = (n: number) => `email,name\n${Array.from({ length: n }, (_, i) => `s${i}@b.co,S`).join("\n")}`;
    expect(readClassList(file(MAX_ROWS)).rows).toHaveLength(MAX_ROWS);
    expect(readClassList(file(MAX_ROWS + 1)).error).toContain("1,001");
  });
  it("reads its own sample", () => {
    const r = readClassList(sampleCsv(["ECE", "CSE"], "2026-27"));
    expect(r).toMatchObject({ error: null, ignored: [], rows: [{ department: "ECE", academic_year: "2026-27" }, { department: "CSE" }] });
  });
  it("writes no cell that a spreadsheet would run", () => {
    expect(["=1+1", "+1", "-1", "@SUM(A1)", 'a"b', "a,b", null, 7].map(csvCell)).toEqual(["'=1+1", "'+1", "'-1", "'@SUM(A1)", '"a""b"', '"a,b"', "", "7"]);
  });
});

describe("invitation links", () => {
  const token = "0f".repeat(32);
  const store = (): TokenStore & { m: Map<string, string> } => {
    const m = new Map<string, string>();
    return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  };
  it("carries the secret in the fragment", () => {
    const u = new URL(invitationLink("https://semitree.in", token));
    expect([u.pathname, u.search]).toEqual(["/college/invitation/", ""]);
    expect(tokenFromHash(u.hash)).toBe(token);
    expect(tokenFromHash("")).toBeNull();
    expect(tokenFromHash("#t=short")).toBe("");
  });
  it("keeps it for a week and drops anything else", () => {
    const s = store();
    keepToken(s, token, 1000);
    expect(keptToken(s, 2000)).toBe(token);
    expect(keptToken(s, 1000 + 8 * 86400000)).toBeNull();
    expect(s.m.size).toBe(0);
    s.setItem("semitree:college-invitation:v1", "{broken");
    expect(keptToken(s)).toBeNull();
    keepToken(s, token);
    forgetToken(s);
    expect(keptToken(s)).toBeNull();
  });
});

describe("the registration form", () => {
  const good: Application = { name: "College A", official_email: "office@a.edu", website: "https://a.edu", country: "India", state: "Kerala", city: "Kochi", address: "1 Main Road", type: "college", contact_name: "Asha", contact_email: "asha@a.edu" };
  it("accepts a complete form and names what is missing", () => {
    expect(applicationErrors(good)).toEqual({});
    expect(Object.keys(applicationErrors({ ...good, name: "", official_email: "a@b", website: "javascript:alert(1)", city: " " })).sort()).toEqual(["city", "name", "official_email", "website"]);
  });
  it("adds https to a bare address only", () => {
    expect(tidyWebsite(" a.edu/x ")).toBe("https://a.edu/x");
    expect(tidyWebsite("http://a.edu")).toBe("http://a.edu");
    expect(websiteError(tidyWebsite("javascript:alert(1)"))).toBeDefined();
  });
});

describe("words", () => {
  it("shows our own sentences and never PostgreSQL's", () => {
    expect(plainError({ code: "23514", message: "Another student already has that roll number." })).toBe("Another student already has that roll number.");
    expect(plainError({ code: "23505", message: 'duplicate key value violates unique constraint "x"' })).toBe("That already exists.");
    expect(plainError({ code: "42501", message: "permission denied for table institutions" })).toBe("You don't have permission to do that.");
    expect(plainError({ code: "XX000", message: "Something internal." })).toBe("That didn't work. Please try again.");
  });
  it("names the academic year of a date", () => {
    expect(academicYear(new Date(2026, 11, 31))).toBe("2026-27");
    expect(academicYear(new Date(2027, 2, 1))).toBe("2026-27");
    expect(academicYear(new Date(2099, 6, 1))).toBe("2099-00");
  });
  it("says what happened", () => {
    expect(notificationText({ kind: "membership_changed", data: { institution: "College A", role: "faculty", status: "suspended" } })).toBe("College A deactivated your membership as a teacher.");
    expect(activityText({ id: 1, at: "", action: "insert", entity: "institution_invitations", about: "a@b.co", actor: "You", detail: { new: { role: "student" } } })).toBe("You invited a@b.co as a student");
    expect(activityText({ id: 1, at: "", action: "insert", entity: "grade_entries", about: "Counter, Asha", actor: null, detail: { new: { marks: 5, source: "automatic" } } })).toBe("Counter, Asha was marked automatically");
    expect(activityText({ id: 1, at: "", action: "update", entity: "assignment_submissions", about: "Counter, Asha", actor: "Asha", detail: { new: { current_version: 1 } } })).toBe("Asha handed in Counter, version 1");
    expect(activityText({ id: 1, at: "", action: "update", entity: "something_new", about: null, actor: null, detail: {} })).toBe("Somebody changed a record");
  });
});

describe("a connection that hangs", () => {
  it("ends with a sentence instead of waiting for ever, and counts as maybe saved", async () => {
    vi.useFakeTimers();
    const r = ask(new Promise<never>(() => {}));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await r).toEqual({ data: null, error: NO_ANSWER });
    vi.useRealTimers();
    expect(maybeSaved(NO_ANSWER)).toBe(true);
    const lost = await ask(Promise.reject(new TypeError("Failed to fetch")));
    expect(maybeSaved(lost.error!)).toBe(true);
    const refused = await ask(Promise.resolve({ data: null, error: { code: "42501", message: "You can't do that." } }));
    expect(refused.error).toBe("You can't do that.");
    expect(maybeSaved(refused.error!)).toBe(false);
  });
});
