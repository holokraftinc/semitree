/** The words of the academic platform: roles, statuses, notifications and the activity log. */
import type { ActivityItem, NotificationRow } from "./api";

export const ROLES = ["institution_admin", "department_admin", "faculty", "teaching_assistant", "student"] as const;
export type Role = (typeof ROLES)[number];

const ROLE: Record<string, string> = {
  institution_admin: "College administrator",
  department_admin: "Department administrator",
  faculty: "Teacher",
  teaching_assistant: "Teaching assistant",
  student: "Student",
};
export const roleLabel = (r: string | null | undefined) => ROLE[r ?? ""] ?? "Member";
/** "a teacher", inside a sentence. */
export const aRole = (r: string | null | undefined) => `a ${roleLabel(r).toLowerCase()}`;

export type Tone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";
const STATUS: Record<string, [string, Tone]> = {
  active: ["Active", "success"],
  suspended: ["Deactivated", "warning"],
  removed: ["Removed", "neutral"],
  pending: ["Waiting", "info"],
  accepted: ["Accepted", "success"],
  declined: ["Declined", "neutral"],
  revoked: ["Cancelled", "neutral"],
  expired: ["Expired", "warning"],
};
export const statusLabel = (s: string): { label: string; tone: Tone } => ({ label: STATUS[s]?.[0] ?? s, tone: STATUS[s]?.[1] ?? "neutral" });

const COLLEGE_STATUS: Record<string, [string, Tone]> = {
  pending: ["Waiting for approval", "warning"],
  approved: ["Approved", "success"],
  suspended: ["Suspended", "danger"],
  rejected: ["Not approved", "danger"],
};
export const collegeStatus = (s: string): { label: string; tone: Tone } => ({ label: COLLEGE_STATUS[s]?.[0] ?? s, tone: COLLEGE_STATUS[s]?.[1] ?? "neutral" });

export const INSTITUTION_TYPES = [
  { value: "university", label: "University" },
  { value: "college", label: "College" },
  { value: "polytechnic", label: "Polytechnic" },
  { value: "institute", label: "Institute" },
  { value: "school", label: "School" },
  { value: "training_centre", label: "Training centre" },
  { value: "other", label: "Other" },
];

export const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
/** A date without a time ("2027-01-04"), which must not move with the reader's time zone. */
export const plainDay = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const moment = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** The academic year that runs on a date ("2026-27"): colleges in India start between June and August. */
export function academicYear(now = new Date()): string {
  const y = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

export function notificationText(n: Pick<NotificationRow, "kind" | "data">): string {
  const d = (n.data ?? {}) as Record<string, string | undefined>;
  const college = d.institution ?? "A college";
  const role = aRole(d.role);
  switch (n.kind) {
    case "invitation":
      return `${college} invited you to join as ${role}.`;
    case "invitation_accepted":
      return `${d.name ?? "Somebody"} accepted your invitation and joined ${college} as ${role}.`;
    case "invitation_declined":
      return `${d.name ?? "Somebody"} declined your invitation to join ${college} as ${role}.`;
    case "membership_added":
      return `${college} added you as ${role}.`;
    case "membership_changed":
      return d.status === "active" ? `${college} reactivated your membership as ${role}.` : d.status === "suspended" ? `${college} deactivated your membership as ${role}.` : `${college} ended your membership as ${role}.`;
    case "college_approved":
      return `${college} is approved.${d.note ? ` ${d.note}` : ""}`;
    case "college_rejected":
      return `${college} was not approved.${d.note ? ` ${d.note}` : ""}`;
    case "college_suspended":
      return `${college} was suspended.${d.note ? ` ${d.note}` : ""}`;
    default:
      return `News from ${college}.`;
  }
}

const THING: Record<string, string> = {
  institutions: "the college's details",
  departments: "the department",
  academic_terms: "the term",
  courses: "the course",
  course_sections: "a course section",
  course_staff: "the teachers of a course",
  course_enrolments: "a course enrolment",
  course_join_codes: "a course code",
  course_announcements: "a course announcement",
  course_resources: "a course resource",
  assignments: "an assignment",
  assessments: "a quiz or exam",
  grade_items: "a gradebook column",
  grade_entries: "a mark",
};

/** One line of the activity: who did what. */
export function activityText(a: ActivityItem): string {
  const who = a.actor ?? "Somebody";
  const about = a.about ?? "";
  const now = (a.detail?.new ?? {}) as Record<string, unknown>;
  if (a.entity === "institution_invitations") {
    const person = about || "somebody";
    if (a.action === "insert") return `${who} invited ${person} as ${aRole(now.role as string)}`;
    if (now.status === "accepted") return `${person} accepted the invitation`;
    if (now.status === "declined") return `${person} declined the invitation`;
    if (now.status === "revoked") return `${who} cancelled the invitation of ${person}`;
    return `${who} sent the invitation of ${person} again`;
  }
  if (a.entity === "institution_memberships") {
    const person = about || "somebody";
    if (a.action === "insert") return `${person} joined as ${aRole(now.role as string)}`;
    if (now.status === "suspended") return `${who} deactivated ${person}`;
    if (now.status === "removed") return `${who} removed ${person}`;
    if (now.status === "active") return `${who} reactivated ${person}`;
    return `${who} corrected the record of ${person}`;
  }
  if (a.entity === "institutions") {
    if (a.action === "insert") return `${who} registered the college`;
    if (now.status === "approved") return `${who} approved the college`;
    if (now.status === "suspended") return `${who} suspended the college`;
    return `${who} changed the college's details or settings`;
  }
  const verb = a.action === "insert" ? "added" : a.action === "delete" ? "deleted" : "changed";
  return `${who} ${verb} ${THING[a.entity] ?? "a record"}${about ? ` ${about}` : ""}`;
}
