/** The words of the academic platform: roles, statuses, notifications and the activity log. */
import { assignmentHref, courseHref, examHref, quizHref } from "./routes";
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
  // Courses, topics, materials and announcements.
  draft: ["Draft", "warning"],
  published: ["Published", "success"],
  archived: ["Archived", "neutral"],
  scheduled: ["Scheduled", "info"],
  closed: ["Closed", "neutral"],
  ended: ["Deadline over", "neutral"],
  // Quizzes and questions.
  open: ["Open", "success"],
  over: ["Time is over", "neutral"],
  retired: ["Retired", "neutral"],
  completed: ["Completed", "neutral"],
  withdrawn: ["Left the course", "neutral"],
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
    case "course_enrolled":
      return `You are now in the course ${d.course ?? "of a teacher"} at ${college}.`;
    case "course_removed":
      return d.request ? `Your request to join ${d.course ?? "a course"} at ${college} was declined.` : `You were taken off the course ${d.course ?? ""} at ${college}.`;
    case "course_staff":
      return `You are now ${role} of the course ${d.course ?? ""} at ${college}.`;
    case "assignment_published":
      return `New assignment: ${d.assignment ?? "open it in your course"}${d.due_at ? `, due ${moment(d.due_at)}` : ""}.`;
    case "submission_returned":
      return `Your work on ${d.assignment ?? "an assignment"} was returned. Read the note and hand it in again.`;
    case "marks_released":
      return `Marks are out for ${d.assignment ?? "an assignment"}.`;
    case "quiz_published":
      return `New quiz: ${d.quiz ?? "open it in your course"}${d.opens_at && Date.parse(d.opens_at) > Date.now() ? `, opens ${moment(d.opens_at)}` : d.closes_at ? `, open until ${moment(d.closes_at)}` : ""}.`;
    case "exam_published":
      return `New examination: ${d.quiz ?? "open it in your course"}${d.opens_at ? `, ${moment(d.opens_at)}` : ""}.`;
    case "exam_released":
      return `Results are out for the examination ${d.quiz ?? "of your course"}.`;
    case "result_released":
      return d.corrected ? `Your final result in ${d.course ?? "a course"} was corrected.` : `Your final result in ${d.course ?? "a course"} is out.`;
    case "quiz_released":
      return `Results are out for ${d.quiz ?? "a quiz"}.`;
    default:
      return `News from ${college}.`;
  }
}

/** Where a notification leads. */
export function notificationHref(n: Pick<NotificationRow, "data"> & { kind?: string }): string | null {
  const d = (n.data ?? {}) as Record<string, unknown>;
  return typeof d.assignment_id === "string" ? assignmentHref(d.assignment_id) : typeof d.quiz_id === "string" ? (n.kind?.startsWith("exam_") ? examHref : quizHref)(d.quiz_id) : n.kind === "result_released" && typeof d.course_id === "string" ? courseHref(d.course_id, "marks") : null;
}

const THING: Record<string, string> = {
  institutions: "the college's details",
  departments: "the department",
  academic_terms: "the term",
  courses: "the course",
  course_sections: "the section",
  course_staff: "the teacher",
  course_enrolments: "the enrolment of",
  course_join_codes: "a joining code",
  course_topics: "the topic",
  course_announcements: "the announcement",
  course_resources: "the material",
  assignments: "the assignment",
  assignment_submissions: "the work on",
  assessments: "the quiz or examination",
  assessment_attempts: "an attempt at",
  grade_items: "a gradebook column",
  grade_entries: "a mark",
  course_grading: "the grading rules of",
};

/** One line of the activity: who did what. */
export function activityText(a: ActivityItem): string {
  const kind = (a.detail?.new?.kind ?? a.detail?.old?.kind) as string | undefined;
  const who = a.actor ?? "Somebody";
  // "Asha handed in Counter, Asha" says it twice.
  const about = a.actor && a.about?.endsWith(`, ${a.actor}`) ? a.about.slice(0, -a.actor.length - 2) : (a.about ?? "");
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
  if (a.entity === "course_enrolments" && a.action !== "delete") {
    const person = about || "a student";
    // Somebody who joins with a code does it themselves.
    if (a.action === "insert") {
      if (now.source === "join_code") return now.status === "pending" ? `${person} asked to join the course` : `${person} joined the course with a code`;
      return `${who} enrolled ${person}`;
    }
    if (now.status === "active") return `${who} accepted ${person} into the course`;
    if (now.status === "removed" || now.status === "withdrawn") return `${who} took ${person} off the course`;
    if ("section_id" in now) return `${who} moved ${person} to another section`;
  }
  if (a.entity === "course_staff" && a.action !== "delete") {
    const role = aRole(now.role === "teaching_assistant" ? "teaching_assistant" : "faculty");
    if (now.status === "removed") return `${who} took ${about || "a teacher"} off the course`;
    if (a.action === "insert" || now.status === "active") return `${who} added ${about || "somebody"}${now.role ? ` as ${role}` : ""} to the course`;
  }
  if (a.entity === "course_join_codes" && a.action === "update") return now.status === "revoked" ? `${who} switched off a joining code` : `${who} changed a joining code`;
  if (a.entity === "assignment_submissions" && a.action !== "delete") {
    if (now.status === "returned") return `${who} returned ${about || "a submission"} for changes`;
    if (now.status === "reviewed") return `${who} reviewed ${about || "a submission"}`;
    if ("current_version" in now) return Number(now.current_version) > 0 ? `${who} handed in ${about || "an assignment"}, version ${now.current_version}` : `${who} is handing in ${about || "an assignment"}`;
    if (now.status === "submitted") return `${who} put ${about || "a submission"} back on the list to review`;
  }
  if (a.entity === "grade_items" && a.action === "update" && "released_at" in now) return `${who} ${now.released_at ? "released" : "hid"} the marks${about ? ` of ${about}` : ""}`;
  if (a.entity === "grade_export") return `${who} exported marks${about ? ` of ${about}` : ""}`;
  if (a.entity === "course_results") return a.action === "insert" ? `${who} approved ${Number(now.revision) > 1 ? "a corrected" : "the"} final result of ${about || "a student"}` : `${who} released the final result of ${about || "a student"}`;
  if (a.entity === "grade_entries" && "reviewed" in now) return now.reviewed ? `${who} reviewed the work of ${about || "a student"}` : `${who} put the work of ${about || "a student"} back on the list to review`;
  if ((a.entity === "grade_entries" || a.entity === "assessment_marks") && a.action === "update" && now.source === "teacher") return `${who} changed marks of ${about || "a student's work"}`;
  if (a.entity === "assessment_marks") return `${who} marked a question of ${about || "a student's work"}`;
  if (a.entity === "grade_entries" && !a.actor && now.source !== "teacher") return `${about || "A student's work"} was marked automatically`;
  if (a.entity === "grade_entries") return `${who} marked ${about || "a student's work"}`;
  if (a.entity === "teacher_feedback") return `${who} ${a.action === "insert" ? "wrote" : a.action === "delete" ? "deleted" : "changed"} feedback on ${about || "a student's work"}`;
  // "Quiz 1, Asha": whoever looks at the quiz can be the one whose visit closes an attempt whose time is over.
  if (a.entity === "assessment_attempts") return a.action === "insert" ? `${who} started ${about || "a quiz or an examination"}` : now.status === "submitted" ? `${about || "An attempt"} was handed in` : `${who} worked on ${about || "a quiz or an examination"}`;
  const thing = `${a.entity === "assessments" && kind === "exam" ? "the examination" : (THING[a.entity] ?? "a record")}${about ? ` ${about}` : ""}`;
  if (a.action === "update" && ["courses", "course_topics", "course_announcements", "course_resources", "course_sections", "assignments", "assessments"].includes(a.entity)) {
    if (now.status === "published" || (a.entity === "courses" && now.status === "active")) return `${who} published ${thing}`;
    if (now.status === "draft") return `${who} hid ${thing} from students`;
    if (now.status === "scheduled") return `${who} scheduled ${thing}`;
    if (now.status === "closed") return `${who} closed ${thing}`;
    if (now.status === "archived") return `${who} archived ${thing}`;
  }
  const verb = a.action === "insert" ? "added" : a.action === "delete" ? "deleted" : "changed";
  return `${who} ${verb} ${thing}`;
}
