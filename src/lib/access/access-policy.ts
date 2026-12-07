/**
 * Access policy: pure functions that answer "may this viewer use this resource?".
 *
 * No React, no Supabase, no window: the same answers are used by navigation, page guards, the
 * seed that writes database visibility, and the tests. The database applies the same rules again
 * with Row Level Security (supabase/migrations/*_access_control.sql), because anything that runs
 * in the browser can be bypassed. See docs/ACCESS_CONTROL_POLICY.md.
 */
import { getBuildProject } from "@/lib/projects/build-projects";
import {
  ADMIN_ACTIONS,
  LAB_VISIBILITY,
  PUBLIC_PROJECT_IDS,
  PUBLIC_QUIZ_IDS,
  ROUTE_RULES,
  STUDENT_ACTIONS,
  defaultPolicyContext,
} from "./access-config";
import {
  AccessLevel,
  Visibility,
  type AccessDecision,
  type AdminAction,
  type LabResourceId,
  type PolicyContext,
  type RouteRule,
  type StudentAction,
  type Viewer,
} from "./access-types";

/** A visitor who is not signed in, with the session already read. */
export const GUEST: Viewer = { status: "ready", level: AccessLevel.PUBLIC };

// ------------------------------------------------------------------ core

/** The one comparison every function below goes through. */
export function evaluate(visibility: Visibility, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): AccessDecision {
  if (visibility === Visibility.PUBLIC) return { allowed: true, visibility };
  if (visibility === Visibility.AUTHENTICATED_ONLY && !(ctx.enforced && ctx.accountsEnabled)) {
    // Login-first is switched off (or accounts are): behave as the site did before.
    return { allowed: true, visibility };
  }
  if (viewer.status === "loading") return { allowed: false, pending: true, visibility };
  if (visibility === Visibility.AUTHENTICATED_ONLY) {
    if (viewer.level === AccessLevel.AUTHENTICATED || viewer.level === AccessLevel.ADMIN) return { allowed: true, visibility };
    return { allowed: false, visibility, reason: viewer.sessionExpired ? "session-expired" : "sign-in" };
  }
  // ADMIN_ONLY
  if (viewer.level === AccessLevel.ADMIN) return { allowed: true, visibility };
  if (!ctx.accountsEnabled) return { allowed: false, visibility, reason: "accounts-off" };
  return { allowed: false, visibility, reason: viewer.level === AccessLevel.PUBLIC ? "sign-in" : "admin-only" };
}

const deny = (visibility: Visibility): AccessDecision => ({ allowed: false, visibility, reason: "unknown-resource" });

function override(ctx: PolicyContext, kind: string, id: string): Visibility | undefined {
  return ctx.overrides?.[`${kind}:${id}`];
}

// ------------------------------------------------------------------ routes

/** Normalise a path or URL: pathname only, no trailing slash ("/" stays "/"). */
export function normalisePath(path: string): string {
  let p: string;
  try {
    // "//labs//cpu" would parse as a host; on this site it is the path /labs/cpu.
    const rel = path.startsWith("/") ? path.replace(/^\/{2,}/, "/") : path;
    p = new URL(rel, "https://semitree.invalid").pathname;
  } catch {
    p = path.split(/[?#]/)[0] ?? "/";
  }
  p = p.replace(/\/{2,}/g, "/");
  return p.length > 1 ? p.replace(/\/$/, "") : p;
}

function matchesPrefix(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(prefix + "/");
}

/** The rule for a path: the longest matching prefix, or null when the path is public by default. */
export function routeRuleFor(path: string): RouteRule | null {
  const p = normalisePath(path);
  let best: RouteRule | null = null;
  for (const r of ROUTE_RULES) {
    if (matchesPrefix(p, r.prefix) && (!best || r.prefix.length > best.prefix.length)) best = r;
  }
  return best;
}

/** Who a route is for. Routes with `gatedInside` resolve their resource here (projects, quizzes). */
export function routeVisibility(path: string, ctx: PolicyContext = defaultPolicyContext()): Visibility {
  const p = normalisePath(path);
  const rule = routeRuleFor(p);
  if (!rule) return Visibility.PUBLIC;
  if (rule.prefix === "/projects/build") {
    const id = p.slice("/projects/build/".length).split("/")[0];
    return id ? projectVisibility(id, ctx) : Visibility.PUBLIC;
  }
  return rule.visibility;
}

/** May the viewer open this page? (Quiz pages are public; starting the quiz is canAccessQuiz.) */
export function canAccessRoute(path: string, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): AccessDecision {
  const always = routeRuleFor(path)?.always ?? false;
  return evaluate(routeVisibility(path, ctx), viewer, always ? { ...ctx, enforced: true } : ctx);
}

// ------------------------------------------------------------------ labs

export function labVisibility(lab: LabResourceId, ctx: PolicyContext = defaultPolicyContext()): Visibility | undefined {
  return override(ctx, "lab", lab) ?? LAB_VISIBILITY[lab];
}

/** May the viewer open the full lab? Guests get the trial only. */
export function canAccessLab(lab: LabResourceId, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): AccessDecision {
  const v = labVisibility(lab, ctx);
  return v ? evaluate(v, viewer, ctx) : deny(Visibility.ADMIN_ONLY);
}

// ------------------------------------------------------------------ projects

export function isPublicProject(id: string): boolean {
  return (PUBLIC_PROJECT_IDS as readonly string[]).includes(id);
}

export function projectVisibility(id: string, ctx: PolicyContext = defaultPolicyContext()): Visibility {
  return override(ctx, "project", id) ?? (isPublicProject(id) ? Visibility.PUBLIC : Visibility.AUTHENTICATED_ONLY);
}

/** May the viewer open the project workspace? Every project's summary stays visible on /projects. */
export function canAccessProject(id: string, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): AccessDecision {
  if (!getBuildProject(id)) return deny(Visibility.ADMIN_ONLY);
  return evaluate(projectVisibility(id, ctx), viewer, ctx);
}

// ------------------------------------------------------------------ quizzes

export function isPublicQuiz(id: string): boolean {
  return (PUBLIC_QUIZ_IDS as readonly string[]).includes(id);
}

export function quizVisibility(id: string, ctx: PolicyContext = defaultPolicyContext()): Visibility {
  return override(ctx, "quiz", id) ?? (isPublicQuiz(id) ? Visibility.PUBLIC : Visibility.AUTHENTICATED_ONLY);
}

/** May the viewer take this quiz? Guests can take the public sample quizzes. */
export function canAccessQuiz(id: string, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): AccessDecision {
  return evaluate(quizVisibility(id, ctx), viewer, ctx);
}

// ------------------------------------------------------------------ student actions

/**
 * Saving always needs an account, login-first or not: there is nowhere to save a guest's work.
 * (A guest's work can still be kept in the browser by the page, as today.)
 */
export function canPerform(action: StudentAction, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): AccessDecision {
  if (!STUDENT_ACTIONS.includes(action)) return deny(Visibility.ADMIN_ONLY);
  return evaluate(Visibility.AUTHENTICATED_ONLY, viewer, { ...ctx, enforced: true });
}

export const canSaveExploration = (viewer: Viewer, ctx?: PolicyContext) => canPerform("save-exploration", viewer, ctx);
export const canSaveProject = (viewer: Viewer, ctx?: PolicyContext) => canPerform("save-project", viewer, ctx);
export const canSaveNotes = (viewer: Viewer, ctx?: PolicyContext) => canPerform("save-note", viewer, ctx);
export const canBookmark = (viewer: Viewer, ctx?: PolicyContext) => canPerform("bookmark", viewer, ctx);
export const canTrackProgress = (viewer: Viewer, ctx?: PolicyContext) => canPerform("record-progress", viewer, ctx);

/** The personal dashboard always needs an account. */
export function canAccessDashboard(viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): AccessDecision {
  return evaluate(Visibility.AUTHENTICATED_ONLY, viewer, { ...ctx, enforced: true });
}

// ------------------------------------------------------------------ administration

/** Administrator actions. The database checks public.is_admin() again on every write. */
export function canManage(action: AdminAction, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): AccessDecision {
  if (!ADMIN_ACTIONS.includes(action)) return deny(Visibility.ADMIN_ONLY);
  return evaluate(Visibility.ADMIN_ONLY, viewer, ctx);
}

export const canManageContent = (viewer: Viewer, ctx?: PolicyContext) => canManage("manage-content", viewer, ctx);
