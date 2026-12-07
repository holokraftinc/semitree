import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { BUILD_PROJECTS } from "@/lib/projects/build-projects";
import { ALL_QUIZZES } from "@/lib/learn/curriculum";
import { LABS } from "@/lib/learn/labLaunch";
import {
  AccessLevel, GUEST, LAB_VISIBILITY, PUBLIC_PROJECT_IDS, PUBLIC_QUIZ_IDS, ROUTE_RULES, Visibility,
  canAccessDashboard, canAccessLab, canAccessProject, canAccessQuiz, canAccessRoute, canManageContent, canSaveExploration,
  guardRoute, linkAccess, loginPromptFor, normalisePath, routeRuleFor, viewerFrom, assertAllowed,
  type PolicyContext, type Viewer,
} from ".";

const ON: PolicyContext = { enforced: true, accountsEnabled: true };
const OFF: PolicyContext = { enforced: false, accountsEnabled: true };
const STUDENT: Viewer = { status: "ready", level: AccessLevel.AUTHENTICATED };
const ADMIN: Viewer = { status: "ready", level: AccessLevel.ADMIN };
const LOADING: Viewer = { status: "loading", level: AccessLevel.PUBLIC };

describe("designated public resources", () => {
  it("exactly two beginner projects are public, and they exist", () => {
    expect(PUBLIC_PROJECT_IDS).toHaveLength(2);
    for (const id of PUBLIC_PROJECT_IDS) expect(BUILD_PROJECTS.find((p) => p.id === id)?.level).toBe("beginner");
    const publicOnes = BUILD_PROJECTS.filter((p) => canAccessProject(p.id, GUEST, ON).allowed);
    expect(publicOnes.map((p) => p.id).sort()).toEqual([...PUBLIC_PROJECT_IDS].sort());
  });
  it("other beginner projects are not public", () => {
    const others = BUILD_PROJECTS.filter((p) => p.level === "beginner" && !PUBLIC_PROJECT_IDS.includes(p.id as never));
    expect(others.length).toBeGreaterThan(0);
    for (const p of others) expect(canAccessProject(p.id, GUEST, ON).allowed).toBe(false);
  });
  it("public quizzes exist and are sample quizzes", () => {
    for (const id of PUBLIC_QUIZ_IDS) expect(ALL_QUIZZES.find((q) => q.id === id)?.sample).toBe(true);
  });
  it("unknown projects are refused for everyone", () => {
    expect(canAccessProject("nope", ADMIN, ON).allowed).toBe(false);
  });
});

describe("labs", () => {
  it("every lab in the launcher has a visibility, and guests cannot enter any of them", () => {
    for (const id of Object.keys(LABS) as (keyof typeof LABS)[]) {
      expect(LAB_VISIBILITY[id]).toBe(Visibility.AUTHENTICATED_ONLY);
      expect(canAccessLab(id, GUEST, ON).allowed).toBe(false);
      expect(canAccessLab(id, STUDENT, ON).allowed).toBe(true);
    }
  });
  it("the trial is public; the engine sandbox is admin-only", () => {
    expect(canAccessLab("trial", GUEST, ON).allowed).toBe(true);
    expect(canAccessLab("engine", STUDENT, ON).allowed).toBe(false);
    expect(canAccessLab("engine", ADMIN, ON).allowed).toBe(true);
  });
  it("an admin override can make a lab public", () => {
    expect(canAccessLab("cpu", GUEST, { ...ON, overrides: { "lab:cpu": Visibility.PUBLIC } }).allowed).toBe(true);
  });
});

describe("login-first switch", () => {
  it("off: signed-in-only resources behave as before, admin-only stays closed", () => {
    expect(canAccessLab("cpu", GUEST, OFF).allowed).toBe(true);
    expect(canAccessProject("fsm", GUEST, OFF).allowed).toBe(true);
    expect(canAccessLab("engine", GUEST, OFF).allowed).toBe(false);
  });
  it("accounts off: nothing is locked, because nobody could sign in", () => {
    expect(canAccessLab("cpu", GUEST, { enforced: true, accountsEnabled: false }).allowed).toBe(true);
  });
  it("saving and the dashboard need an account whatever the switch says", () => {
    expect(canSaveExploration(GUEST, OFF).allowed).toBe(false);
    expect(canAccessDashboard(GUEST, OFF).allowed).toBe(false);
    expect(canSaveExploration(STUDENT, OFF).allowed).toBe(true);
    expect(canAccessRoute("/dashboard/notes/", GUEST, OFF).allowed).toBe(false);
  });
});

describe("viewer states", () => {
  it("loading is neither allowed nor denied", () => {
    const d = canAccessLab("cpu", LOADING, ON);
    expect(d).toMatchObject({ allowed: false, pending: true });
    expect(guardRoute("/labs/cpu/", LOADING, ON)).toEqual({ kind: "wait" });
  });
  it("a session that ended asks to sign in again", () => {
    const v = viewerFrom({ status: "signed-out", expired: true });
    const d = canAccessLab("cpu", v, ON);
    expect(d).toMatchObject({ allowed: false, reason: "session-expired" });
  });
  it("only admins manage content", () => {
    expect(canManageContent(GUEST, ON).allowed).toBe(false);
    expect(canManageContent(STUDENT, ON).allowed).toBe(false);
    expect(canManageContent(ADMIN, ON).allowed).toBe(true);
  });
  it("assertAllowed throws on a denial", () => {
    expect(() => assertAllowed(canManageContent(STUDENT, ON))).toThrow();
    expect(() => assertAllowed(canManageContent(ADMIN, ON))).not.toThrow();
  });
});

describe("routes", () => {
  const protectedPaths = [
    "/labs/inside-a-chip/", "/labs/transistor/", "/labs/transistor-simulator/", "/labs/logic-gates/", "/labs/cpu/", "/labs/manufacturing/",
    "/labs/manufacturing/wafer/", "/labs/manufacturing/process/", "/labs/manufacturing/cross-section/", "/labs/manufacturing/photolithography/",
    "/labs/packaging/", "/labs/materials/", "/labs/circuit-builder/",
    "/lab/chip/", "/lab/electronics/", "/lab/electronics/cpu/", "/lab/manufacturing/", "/lab/manufacturing/wafer/", "/lab/packaging/",
    "/projects/build/fsm/", "/dashboard/", "/dashboard/notes/", "/account/settings/",
  ];
  it.each(protectedPaths)("guests cannot open %s", (p) => {
    expect(canAccessRoute(p, GUEST, ON).allowed).toBe(false);
    expect(canAccessRoute(p, STUDENT, ON).allowed).toBe(true);
  });
  const publicPaths = [
    "/", "/labs/", "/labs/trial/", "/lab/", "/projects/", "/projects/build/transistor-switch/", "/projects/build/half-adder/", "/quizzes/", "/quizzes/fundamentals-sample/",
    "/learn/", "/semiconductors/learn/", "/industry/", "/india/", "/companies/", "/opportunities/careers/", "/account/sign-in/", "/account/callback/", "/account/reset-password/",
  ];
  it.each(publicPaths)("guests can open %s", (p) => {
    expect(canAccessRoute(p, GUEST, ON).allowed).toBe(true);
  });
  it("matches by path segment, not by string prefix, and ignores queries, case of slashes and traversal-looking input", () => {
    expect(routeRuleFor("/labs/cpu-fan")?.prefix).toBe("/labs");
    expect(canAccessRoute("/labs/cpu?x=1#y", GUEST, ON).allowed).toBe(false);
    expect(canAccessRoute("//labs//cpu//", GUEST, ON).allowed).toBe(false);
    expect(canAccessRoute("/labs/trial/../cpu/", GUEST, ON).allowed).toBe(false);
    expect(normalisePath("/labs/cpu/?a=b")).toBe("/labs/cpu");
  });
  it("the longest rule wins: /labs/trial is public although /labs is the parent", () => {
    expect(routeRuleFor("/labs/trial/")?.prefix).toBe("/labs/trial");
  });
  it("admin pages look missing to everyone else", () => {
    expect(guardRoute("/lab/engine/", STUDENT, ON)).toEqual({ kind: "not-found" });
    expect(guardRoute("/lab/engine/", ADMIN, ON)).toEqual({ kind: "allow" });
  });
  it("route rules have unique prefixes", () => {
    const set = new Set(ROUTE_RULES.map((r) => r.prefix));
    expect(set.size).toBe(ROUTE_RULES.length);
  });
});

describe("guard and links", () => {
  it("a guest at a lab gets a prompt that carries the destination, query and hash included", () => {
    const g = guardRoute("/labs/inside-a-chip/?step=4#die", GUEST, ON);
    expect(g.kind).toBe("prompt");
    if (g.kind !== "prompt") return;
    expect(g.prompt.returnTo).toBe("/labs/inside-a-chip/?step=4#die");
    expect(g.prompt.signInHref).toBe("/account/sign-in/?next=" + encodeURIComponent("/labs/inside-a-chip/?step=4#die"));
  });
  it("never sends someone to another site after sign-in", () => {
    expect(loginPromptFor("https://evil.example/").returnTo).toBe("/");
    expect(loginPromptFor("//evil.example/").returnTo).toBe("/");
  });
  it("navigation: locked for guests, open for students, admin links hidden", () => {
    expect(linkAccess("/labs/cpu/", GUEST, ON)).toBe("locked");
    expect(linkAccess("/labs/cpu/", STUDENT, ON)).toBe("open");
    expect(linkAccess("/labs/trial/", GUEST, ON)).toBe("open");
    expect(linkAccess("/lab/engine/", STUDENT, ON)).toBe("hidden");
  });
});

describe("quizzes", () => {
  it("guests take the designated sample quizzes only", () => {
    for (const id of PUBLIC_QUIZ_IDS) expect(canAccessQuiz(id, GUEST, ON).allowed).toBe(true);
    const locked = ALL_QUIZZES.filter((q) => !PUBLIC_QUIZ_IDS.includes(q.id as never));
    expect(locked.length).toBeGreaterThan(0);
    for (const q of locked) {
      expect(canAccessQuiz(q.id, GUEST, ON).allowed).toBe(false);
      expect(canAccessQuiz(q.id, STUDENT, ON).allowed).toBe(true);
    }
  });
});

/** Audit: every page under the lab routes is covered by a rule, so a new lab cannot slip in unprotected. */
describe("route audit", () => {
  function pages(dir: string, base: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) pages(full, `${base}/${name}`, out);
      else if (name === "page.tsx") out.push(base || "/");
    }
    return out;
  }
  const root = join(process.cwd(), "src/app");
  const labPages = [...pages(join(root, "labs"), "/labs"), ...pages(join(root, "lab"), "/lab")].map((p) => p.replace("[lesson]", "photolithography"));
  it("every lab page is public only if it is the intro, the hub or the trial", () => {
    const openToGuests = labPages.filter((p) => canAccessRoute(p, GUEST, ON).allowed);
    expect(openToGuests.sort()).toEqual(["/lab", "/labs"].concat(openToGuests.filter((p) => p === "/labs/trial")).sort());
  });
  it("every dashboard and account page has a rule", () => {
    for (const p of [...pages(join(root, "dashboard"), "/dashboard"), ...pages(join(root, "account"), "/account")]) {
      expect(routeRuleFor(p), p).not.toBeNull();
    }
  });
});
