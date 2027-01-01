/**
 * What the course pages ask the database (migration 30, docs/COURSES_AND_CLASSROOMS.md). As in api.ts, the rules are the
 * database's: `can` only decides which buttons a page shows.
 */
import type { Tables } from "@/lib/supabase/database.types";
import { ask, PAGE, wrote, type ActivityItem, type Answer, type Db, type Institution, type Page } from "./api";

export type Course = Tables<"courses">;
export type Section = Tables<"course_sections">;
export type Topic = Tables<"course_topics">;
export type Material = Tables<"course_resources">;
export type Announcement = Tables<"course_announcements">;
export type JoinCode = Tables<"course_join_codes">;

export type Capability = "view" | "view_students" | "manage_enrolments" | "manage_announcements" | "manage_resources" | "manage_course" | "assign_assistants" | "manage_staff" | "manage_activities" | "grade" | "release_grades";
export interface Rights {
  course: Capability[];
  sections: Record<string, Capability[]>;
  admin: boolean;
  student: boolean;
}
/** In a section, or in the whole course when there is no section. */
export const can = (r: Rights, c: Capability, section?: string | null) => r.course.includes(c) || (!!section && !!r.sections[section]?.includes(c));
/** In the course or in at least one section. */
export const canSomewhere = (r: Rights, c: Capability) => r.course.includes(c) || Object.values(r.sections).some((s) => s.includes(c));
export const isStaff = (r: Rights) => canSomewhere(r, "view");

// ------------------------------------------------------------------ lists of courses
export interface CourseRow {
  id: string;
  code: string;
  title: string;
  status: string;
  institution_id: string;
  institution: string;
  department: string | null;
  term: string | null;
  academic_year: string | null;
  thumbnail_path: string | null;
  teachers: string[];
  sections: number;
  students: number;
  requests: number;
}
export interface CourseFilter {
  institution?: string;
  status?: string;
  term?: string;
  department?: string;
  search?: string;
}
export const listMyCourses = (db: Db, f: CourseFilter, page = 0) =>
  ask<Page<CourseRow>>(
    db.rpc("academic_list_courses", {
      p_institution: f.institution || undefined,
      p_status: f.status || undefined,
      p_term: f.term || undefined,
      p_department: f.department || undefined,
      p_search: f.search || undefined,
      p_limit: PAGE,
      p_offset: page * PAGE,
    }),
  );

export interface StudentCourse {
  id: string;
  code: string;
  title: string;
  status: string;
  institution: string;
  term: string | null;
  academic_year: string | null;
  thumbnail_path: string | null;
  teachers: string[];
  section: string | null;
  room: string | null;
  schedule: string | null;
  enrolment: string;
  total: number;
  done: number;
}
export interface StudentCourses {
  courses: StudentCourse[];
  waiting: Array<{ id: string; code: string; title: string; institution: string; asked_at: string }>;
}
export const studentCourses = (db: Db) => ask<StudentCourses>(db.rpc("academic_student_courses"));
export interface StudentItems {
  announcements: Array<{ id: string; course_id: string; title: string; body: string; at: string }>;
  materials: Array<{ id: string; course_id: string; title: string; kind: string; category: string | null; at: string }>;
  upcoming: Array<{ id: string; kind: "assignment" | "quiz" | "exam"; course_id: string; title: string; at: string }>;
}
export const studentItems = (db: Db, course?: string) => ask<StudentItems>(db.rpc("academic_student_items", { p_course: course }));

// ------------------------------------------------------------------ one course
export interface OpenedCourse {
  course: Course;
  institution: Pick<Institution, "id" | "name" | "email_domain" | "join_codes_enabled"> | null;
  department: string | null;
  term: string | null;
  sections: Section[];
  rights: Rights;
}
/** null when it doesn't exist or the caller may not see it: the two look the same on purpose. */
export async function openCourse(db: Db, id: string): Promise<Answer<OpenedCourse | null>> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { data: null, error: null };
  const [c, r, s] = await Promise.all([
    ask<Course | null>(db.from("courses").select("*").eq("id", id).maybeSingle()),
    ask<Rights>(db.rpc("academic_course_rights", { p_course: id })),
    ask<Section[]>(db.from("course_sections").select("*").eq("course_id", id).order("name")),
  ]);
  const bad = c.error ?? r.error ?? s.error;
  if (bad !== null) return { data: null, error: bad };
  if (!c.data || !r.data) return { data: null, error: null };
  const course = c.data;
  const [i, d, t] = await Promise.all([
    ask<OpenedCourse["institution"]>(db.from("institutions").select("id, name, email_domain, join_codes_enabled").eq("id", course.institution_id).maybeSingle()),
    course.department_id ? ask<{ name: string } | null>(db.from("departments").select("name").eq("id", course.department_id).maybeSingle()) : null,
    course.term_id ? ask<{ name: string; academic_year: string } | null>(db.from("academic_terms").select("name, academic_year").eq("id", course.term_id).maybeSingle()) : null,
  ]);
  return {
    data: { course, institution: i.data, department: d?.data?.name ?? null, term: t?.data ? `${t.data.name}, ${t.data.academic_year}` : null, sections: s.data!, rights: r.data },
    error: null,
  };
}

export interface CourseInput {
  code: string;
  title: string;
  description: string;
  department: string;
  term: string;
  starts_on: string;
  ends_on: string;
  status: string;
}
export const createCourse = (db: Db, institution: string, v: CourseInput) =>
  ask<string>(
    db.rpc("academic_create_course", {
      p_institution: institution,
      p_code: v.code.trim(),
      p_title: v.title.trim(),
      p_description: v.description.trim() || undefined,
      p_department: v.department || undefined,
      p_term: v.term || undefined,
      p_starts_on: v.starts_on || undefined,
      p_ends_on: v.ends_on || undefined,
      p_status: v.status,
    }),
    "The course couldn't be added. Check the form and try again.",
  );
export const saveCourse = (db: Db, id: string, v: Partial<Pick<Course, "code" | "title" | "description" | "department_id" | "term_id" | "starts_on" | "ends_on" | "status" | "thumbnail_path">>) =>
  wrote(db.from("courses").update(v).eq("id", id).select("id"));
export const deleteCourse = (db: Db, id: string) => wrote(db.from("courses").delete().eq("id", id).select("id"));

export interface CourseNumbers {
  sections: number;
  teachers: number;
  students: number;
  requests: number;
  topics: number;
  materials: number;
  announcements: number;
  assignments: number;
  quizzes: number;
  exams: number;
}
export const courseNumbers = (db: Db, id: string) => ask<CourseNumbers>(db.rpc("academic_course_overview", { p_course: id }));
export const courseActivity = (db: Db, id: string, before?: number, limit = 30) => ask<ActivityItem[]>(db.rpc("academic_course_activity", { p_course: id, p_before: before, p_limit: limit }));

// ------------------------------------------------------------------ sections and teachers
export type SectionInput = Pick<Section, "name" | "room" | "schedule" | "capacity" | "starts_on" | "ends_on" | "status">;
export const saveSection = (db: Db, course: Course, id: string | null, v: SectionInput) =>
  wrote(id ? db.from("course_sections").update(v).eq("id", id).select("id") : db.from("course_sections").insert({ institution_id: course.institution_id, course_id: course.id, ...v }).select("id"));
export const deleteSection = (db: Db, id: string) => wrote(db.from("course_sections").delete().eq("id", id).select("id"));

export interface StaffRow {
  id: string;
  membership_id: string;
  name: string | null;
  email: string | null;
  role: "instructor" | "teaching_assistant";
  section_id: string | null;
  section: string | null;
  permissions: string[];
  member_active: boolean;
  is_me: boolean;
}
export const listStaff = (db: Db, course: string) => ask<StaffRow[]>(db.rpc("academic_list_course_staff", { p_course: course }));
export const assignStaff = (db: Db, course: string, member: string, role: string, section: string | null, permissions: string[]) =>
  ask<string>(db.rpc("academic_assign_staff", { p_course: course, p_membership: member, p_role: role, p_section: section ?? undefined, p_permissions: permissions }));
export const removeStaff = (db: Db, id: string) => ask<null>(db.rpc("academic_remove_staff", { p_staff: id }));

// ------------------------------------------------------------------ students
export interface Person {
  id: string;
  name: string | null;
  roll_number: string | null;
  academic_year: string | null;
  department: string | null;
  email: string | null;
  enrolment: string | null;
  section: string | null;
}
export const directory = (db: Db, course: string, role: string, f: { section?: string | null; search?: string; department?: string; year?: string }, page = 0) =>
  ask<Page<Person>>(
    db.rpc("academic_course_directory", {
      p_course: course,
      p_role: role,
      p_section: f.section || undefined,
      p_search: f.search || undefined,
      p_department: f.department || undefined,
      p_academic_year: f.year || undefined,
      p_limit: PAGE,
      p_offset: page * PAGE,
    }),
  );
export interface Enrolment {
  id: string;
  name: string | null;
  roll_number: string | null;
  email: string | null;
  section_id: string | null;
  section: string | null;
  status: string;
  source: string;
  enrolled_at: string;
  member_active: boolean;
  done: number;
}
export const listEnrolments = (db: Db, course: string, f: { section?: string; status?: string; search?: string }, page = 0) =>
  ask<Page<Enrolment>>(
    db.rpc("academic_list_enrolments", { p_course: course, p_section: f.section || undefined, p_status: f.status || undefined, p_search: f.search || undefined, p_limit: PAGE, p_offset: page * PAGE }),
  );
export const enrolStudents = (db: Db, course: string, members: string[], section: string | null) =>
  ask<{ enrolled: number; refused: Array<{ id: string; message: string }> }>(db.rpc("academic_enrol_students", { p_course: course, p_memberships: members, p_section: section ?? undefined }));
export interface EnrolReport {
  committed: boolean;
  ready: number;
  total: number;
  rows: Array<{ line: number; text: string; name: string | null; result: "ready" | "enrolled" | "duplicate" | "error"; message: string | null }>;
}
export const enrolList = (db: Db, course: string, lines: string[], section: string | null, commit: boolean) =>
  ask<EnrolReport>(db.rpc("academic_enrol_list", { p_course: course, p_lines: lines, p_section: section ?? undefined, p_commit: commit }));
export const updateEnrolments = (db: Db, ids: string[], v: { status?: string; section?: string }) => ask<number>(db.rpc("academic_update_enrolments", { p_enrolments: ids, p_status: v.status, p_section: v.section }));

export const listCodes = (db: Db, course: string) =>
  ask<JoinCode[]>(db.from("course_join_codes").select("*").eq("course_id", course).eq("status", "active").gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(50));
export const createCode = (db: Db, course: string, v: { section: string | null; days: number; approval: boolean; uses: number | null }) =>
  ask<string>(
    db.rpc("academic_create_join_code", {
      p_course: course,
      p_section: v.section ?? undefined,
      p_expires_at: new Date(Date.now() + v.days * 86_400_000).toISOString(),
      p_max_uses: v.uses ?? undefined,
      p_requires_approval: v.approval,
    }),
  );
export const revokeCode = (db: Db, id: string) => ask<null>(db.rpc("academic_revoke_join_code", { p_code_id: id }));
export interface JoinAnswer {
  status: "joined" | "waiting" | "already" | "invalid" | "refused";
  course_id?: string;
  waiting?: boolean;
  message?: string;
}
export const joinCourse = (db: Db, code: string) => ask<JoinAnswer>(db.rpc("academic_join_course", { p_code: code }));
/** "ABCDE-FGHJK", as a person reads it out. Spaces, dashes and small letters don't matter when it is typed. */
export const showCode = (c: string) => (c.length === 10 ? `${c.slice(0, 5)}-${c.slice(5)}` : c);
export const tidyCode = (c: string) => c.replace(/[\s-]/g, "").toUpperCase();

// ------------------------------------------------------------------ topics, materials, announcements
export const listTopics = (db: Db, course: string) => ask<Topic[]>(db.from("course_topics").select("*").eq("course_id", course).order("position").order("created_at"));
export const saveTopic = (db: Db, course: Course, id: string | null, v: { title?: string; description?: string | null; status?: string; position?: number }) =>
  wrote(id ? db.from("course_topics").update(v).eq("id", id).select("id") : db.from("course_topics").insert({ institution_id: course.institution_id, course_id: course.id, title: v.title ?? "", ...v }).select("id"));
export const deleteTopic = (db: Db, id: string) => wrote(db.from("course_topics").delete().eq("id", id).select("id"));
export const orderTopics = (db: Db, course: string, ids: string[]) => ask<null>(db.rpc("academic_order_topics", { p_course: course, p_topics: ids }));

export const listMaterials = (db: Db, course: string) => ask<Material[]>(db.from("course_resources").select("*").eq("course_id", course).order("position").order("created_at").limit(1000));
export type MaterialInput = Pick<Material, "kind" | "title" | "description" | "category" | "topic_id" | "section_id" | "status" | "body" | "url" | "file_path" | "file_name">;
export const saveMaterial = (db: Db, course: Pick<Course, "id" | "institution_id">, id: string | null, v: Partial<MaterialInput>) =>
  wrote(id ? db.from("course_resources").update(v).eq("id", id).select("id") : db.from("course_resources").insert({ institution_id: course.institution_id, course_id: course.id, kind: "note", title: "", ...v }).select("id"));
export const deleteMaterialRow = (db: Db, id: string) => wrote(db.from("course_resources").delete().eq("id", id).select("id"));
export const listDone = (db: Db, course: string) => ask<Array<{ resource_id: string }>>(db.from("course_resource_progress").select("resource_id").eq("course_id", course));
export const markDone = (db: Db, material: string, done: boolean) => ask<null>(db.rpc("academic_mark_resource", { p_resource: material, p_done: done }));

export const listAnnouncements = (db: Db, course: string) => ask<Announcement[]>(db.from("course_announcements").select("*").eq("course_id", course).order("created_at", { ascending: false }).limit(500));
export const saveAnnouncement = (db: Db, course: Course, id: string | null, v: Partial<Pick<Announcement, "title" | "body" | "section_id" | "status">>) =>
  wrote(id ? db.from("course_announcements").update(v).eq("id", id).select("id") : db.from("course_announcements").insert({ institution_id: course.institution_id, course_id: course.id, title: "", ...v }).select("id"));
export const deleteAnnouncement = (db: Db, id: string) => wrote(db.from("course_announcements").delete().eq("id", id).select("id"));
