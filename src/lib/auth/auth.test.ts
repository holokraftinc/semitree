import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { safeNext, withNext, callbackUrl, ROUTES } from "./routes";
import { clearPending, peekPending, samePage, setPending, takePending } from "./pending";
import { formFromProfile, profileUpdate, suggestUsername, usernameError, validateProfile } from "./profile";
import { authMessage, callbackErrorMessage, passwordError } from "./errors";
import { percentOf, splitTopicKey, toLocal, toUpload } from "./progress";
import { ownAvatarPath } from "./avatar";
import { chipFromSnapshot, chipRow } from "@/components/lab/chip/accountPersistence";
import { EXPLORATION_FORMAT } from "@/three/state/explorationState";

// A minimal browser storage for the pending-action tests (the suite runs in Node).
beforeAll(() => {
  const data = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
  };
  (globalThis as unknown as { window: unknown }).window = { localStorage };
});

describe("safeNext", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/semiconductors/learn/finfet/?x=1#notes")).toBe("/semiconductors/learn/finfet/?x=1#notes");
    expect(safeNext("/lab/chip/")).toBe("/lab/chip/");
  });
  it("refuses other sites and tricks", () => {
    for (const bad of ["https://evil.test/", "//evil.test/x", "/\\evil.test", "javascript:alert(1)", "evil.test", "/\u0000x", "", null, undefined]) {
      expect(safeNext(bad as string)).toBe(ROUTES.dashboard);
    }
  });
  it("never returns to the sign-in pages themselves", () => {
    expect(safeNext("/account/sign-in/")).toBe(ROUTES.dashboard);
    expect(safeNext("/account/callback/?code=1")).toBe(ROUTES.dashboard);
    expect(safeNext("/account/sign-up")).toBe(ROUTES.dashboard);
  });
  it("builds next links and callback URLs", () => {
    expect(withNext(ROUTES.signIn, "/lab/chip/")).toBe("/account/sign-in/?next=%2Flab%2Fchip%2F");
    expect(withNext(ROUTES.signIn, "https://evil.test")).toBe(ROUTES.signIn);
    expect(callbackUrl("https://semitree.in", "/account/onboarding/")).toBe("https://semitree.in/account/callback/?next=%2Faccount%2Fonboarding%2F");
  });
});

describe("pending actions", () => {
  beforeEach(() => clearPending());
  it("runs once, only on the page it started on", () => {
    setPending("lesson:bookmark:semi:mosfet", "/semiconductors/learn/mosfet/#top", { a: 1 });
    expect(takePending("lesson:bookmark:semi:mosfet", "/other/")).toBeNull();
    expect(takePending("chip:save", "/semiconductors/learn/mosfet")).toBeNull();
    expect(takePending("lesson:bookmark:semi:mosfet", "/semiconductors/learn/mosfet")?.payload).toEqual({ a: 1 });
    expect(peekPending()).toBeNull();
  });
  it("expires and ignores foreign return addresses", () => {
    setPending("x", "https://evil.test/");
    expect(peekPending()?.returnTo).toBe("/");
    window.localStorage.setItem("semitree:pending-action:v1", JSON.stringify({ action: "x", returnTo: "/", at: Date.now() - 31 * 60 * 1000 }));
    expect(peekPending()).toBeNull();
  });
  it("compares pages without the hash or trailing slash", () => {
    expect(samePage("/a/b/?q=1#x", "/a/b?q=1")).toBe(true);
    expect(samePage("/a/b/?q=1", "/a/b/?q=2")).toBe(false);
  });
});

describe("profile form", () => {
  const base = formFromProfile(null);
  it("requires a valid username only", () => {
    expect(validateProfile({ ...base, username: "ab" }).username).toBeTruthy();
    expect(usernameError("Asha_R")).toBeNull(); // lower-cased on save
    expect(usernameError("asha r")).toBeTruthy();
    expect(validateProfile({ ...base, username: "asha_r" })).toEqual({});
  });
  it("checks years and lengths", () => {
    expect(validateProfile({ ...base, username: "asha", graduation_year: "1800" }).graduation_year).toBeTruthy();
    expect(validateProfile({ ...base, username: "asha", years_of_experience: "2.5" }).years_of_experience).toBeTruthy();
    expect(validateProfile({ ...base, username: "asha", company: "x".repeat(161) }).company).toBeTruthy();
  });
  it("keeps only the chosen category's answers", () => {
    const row = profileUpdate({ ...base, username: "Asha", user_type: "student", institution: " IIT  Example ", course: "B.Tech", graduation_year: "2027", company: "Fab Co", job_title: "Engineer" }, { completeOnboarding: true });
    expect(row).toMatchObject({ username: "asha", institution: "IIT Example", course: "B.Tech", graduation_year: 2027, company: null, job_title: null, onboarding_completed: true });
    const pro = profileUpdate({ ...base, username: "asha", user_type: "working_professional", institution: "IIT", company: "Fab Co", years_of_experience: "6" });
    expect(pro).toMatchObject({ institution: null, company: "Fab Co", years_of_experience: 6 });
    expect(pro).not.toHaveProperty("onboarding_completed");
    expect(pro).not.toHaveProperty("id");
  });
  it("shows work details publicly only on a public profile", () => {
    const priv = profileUpdate({ ...base, username: "asha", profile_visibility: "private", show_company: true });
    expect(priv.show_company).toBe(false);
    const pub = profileUpdate({ ...base, username: "asha", profile_visibility: "public", show_company: true });
    expect(pub.show_company).toBe(true);
  });
  it("drops unknown interests and goals", () => {
    const row = profileUpdate({ ...base, username: "asha", areas_of_interest: ["vlsi", "hacking"], learning_goals: ["learn-vlsi", "x"] });
    expect(row.areas_of_interest).toEqual(["vlsi"]);
    expect(row.learning_goals).toEqual(["learn-vlsi"]);
  });
  it("treats an old members-only profile as private in the form", () => {
    expect(formFromProfile({ profile_visibility: "members" }).profile_visibility).toBe("private");
  });
  it("suggests a username", () => {
    expect(suggestUsername("Asha", "Rao")).toBe("asha_rao");
    expect(suggestUsername("", "", "k.v@example.test")).toBe("k_v");
    expect(suggestUsername("", "", "kv@example.test")).toBe("kv_learner");
    expect(suggestUsername("Zoë", "")).toBe("zoe");
  });
});

describe("auth messages", () => {
  it("are plain language and never raw internals", () => {
    expect(authMessage({ code: "invalid_credentials" })).toMatch(/don't match/);
    expect(authMessage({ message: "Invalid login credentials" })).toMatch(/don't match/);
    expect(authMessage({ message: "relation auth.users does not exist" })).toBe("Something went wrong. Please try again.");
    expect(callbackErrorMessage("access_denied", "User cancelled")).toBe("Sign-in was cancelled.");
    expect(passwordError("short1")).toBeTruthy();
    expect(passwordError("longenough")).toBeTruthy();
    expect(passwordError("longenough1")).toBeNull();
  });
});

describe("progress sync", () => {
  it("maps topic keys and uploads only what is ahead", () => {
    expect(splitTopicKey("semiconductors:finfet")).toEqual({ module: "semiconductors", lesson: "finfet" });
    expect(splitTopicKey("bad key")).toBeNull();
    expect(percentOf({ progress: 100, completed: false })).toBe(99);
    expect(percentOf({ progress: 40, completed: true })).toBe(100);
    const up = toUpload(
      { "semiconductors:finfet": { progress: 60, completed: false, ts: 1 }, "semiconductors:mosfet": { progress: 30, completed: false, ts: 1 }, "semiconductors:wafer": { progress: 10, completed: true, ts: 1 } },
      [
        { module_id: "semiconductors", lesson_id: "finfet", completion_percentage: 80, status: "in_progress" },
        { module_id: "semiconductors", lesson_id: "mosfet", completion_percentage: 10, status: "in_progress" },
      ],
    );
    expect(up).toEqual([
      { module: "semiconductors", lesson: "mosfet", pct: 30 },
      { module: "semiconductors", lesson: "wafer", pct: 100 },
    ]);
    expect(toLocal([{ module_id: "semiconductors", lesson_id: "finfet", completion_percentage: 100, status: "completed" }])).toEqual([{ topicKey: "semiconductors:finfet", progress: 100, completed: true }]);
  });
});

describe("avatars", () => {
  const uid = "00000000-0000-4000-8000-00000000000a";
  it("recognises only the user's own files in our bucket", () => {
    expect(ownAvatarPath(`https://x.supabase.co/storage/v1/object/public/avatars/${uid}/a.webp`, uid)).toBe(`${uid}/a.webp`);
    expect(ownAvatarPath(`https://x.supabase.co/storage/v1/object/public/avatars/other/a.webp`, uid)).toBeNull();
    expect(ownAvatarPath(`https://x.supabase.co/storage/v1/object/public/avatars/${uid}/../other/a.webp`, uid)).toBeNull();
    expect(ownAvatarPath("https://lh3.googleusercontent.com/a/xyz", uid)).toBeNull();
  });
});

describe("chip explorer in the account", () => {
  const engine = { format: EXPLORATION_FORMAT, version: 1, model: { id: "chip-finfet", version: 1, levelId: "die" }, selection: { selectedId: "fin-1" }, camera: {}, layers: {}, animation: {}, visualization: {} };
  it("round-trips journey level and architecture through the snapshot", () => {
    const e = { format: "semitree.chip-explorer" as const, version: 1 as const, journeyLevel: 4, architecture: "gaa-nanosheet" as const, engine: engine as never, savedAt: "" };
    const row = chipRow(e, "My view");
    expect(row.title).toBe("My view");
    expect(row.model_id).toBe("chip-finfet");
    expect((row.snapshot as { format: string }).format).toBe(EXPLORATION_FORMAT);
    expect(row).not.toHaveProperty("user_id");
    const back = chipFromSnapshot(row.snapshot)!;
    expect(back.journeyLevel).toBe(4);
    expect(back.architecture).toBe("gaa-nanosheet");
    expect(back.engine).not.toHaveProperty("app");
  });
  it("refuses snapshots that are not engine exports and falls back safely", () => {
    expect(chipFromSnapshot({ format: "other" })).toBeNull();
    const back = chipFromSnapshot({ ...engine, app: { journeyLevel: 99, architecture: "nope" } })!;
    expect(back.journeyLevel).toBe(1);
    expect(back.architecture).toBe("finfet");
  });
});
