/**
 * Access configuration: the one place that says what is public, what needs an account and what is
 * for administrators. Pages, navigation, guards and the database seed all read from here; no page
 * keeps its own list. See docs/ACCESS_CONTROL_POLICY.md and docs/ROUTE_PROTECTION.md.
 *
 * Switch: NEXT_PUBLIC_LOGIN_FIRST_ENABLED=true at build time turns enforcement on. While it is off
 * (the default) the site behaves exactly as before, so this module can ship ahead of the UI work.
 */
import { ACCOUNTS_ENABLED } from "@/lib/features";
import { Visibility, type LabResourceId, type PolicyContext, type RouteRule, type StudentAction, type AdminAction } from "./access-types";

export const LOGIN_FIRST_ENABLED = process.env.NEXT_PUBLIC_LOGIN_FIRST_ENABLED === "true";

/** The settings the live site runs with. */
export function defaultPolicyContext(overrides?: PolicyContext["overrides"]): PolicyContext {
  return { enforced: LOGIN_FIRST_ENABLED, accountsEnabled: ACCOUNTS_ENABLED, overrides };
}

/**
 * Exactly two beginner projects are open to guests (Ankur's brief: "exactly two designated
 * beginner-level projects"; not every beginner project). Chosen 2026-12-07:
 *   - transistor-switch: the shortest project (15 min) and the first idea every learner needs;
 *   - half-adder: the first "build something" project, and it leads straight into the logic labs.
 * Both are beginner, in the project library, and each touches only a few lab presets.
 * Change the list here; a test keeps it at two beginner projects that exist.
 */
export const PUBLIC_PROJECT_IDS = ["transistor-switch", "half-adder"] as const;

/**
 * Quizzes a guest can take in full (answers are still graded only for signed-in users when saved).
 * Every other quiz shows its title and summary to guests, with a sign-in prompt to start.
 */
export const PUBLIC_QUIZ_IDS = ["fundamentals-sample", "transistors-sample"] as const;

/**
 * Lab access. Every full lab needs an account; only the trial is public. The engine sandbox is a
 * developer page. "materials" is reserved for the planned materials lab (/labs/materials).
 */
export const LAB_VISIBILITY: Record<LabResourceId, Visibility> = {
  trial: Visibility.PUBLIC,
  chip: Visibility.AUTHENTICATED_ONLY,
  transistors: Visibility.AUTHENTICATED_ONLY,
  switching: Visibility.AUTHENTICATED_ONLY,
  logic: Visibility.AUTHENTICATED_ONLY,
  circuits: Visibility.AUTHENTICATED_ONLY,
  cpu: Visibility.AUTHENTICATED_ONLY,
  fab: Visibility.AUTHENTICATED_ONLY,
  wafer: Visibility.AUTHENTICATED_ONLY,
  process: Visibility.AUTHENTICATED_ONLY,
  "cross-section": Visibility.AUTHENTICATED_ONLY,
  packaging: Visibility.AUTHENTICATED_ONLY,
  materials: Visibility.AUTHENTICATED_ONLY,
  engine: Visibility.ADMIN_ONLY,
};

/** Actions that write to a student's account. All need sign-in; the database enforces it with RLS. */
export const STUDENT_ACTIONS: readonly StudentAction[] = [
  "save-exploration",
  "save-project",
  "save-note",
  "bookmark",
  "record-progress",
  "submit-quiz",
  "download-model",
];

export const ADMIN_ACTIONS: readonly AdminAction[] = [
  "manage-content",
  "publish-project",
  "configure-public-projects",
  "manage-quizzes",
  "configure-public-previews",
  "manage-lab-access",
  "manage-users",
];

const A = Visibility.AUTHENTICATED_ONLY;
const P = Visibility.PUBLIC;
const X = Visibility.ADMIN_ONLY;

/**
 * The route table. The longest matching prefix wins; anything not listed is public.
 * Old /lab/* addresses mirror their /labs/* twins so no back door stays open.
 */
export const ROUTE_RULES: readonly RouteRule[] = [
  // 3D labs: the introduction and the trial are public, every full lab needs an account.
  { prefix: "/labs", visibility: P, label: "3D Labs introduction" },
  { prefix: "/labs/trial", visibility: P, label: "Public 3D trial" },
  { prefix: "/labs/inside-a-chip", visibility: A, label: "Inside a Chip (complete 3D chip explorer)" },
  { prefix: "/labs/transistor", visibility: A, label: "Transistor lab" },
  { prefix: "/labs/transistor-simulator", visibility: A, label: "Transistor simulator" },
  { prefix: "/labs/logic-gates", visibility: A, label: "Logic gate lab" },
  { prefix: "/labs/circuit-builder", visibility: A, label: "Circuit builder" },
  { prefix: "/labs/cpu", visibility: A, label: "CPU architecture lab" },
  { prefix: "/labs/manufacturing", visibility: A, label: "Manufacturing lab (hub, lessons, explorers)" },
  { prefix: "/labs/packaging", visibility: A, label: "Advanced packaging lab (planned route)" },
  { prefix: "/labs/materials", visibility: A, label: "Materials lab (planned route)" },
  { prefix: "/lab", visibility: P, label: "Legacy labs hub (lists labs with locks)" },
  { prefix: "/lab/chip", visibility: A, label: "Legacy Inside a Chip" },
  { prefix: "/lab/electronics", visibility: A, label: "Legacy electronics labs" },
  { prefix: "/lab/manufacturing", visibility: A, label: "Legacy manufacturing labs" },
  { prefix: "/lab/packaging", visibility: A, label: "Chip packaging lab" },
  { prefix: "/lab/engine", visibility: X, label: "3D engine sandbox (developers)" },

  // Projects: the list is public; the workspace is gated per project (two are public).
  { prefix: "/projects/build", visibility: A, label: "Project workspace", gatedInside: true },

  // Quizzes: the list and quiz pages are public; starting a quiz is gated per quiz.
  { prefix: "/quizzes", visibility: P, label: "Quiz list and quiz pages", gatedInside: true },
  { prefix: "/semiconductors/learn/quiz", visibility: P, label: "Older quiz pages", gatedInside: true },

  // Personal pages.
  { prefix: "/dashboard", visibility: A, label: "Personal dashboard, library, notes, bookmarks, progress", always: true },
  { prefix: "/account", visibility: A, label: "Account home (forwards to the dashboard)", always: true },
  { prefix: "/account/settings", visibility: A, label: "Account settings", always: true },
  { prefix: "/account/onboarding", visibility: A, label: "Onboarding", always: true },
  { prefix: "/account/sign-in", visibility: P, label: "Sign in" },
  { prefix: "/account/sign-up", visibility: P, label: "Sign up" },
  { prefix: "/account/callback", visibility: P, label: "Sign-in callback" },
  { prefix: "/account/forgot-password", visibility: P, label: "Forgot password" },
  { prefix: "/account/reset-password", visibility: P, label: "Reset password (from the email link)" },
  { prefix: "/account/check-email", visibility: P, label: "Check your email" },

  // Administration (no pages yet; reserved so a future /admin is closed from the start).
  { prefix: "/admin", visibility: X, label: "Administration (planned)" },

  // Demo page that should not be public.
  { prefix: "/tools/preview", visibility: X, label: "Component preview (developer demo)" },
];
