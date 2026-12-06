/**
 * Onboarding and profile settings: the choices offered, and turning the form
 * into a safe profile update. The database checks the same limits again.
 */
import type { Database, TablesUpdate } from "@/lib/supabase/database.types";

export type UserType = Database["public"]["Enums"]["user_type"];
export type ExperienceLevel = Database["public"]["Enums"]["experience_level"];

export type EducationStage = "college" | "diploma" | "school";

/**
 * The student statuses offered in onboarding. The three kinds of student are one category (`student`) with an
 * `education_stage`; `status` below maps a choice to both. An earlier "entrepreneur" profile keeps its category.
 */
export const STUDENT_STATUSES: { id: string; label: string; user_type: UserType; stage: EducationStage | null }[] = [
  { id: "college", label: "College student", user_type: "student", stage: "college" },
  { id: "diploma", label: "Diploma student", user_type: "student", stage: "diploma" },
  { id: "school", label: "School student", user_type: "student", stage: "school" },
  { id: "working_professional", label: "Working professional", user_type: "working_professional", stage: null },
  { id: "researcher", label: "Researcher", user_type: "researcher", stage: null },
  { id: "enthusiast", label: "Semiconductor enthusiast", user_type: "enthusiast", stage: null },
  { id: "other", label: "Other", user_type: "other", stage: null },
];

/** The status id for a profile's category and stage (a student with no stage counts as a college student). */
export function statusOf(userType: UserType | "", stage: EducationStage | "" | null): string {
  if (userType === "student") return stage || "college";
  return userType || "";
}

export const USER_TYPES: { id: UserType; label: string }[] = [
  { id: "student", label: "Student" },
  { id: "working_professional", label: "Working professional" },
  { id: "entrepreneur", label: "Entrepreneur" },
  { id: "researcher", label: "Researcher" },
  { id: "enthusiast", label: "Semiconductor enthusiast" },
  { id: "other", label: "Other" },
];

/** Labels for the categories of earlier profiles too, so nothing shows as a raw id. */
export const USER_TYPE_LABEL: Record<UserType, string> = {
  student: "Student",
  working_professional: "Working professional",
  entrepreneur: "Entrepreneur",
  researcher: "Researcher",
  enthusiast: "Semiconductor enthusiast",
  other: "Other",
  educator: "Educator",
  engineer: "Engineer",
  industry_professional: "Industry professional",
  hobbyist: "Hobbyist",
};

/** Ids match the learning categories where one exists. */
export const INTERESTS = [
  { id: "fundamentals", label: "Semiconductor fundamentals" },
  { id: "electronics", label: "Electronics" },
  { id: "vlsi", label: "VLSI" },
  { id: "rtl-verilog", label: "RTL and Verilog" },
  { id: "chip-architecture", label: "Chip architecture" },
  { id: "manufacturing", label: "Semiconductor manufacturing" },
  { id: "transistors", label: "Transistors" },
  { id: "packaging", label: "Packaging" },
  { id: "testing", label: "Testing" },
  { id: "materials", label: "Semiconductor materials" },
  { id: "supply-chain", label: "Semiconductor supply chain" },
] as const;

/** Interests chosen before December 2026 stay valid and shown, but are no longer offered. */
export const LEGACY_INTERESTS = [
  { id: "chip-design", label: "Chip design" },
  { id: "ai-chips", label: "AI chips" },
] as const;

export const LEARNING_GOALS = [
  { id: "semiconductor-basics", label: "Understand semiconductor basics" },
  { id: "vlsi-career", label: "Prepare for VLSI careers" },
  { id: "learn-chip-design", label: "Learn chip design" },
  { id: "understand-manufacturing", label: "Understand manufacturing" },
  { id: "build-projects", label: "Build practical projects" },
  { id: "interview-prep", label: "Prepare for interviews" },
  { id: "india-careers", label: "Explore semiconductor careers in India" },
] as const;

/** Goals chosen earlier stay valid; they are no longer offered. */
export const LEGACY_GOALS = [
  { id: "how-chips-work", label: "Understand how chips work" },
  { id: "learn-manufacturing", label: "Learn semiconductor manufacturing" },
  { id: "transistor-technology", label: "Study transistor technology" },
  { id: "learn-vlsi", label: "Learn VLSI" },
  { id: "explore-packaging", label: "Explore packaging" },
  { id: "enter-industry", label: "Enter the semiconductor industry" },
  { id: "professional-knowledge", label: "Improve professional knowledge" },
  { id: "research", label: "Research and academic learning" },
] as const;

export const EXPERIENCE_LEVELS: { id: ExperienceLevel; label: string; hint: string }[] = [
  { id: "beginner", label: "Beginner", hint: "New to semiconductors" },
  { id: "intermediate", label: "Intermediate", hint: "Know the basics" },
  { id: "advanced", label: "Advanced", hint: "Study or work in the field" },
  { id: "expert", label: "Expert", hint: "Deep professional experience" },
];

const INTEREST_IDS = new Set<string>([...INTERESTS, ...LEGACY_INTERESTS].map((i) => i.id));
const GOAL_IDS = new Set<string>([...LEARNING_GOALS, ...LEGACY_GOALS].map((g) => g.id));

/** Everything the onboarding and settings forms edit. All but the username are optional. */
export interface ProfileForm {
  first_name: string;
  last_name: string;
  username: string;
  avatar_url: string | null;
  user_type: UserType | "";
  institution: string;
  education_stage: EducationStage | "";
  course: string;
  field_of_study: string;
  branch: string;
  current_year: string;
  graduation_year: string;
  company: string;
  job_title: string;
  industry: string;
  years_of_experience: string;
  startup_name: string;
  business_interest: string;
  research_field: string;
  areas_of_interest: string[];
  learning_goals: string[];
  experience_level: ExperienceLevel | "";
  profile_visibility: "public" | "private";
  show_company: boolean;
  show_institution: boolean;
  show_job_title: boolean;
}

export type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

const str = (v: string | null | undefined) => v ?? "";
const strArray = (v: unknown, allowed: Set<string>) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && allowed.has(x)) : []);

export function formFromProfile(p: Partial<ProfileRow> | null | undefined): ProfileForm {
  return {
    first_name: str(p?.first_name),
    last_name: str(p?.last_name),
    username: str(p?.username),
    avatar_url: p?.avatar_url ?? null,
    user_type: p?.user_type ?? "",
    institution: str(p?.institution),
    education_stage: (p?.education_stage as EducationStage | null | undefined) ?? "",
    course: str(p?.course),
    field_of_study: str(p?.field_of_study),
    branch: str(p?.branch),
    current_year: p?.current_year != null ? String(p.current_year) : "",
    graduation_year: p?.graduation_year != null ? String(p.graduation_year) : "",
    company: str(p?.company),
    job_title: str(p?.job_title),
    industry: str(p?.industry),
    years_of_experience: p?.years_of_experience != null ? String(p.years_of_experience) : "",
    startup_name: str(p?.startup_name),
    business_interest: str(p?.business_interest),
    research_field: str(p?.research_field),
    areas_of_interest: strArray(p?.areas_of_interest, INTEREST_IDS),
    learning_goals: strArray(p?.learning_goals, GOAL_IDS),
    experience_level: p?.experience_level ?? "",
    // "members" from an earlier version is shown as private: the form offers public or private.
    profile_visibility: p?.profile_visibility === "public" ? "public" : "private",
    show_company: !!p?.show_company,
    show_institution: !!p?.show_institution,
    show_job_title: !!p?.show_job_title,
  };
}

export const USERNAME_RULE = "3 to 30 characters: lowercase letters, numbers and underscores.";

export function normalizeUsername(v: string): string {
  return v.trim().toLowerCase();
}

export function usernameError(v: string): string | null {
  const u = normalizeUsername(v);
  if (!u) return "Choose a username.";
  if (!/^[a-z0-9_]{3,30}$/.test(u)) return USERNAME_RULE;
  return null;
}

export type FormErrors = Partial<Record<keyof ProfileForm, string>>;

const LIMITS: Partial<Record<keyof ProfileForm, number>> = {
  first_name: 80,
  last_name: 80,
  institution: 160,
  course: 160,
  field_of_study: 160,
  branch: 160,
  company: 160,
  job_title: 160,
  industry: 160,
  startup_name: 160,
  business_interest: 300,
  research_field: 160,
};

/** Field errors, or an empty object when the form can be saved. */
export function validateProfile(f: ProfileForm): FormErrors {
  const e: FormErrors = {};
  const u = usernameError(f.username);
  if (u) e.username = u;
  for (const [k, max] of Object.entries(LIMITS) as [keyof ProfileForm, number][]) {
    const v = f[k];
    if (typeof v === "string" && v.trim().length > max) e[k] = `At most ${max} characters.`;
  }
  if (f.graduation_year.trim()) {
    const y = Number(f.graduation_year);
    if (!Number.isInteger(y) || y < 1950 || y > 2100) e.graduation_year = "A year between 1950 and 2100.";
  }
  if (f.current_year.trim()) {
    const y = Number(f.current_year);
    if (!Number.isInteger(y) || y < 1 || y > 12) e.current_year = "A whole number from 1 to 12.";
  }
  if (f.years_of_experience.trim()) {
    const y = Number(f.years_of_experience);
    if (!Number.isInteger(y) || y < 0 || y > 70) e.years_of_experience = "A whole number of years, 0 to 70.";
  }
  return e;
}

const clean = (v: string) => {
  const t = v.trim().replace(/\s+/g, " ");
  return t ? t : null;
};
const int = (v: string) => (v.trim() ? Number(v) : null);

/**
 * The profile update for a valid form. Category-specific answers are kept only
 * for the chosen category, so switching category does not leave old answers
 * behind. Never includes the id, email or anything the user can't edit.
 */
export function profileUpdate(f: ProfileForm, opts: { completeOnboarding?: boolean } = {}): TablesUpdate<"profiles"> {
  const t = f.user_type;
  const student = t === "student";
  const pro = t === "working_professional";
  const founder = t === "entrepreneur";
  const researcher = t === "researcher";
  const row: TablesUpdate<"profiles"> = {
    first_name: clean(f.first_name),
    last_name: clean(f.last_name),
    username: normalizeUsername(f.username),
    avatar_url: f.avatar_url,
    user_type: t || null,
    institution: student || researcher ? clean(f.institution) : null,
    course: student ? clean(f.course) : null,
    education_stage: student ? f.education_stage || "college" : null,
    field_of_study: student ? clean(f.field_of_study) : null,
    branch: student ? clean(f.branch) : null,
    current_year: student ? int(f.current_year) : null,
    graduation_year: student ? int(f.graduation_year) : null,
    company: pro ? clean(f.company) : founder ? clean(f.startup_name) : null,
    job_title: pro ? clean(f.job_title) : null,
    industry: pro ? clean(f.industry) : null,
    years_of_experience: pro ? int(f.years_of_experience) : null,
    startup_name: founder ? clean(f.startup_name) : null,
    business_interest: founder ? clean(f.business_interest) : null,
    research_field: researcher ? clean(f.research_field) : null,
    areas_of_interest: f.areas_of_interest.filter((x) => INTEREST_IDS.has(x)),
    learning_goals: f.learning_goals.filter((x) => GOAL_IDS.has(x)),
    experience_level: f.experience_level || null,
    profile_visibility: f.profile_visibility,
    show_company: f.profile_visibility === "public" && f.show_company,
    show_institution: f.profile_visibility === "public" && f.show_institution,
    show_job_title: f.profile_visibility === "public" && f.show_job_title,
  };
  if (opts.completeOnboarding) row.onboarding_completed = true;
  return row;
}

/** A username suggestion from the name or email, for the onboarding form. */
export function suggestUsername(first: string, last: string, email?: string | null): string {
  const base = `${first}${last ? `_${last}` : ""}` || (email ?? "").split("@")[0] || "";
  const s = base
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return s.length >= 3 ? s : s ? `${s}_learner`.slice(0, 30) : "";
}

export function displayName(p: Pick<ProfileRow, "first_name" | "last_name" | "username"> | null | undefined, fallback = "Learner"): string {
  const n = [p?.first_name, p?.last_name].filter(Boolean).join(" ").trim();
  return n || p?.username || fallback;
}
