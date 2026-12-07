/**
 * Access guards: turn a policy decision into what the page should do (show, wait, ask to sign in,
 * or behave as not found), and build the sign-in links that bring the visitor back.
 *
 * These run in the browser, so they decide what the page shows, not what a visitor can download.
 * Real protection for student records and protected content is in the database (RLS and
 * security definer functions); see docs/ACCESS_CONTROL_POLICY.md, "What a static site can enforce".
 */
import { ROUTES, safeNext, withNext } from "@/lib/auth/routes";
import { defaultPolicyContext } from "./access-config";
import { canAccessRoute } from "./access-policy";
import { AccessLevel, type AccessDecision, type DenyReason, type PolicyContext, type Viewer } from "./access-types";

// ------------------------------------------------------------------ viewer

/** The session as the auth context reports it (components/auth/context.ts). */
export interface SessionSnapshot {
  status: "disabled" | "loading" | "signed-out" | "signed-in";
  onboarded?: boolean;
  /** From public.my_access_level(); unknown while loading. */
  isAdmin?: boolean;
  /** True when the user was signed in earlier on this page and the session has since ended. */
  expired?: boolean;
}

export function viewerFrom(s: SessionSnapshot): Viewer {
  if (s.status === "loading") return { status: "loading", level: AccessLevel.PUBLIC };
  if (s.status === "signed-in") {
    return { status: "ready", level: s.isAdmin ? AccessLevel.ADMIN : AccessLevel.AUTHENTICATED, onboarded: s.onboarded };
  }
  return { status: "ready", level: AccessLevel.PUBLIC, sessionExpired: !!s.expired };
}

// ------------------------------------------------------------------ links

export interface LoginPrompt {
  reason: DenyReason;
  /** Where to come back to after signing in (a safe same-site path). */
  returnTo: string;
  signInHref: string;
  signUpHref: string;
}

/** The sign-in and sign-up links for a protected destination, carrying it as `next`. */
export function loginPromptFor(returnTo: string, reason: DenyReason = "sign-in"): LoginPrompt {
  const next = safeNext(returnTo, "/");
  return { reason, returnTo: next, signInHref: withNext(ROUTES.signIn, next), signUpHref: withNext(ROUTES.signUp, next) };
}

// ------------------------------------------------------------------ routes

export type GuardResult =
  | { kind: "allow" }
  /** The session is still being read: render nothing protected yet, and do not redirect. */
  | { kind: "wait" }
  /** Show the login prompt in place of the page; the page's protected code must not load. */
  | { kind: "prompt"; prompt: LoginPrompt }
  /** Administrator page seen by someone else: behave as a missing page rather than say it exists. */
  | { kind: "not-found" };

export function guardFromDecision(d: AccessDecision, returnTo: string): GuardResult {
  if (d.allowed) return { kind: "allow" };
  if (d.pending) return { kind: "wait" };
  if (d.reason === "admin-only" || d.reason === "accounts-off" || d.reason === "unknown-resource") return { kind: "not-found" };
  if (d.visibility === "ADMIN_ONLY") return { kind: "not-found" };
  return { kind: "prompt", prompt: loginPromptFor(returnTo, d.reason) };
}

/** What a page at `path` (with its query and hash, so the visitor's place is kept) should do. */
export function guardRoute(path: string, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): GuardResult {
  return guardFromDecision(canAccessRoute(path, viewer, ctx), path);
}

// ------------------------------------------------------------------ navigation

export type LinkAccess = "open" | "locked" | "hidden";

/**
 * How navigation should show a link: guests still see protected labs and projects, with a lock;
 * administrator links are hidden from everyone else.
 */
export function linkAccess(href: string, viewer: Viewer, ctx: PolicyContext = defaultPolicyContext()): LinkAccess {
  const d = canAccessRoute(href, viewer, ctx);
  if (d.allowed) return "open";
  if (d.visibility === "ADMIN_ONLY") return "hidden";
  return "locked";
}

// ------------------------------------------------------------------ actions

export class AccessDeniedError extends Error {
  constructor(public readonly decision: AccessDecision) {
    super(decision.allowed ? "allowed" : decision.pending ? "Access is still being checked." : `Access denied (${decision.reason}).`);
    this.name = "AccessDeniedError";
  }
}

/** Throws unless allowed. For code paths that must not run at all without access (saving, admin writes). */
export function assertAllowed(d: AccessDecision): void {
  if (!d.allowed) throw new AccessDeniedError(d);
}
