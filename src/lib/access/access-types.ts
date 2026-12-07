/**
 * Access-control vocabulary (Access Control Phase 1, 2026-12-07).
 *
 * Two words, kept apart on purpose:
 *   - an AccessLevel is who the viewer is: a guest, a signed-in student, or an administrator;
 *   - a Visibility is who a resource is for: everyone, signed-in users only, or administrators only.
 *
 * Policy (access-policy.ts) compares the two. Nothing in this file has behaviour.
 */
import type { LabId } from "@/lib/learn/labLaunch";

/** Who the viewer is. */
export const AccessLevel = {
  PUBLIC: "PUBLIC",
  AUTHENTICATED: "AUTHENTICATED",
  ADMIN: "ADMIN",
} as const;
export type AccessLevel = (typeof AccessLevel)[keyof typeof AccessLevel];

/** Who a resource is for. The database uses the same three values in lower case (public.resource_visibility). */
export const Visibility = {
  PUBLIC: "PUBLIC",
  AUTHENTICATED_ONLY: "AUTHENTICATED_ONLY",
  ADMIN_ONLY: "ADMIN_ONLY",
} as const;
export type Visibility = (typeof Visibility)[keyof typeof Visibility];

/** The kinds of thing the policy decides about. */
export type ResourceKind = "route" | "lab" | "project" | "quiz" | "action" | "admin";

/** The labs a policy can name: the real labs, plus the public trial and the developer engine sandbox. */
export type LabResourceId = LabId | "trial" | "engine" | "materials";

/** Things a student does that write to their account. */
export type StudentAction =
  | "save-exploration"
  | "save-project"
  | "save-note"
  | "bookmark"
  | "record-progress"
  | "submit-quiz"
  | "download-model";

/** Things only an administrator does. */
export type AdminAction =
  | "manage-content"
  | "publish-project"
  | "configure-public-projects"
  | "manage-quizzes"
  | "configure-public-previews"
  | "manage-lab-access"
  | "manage-users";

/**
 * The viewer as the policy sees them. `loading` means the session is still being read: a guard must
 * neither show protected content nor send the visitor to sign in yet.
 */
export interface Viewer {
  status: "loading" | "ready";
  level: AccessLevel;
  /** Signed in but onboarding not finished. Treated as signed in for access; onboarding has its own redirect. */
  onboarded?: boolean;
  /** The session ended while the page was open (expired or signed out elsewhere). */
  sessionExpired?: boolean;
}

/** Why access was refused, so the UI knows which prompt to show. */
export type DenyReason = "sign-in" | "session-expired" | "admin-only" | "accounts-off" | "unknown-resource";

export type AccessDecision =
  | { allowed: true; visibility: Visibility }
  | { allowed: false; pending: true; visibility: Visibility }
  | { allowed: false; pending?: false; visibility: Visibility; reason: DenyReason };

/** One rule in the route table (access-config.ts). */
export interface RouteRule {
  /** A path prefix such as "/labs/cpu". Matches the path itself and anything below it. */
  prefix: string;
  visibility: Visibility;
  /** What the route is, for the docs and the audit test. */
  label: string;
  /**
   * When true, the page itself is public but parts inside it are gated with the resource functions
   * (canAccessProject, canAccessQuiz, …). The guard does not block the route.
   */
  gatedInside?: boolean;
  /** Personal pages: need an account whether or not login-first is switched on (they did before, too). */
  always?: boolean;
}

/** Settings the policy runs with. Tests pass their own; the site uses defaultPolicyContext(). */
export interface PolicyContext {
  /**
   * Login-first enforcement on or off. Off: AUTHENTICATED_ONLY resources behave as they did before
   * (open to everyone), so turning the switch off restores today's site. ADMIN_ONLY stays closed either way.
   */
  enforced: boolean;
  /** Accounts switched on (sign-in exists). Without them nobody can sign in, so enforcement is skipped. */
  accountsEnabled: boolean;
  /** Visibility overrides set by an administrator (public.resource_access), keyed "kind:id". */
  overrides?: Readonly<Record<string, Visibility>>;
}
