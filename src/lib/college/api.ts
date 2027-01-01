/**
 * Everything the college pages ask the database. The rules are the database's (migrations 26 to 30): these functions only
 * give the answers a type and the errors plain words. What a page hides or shows protects nothing.
 */
import type { Json, Tables } from "@/lib/supabase/database.types";
import type { SemitreeSupabase } from "@/lib/supabase/client";

export type Db = SemitreeSupabase;
export type Institution = Tables<"institutions">;
export type Contact = Tables<"institution_contacts">;
export type Department = Tables<"departments">;
export type Term = Tables<"academic_terms">;
export type NotificationRow = Pick<Tables<"notifications">, "id" | "kind" | "institution_id" | "data" | "read_at" | "created_at">;

export type Answer<T> = { data: T; error: null } | { data: null; error: string };

interface DbError {
  message?: string;
  code?: string;
}
const NOT_REACHED = "Couldn't reach Semitree. Check your connection and try again.";
export const NO_ANSWER = "Semitree didn't answer in time. Check your connection, look whether it was saved, and try again.";
/** The change may have been made although we got no answer, so nothing that belongs to it may be cleaned up. */
export const maybeSaved = (error: string) => error === NOT_REACHED || error === NO_ANSWER;

/** Our own functions raise plain sentences, which are shown as they are. PostgreSQL's words never are. */
export function plainError(e: DbError | null | undefined, fallback = "That didn't work. Please try again."): string {
  const m = e?.message ?? "";
  if (/^[A-Z].*[.]$/.test(m) && !/violates|permission denied|syntax/i.test(m) && ["42501", "23514", "23505", "23503", "P0001", "54000", "PT429"].includes(e?.code ?? "")) return m;
  if (/fetch|network/i.test(m)) return NOT_REACHED;
  if (e?.code === "23505") return "That already exists.";
  if (e?.code === "23503") return "It is still in use, so it can't be deleted.";
  if (e?.code === "42501") return "You don't have permission to do that.";
  if (e?.code === "PGRST202" || e?.code === "PGRST205" || e?.code === "42883") return "This isn't available yet.";
  return fallback;
}
/** Nothing on these pages takes this long. Without a limit a connection that hangs would leave "Saving…" on the screen for ever. */
const PATIENCE_MS = 60_000;

export async function ask<T>(q: PromiseLike<{ data: unknown; error: DbError | null }>, fallback?: string): Promise<Answer<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), PATIENCE_MS)));
    const r = await Promise.race([q, late]);
    if (r === "late") return { data: null, error: NO_ANSWER };
    const { data, error } = r;
    return error ? { data: null, error: plainError(error, fallback) } : { data: data as T, error: null };
  } catch {
    return { data: null, error: plainError({ message: "fetch" }) };
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------ a person's own view
export interface MyMembership {
  id: string;
  institution_id: string;
  role: string;
  status: string;
  department_id: string | null;
  roll_number: string | null;
  academic_year: string | null;
}
export interface MyInvitation {
  id: string;
  institution_id: string;
  institution_name: string;
  role: string;
  department_name: string | null;
  expires_at: string;
}
export interface MyColleges {
  memberships: MyMembership[];
  institutions: Institution[];
  invitations: MyInvitation[];
  notifications: NotificationRow[];
  semitreeAdmin: boolean;
}
export async function myColleges(db: Db, userId: string): Promise<Answer<MyColleges>> {
  const [m, i, v, n, a] = await Promise.all([
    // Administrators may read everybody's rows: ask for one's own.
    ask<MyMembership[]>(db.from("institution_memberships").select("id, institution_id, role, status, department_id, roll_number, academic_year").eq("user_id", userId)),
    ask<Institution[]>(db.from("institutions").select("*").order("created_at", { ascending: false }).limit(200)),
    ask<MyInvitation[]>(db.rpc("academic_my_invitations")),
    ask<NotificationRow[]>(db.from("notifications").select("id, kind, institution_id, data, read_at, created_at").order("created_at", { ascending: false }).limit(30)),
    ask<boolean>(db.rpc("academic_is_platform_admin")),
  ]);
  const bad = m.error ?? i.error ?? v.error ?? n.error ?? a.error;
  if (bad !== null) return { data: null, error: bad };
  return { data: { memberships: m.data!, institutions: i.data!, invitations: v.data!, notifications: n.data!, semitreeAdmin: a.data! }, error: null };
}
export const answerInvitation = (db: Db, id: string, accept: boolean) => ask<string | null>(db.rpc("academic_answer_invitation", { p_invitation: id, p_accept: accept }));
export const markNotificationsRead = (db: Db, ids: string[]) => ask<null>(db.from("notifications").update({ read_at: new Date().toISOString() }).in("id", ids));

// ------------------------------------------------------------------ applications
export interface Application {
  name: string;
  official_email: string;
  website: string;
  country: string;
  state: string;
  city: string;
  address: string;
  type: string;
  contact_name: string;
  contact_email: string;
}
export const applyForCollege = (db: Db, a: Application) =>
  ask<string>(
    db.rpc("academic_apply_institution", {
      p_name: a.name,
      p_country: a.country,
      p_official_email: a.official_email,
      p_contact_name: a.contact_name,
      p_contact_email: a.contact_email,
      p_website: a.website,
      p_state: a.state,
      p_city: a.city,
      p_address: a.address,
      p_type: a.type,
    }),
    "Your application couldn't be sent. Check the form and try again.",
  );
export const withdrawApplication = (db: Db, id: string) => ask<null>(db.rpc("academic_withdraw_application", { p_institution: id }));
export const getInstitution = (db: Db, id: string) => ask<Institution | null>(db.from("institutions").select("*").eq("id", id).maybeSingle());
export const getContact = (db: Db, id: string) => ask<Contact | null>(db.from("institution_contacts").select("*").eq("institution_id", id).maybeSingle());

export interface NewLink {
  id: string;
  email: string;
  expires_at: string;
  token: string;
}
export interface ReviewItem extends Institution {
  contact: Pick<Contact, "official_email" | "contact_name" | "contact_email"> | null;
  applicant: { email: string | null; confirmed: boolean; name: string | null; is_official: boolean };
  admins: number;
  admin_invitation: { id: string; email: string; expires_at: string } | null;
  similar: Array<{ name: string; status: string }>;
}
export const reviewList = (db: Db, status: string) => ask<ReviewItem[]>(db.rpc("academic_review_list", { p_status: status }));
export const reviewCollege = (db: Db, id: string, status: string, o: { note?: string; domain?: string; admin?: "applicant" | "official" } = {}) =>
  ask<{ status: string; admin?: string; invitation?: NewLink }>(db.rpc("academic_review_institution", { p_institution: id, p_status: status, p_note: o.note, p_email_domain: o.domain, p_admin: o.admin }));

// ------------------------------------------------------------------ invitations
export interface OpenedInvitation {
  status: "open" | "expired" | "invalid" | "accepted" | "declined" | "revoked" | "closed";
  institution?: string;
  role?: string;
  department?: string | null;
  email_hint?: string;
  expires_at?: string;
  account?: "signed_out" | "other" | "unconfirmed" | "match";
}
export const openInvitation = (db: Db, token: string) => ask<OpenedInvitation>(db.rpc("academic_open_invitation", { p_token: token }));
export interface InvitationAnswer {
  status: "joined" | "accepted" | "declined" | "revoked" | "expired" | "invalid" | "closed" | "wrong_account" | "unconfirmed";
  institution_id?: string;
}
export const acceptInvitation = (db: Db, token: string, accept: boolean) => ask<InvitationAnswer>(db.rpc("academic_accept_invitation", { p_token: token, p_accept: accept }));

export interface InviteInput {
  email: string;
  role: string;
  department?: string;
  name?: string;
  roll?: string;
  year?: string;
}
export const createInvitation = (db: Db, institution: string, v: InviteInput) =>
  ask<NewLink>(
    db.rpc("academic_create_invitation", {
      p_institution: institution,
      p_email: v.email,
      p_role: v.role,
      p_department: v.department || undefined,
      p_display_name: v.name || undefined,
      p_roll_number: v.roll || undefined,
      p_academic_year: v.year || undefined,
    }),
  );
export const resendInvitation = (db: Db, id: string) => ask<NewLink>(db.rpc("academic_resend_invitation", { p_invitation: id }));
export const cancelInvitation = (db: Db, id: string) => ask<null>(db.rpc("academic_revoke_invitation", { p_invitation: id }));

// ------------------------------------------------------------------ people
export const PAGE = 50;
export interface Page<T> {
  total: number;
  rows: T[];
}
export interface Member {
  id: string;
  name: string | null;
  email: string | null;
  role: string;
  status: string;
  department_id: string | null;
  department: string | null;
  roll_number: string | null;
  academic_year: string | null;
  joined_at: string;
  account_deleted: boolean;
  is_me: boolean;
  courses: number;
}
export interface MemberFilter {
  roles: string[];
  status?: string;
  department?: string;
  year?: string;
  course?: string;
  search?: string;
}
export const listMembers = (db: Db, institution: string, f: MemberFilter, page = 0) =>
  ask<Page<Member>>(
    db.rpc("academic_list_members", {
      p_institution: institution,
      p_roles: f.roles,
      p_status: f.status || undefined,
      p_department: f.department || undefined,
      p_academic_year: f.year || undefined,
      p_course: f.course || undefined,
      p_search: f.search || undefined,
      p_limit: PAGE,
      p_offset: page * PAGE,
    }),
  );
export interface InvitationRow {
  id: string;
  email: string;
  name: string | null;
  role: string;
  department: string | null;
  roll_number: string | null;
  academic_year: string | null;
  status: string;
  created_at: string;
  expires_at: string;
  last_sent_at: string | null;
}
export const listInvitations = (db: Db, institution: string, f: { roles?: string[]; status?: string; search?: string }, page = 0) =>
  ask<Page<InvitationRow>>(db.rpc("academic_list_invitations", { p_institution: institution, p_roles: f.roles, p_status: f.status || undefined, p_search: f.search || undefined, p_limit: PAGE, p_offset: page * PAGE }));
export const setMemberStatus = (db: Db, id: string, status: "active" | "suspended" | "removed") => ask<null>(db.rpc("academic_update_membership", { p_membership: id, p_status: status }));
export const editMember = (db: Db, id: string, v: { name: string; roll: string; year: string; department?: string }) =>
  ask<null>(db.rpc("academic_edit_member", { p_membership: id, p_display_name: v.name, p_roll_number: v.roll, p_academic_year: v.year, p_department: v.department || undefined }));

export interface ReportRow {
  line: number;
  email: string;
  name: string;
  roll_number: string;
  department: string;
  academic_year: string;
  result: "ready" | "invited" | "duplicate" | "error";
  messages: string[];
  id?: string;
  token?: string;
}
export interface ImportReport {
  committed: boolean;
  total: number;
  ready: number;
  errors: number;
  duplicates: number;
  rows: ReportRow[];
}
export const importStudents = (db: Db, institution: string, rows: unknown[], commit: boolean) => ask<ImportReport>(db.rpc("academic_import_students", { p_institution: institution, p_rows: rows as Json, p_commit: commit }));

// ------------------------------------------------------------------ the college
export interface ActivityItem {
  id: number;
  at: string;
  action: "insert" | "update" | "delete";
  entity: string;
  about: string | null;
  actor: string | null;
  detail: { new?: Record<string, unknown>; old?: Record<string, unknown> };
}
export interface Overview {
  students: number;
  teachers: number;
  departments: number;
  courses: number;
  pending_invitations: number;
  expired_invitations: number;
  terms: Array<Pick<Term, "id" | "name" | "academic_year" | "starts_on" | "ends_on">>;
  activity: ActivityItem[];
}
export const getOverview = (db: Db, id: string) => ask<Overview>(db.rpc("academic_overview", { p_institution: id }));
export const getActivity = (db: Db, id: string, before?: number) => ask<ActivityItem[]>(db.rpc("academic_activity", { p_institution: id, p_before: before, p_limit: 30 }));
export const listDepartments = (db: Db, id: string) => ask<Department[]>(db.from("departments").select("*").eq("institution_id", id).order("name"));
export const listTerms = (db: Db, id: string) => ask<Term[]>(db.from("academic_terms").select("*").eq("institution_id", id).order("starts_on", { ascending: false }));
export const listCourses = (db: Db, id: string) => ask<Array<{ id: string; code: string; title: string }>>(db.from("courses").select("id, code, title").eq("institution_id", id).order("code").limit(500));

/** A write whose policy hides the row changes nothing and is no error: ask for the row back. */
export async function wrote(q: PromiseLike<{ data: unknown; error: DbError | null }>): Promise<Answer<true>> {
  const r = await ask<unknown[] | null>(q);
  if (r.error !== null) return r;
  return r.data?.length ? { data: true, error: null } : { data: null, error: "You don't have permission to do that, or it no longer exists." };
}
export const saveInstitution = (db: Db, id: string, v: Partial<Pick<Institution, "address" | "country" | "website" | "state" | "city" | "institution_type" | "logo_path" | "invitation_days" | "join_codes_enabled" | "teachers_create_courses">>) =>
  wrote(db.from("institutions").update(v).eq("id", id).select("id"));
export const saveContact = (db: Db, id: string, v: Pick<Contact, "contact_name" | "contact_email">) => wrote(db.from("institution_contacts").update(v).eq("institution_id", id).select("institution_id"));
export const saveDepartment = (db: Db, institution: string, v: { id?: string; name: string; code: string; status: string }) =>
  wrote(v.id ? db.from("departments").update({ name: v.name, code: v.code, status: v.status }).eq("id", v.id).select("id") : db.from("departments").insert({ institution_id: institution, name: v.name, code: v.code }).select("id"));
export const deleteDepartment = (db: Db, id: string) => wrote(db.from("departments").delete().eq("id", id).select("id"));
export const saveTerm = (db: Db, institution: string, v: { id?: string; academic_year: string; name: string; starts_on: string; ends_on: string; status: string }) => {
  const { id, ...rest } = v;
  return wrote(id ? db.from("academic_terms").update(rest).eq("id", id).select("id") : db.from("academic_terms").insert({ institution_id: institution, ...rest }).select("id"));
};
export const deleteTerm = (db: Db, id: string) => wrote(db.from("academic_terms").delete().eq("id", id).select("id"));

// ------------------------------------------------------------------ email (the Edge Function academic-mail)
export type MailResult = "sent" | "not_set_up" | "failed";
/** Emails invitation links, 100 at a time. The ids that went out come back, so the rest can be sent another way. */
export async function mailInvitations(db: Db, tokens: string[], onProgress?: (done: number) => void): Promise<{ result: MailResult; sent: string[] }> {
  const sent: string[] = [];
  for (let i = 0; i < tokens.length; i += 100) {
    try {
      const { data, error } = await db.functions.invoke<{ configured: boolean; sent: string[] }>("academic-mail", { body: { action: "invitations", tokens: tokens.slice(i, i + 100) } });
      if (error) {
        // 502: the provider refused. Anything else: the function isn't there.
        const status = (error as { context?: { status?: number } }).context?.status;
        return { result: status === 502 || status === 429 ? "failed" : "not_set_up", sent };
      }
      if (!data?.configured) return { result: "not_set_up", sent };
      sent.push(...data.sent);
    } catch {
      return { result: "failed", sent };
    }
    onProgress?.(Math.min(i + 100, tokens.length));
  }
  return { result: sent.length === tokens.length ? "sent" : "failed", sent };
}
/** Emails the notices that the caller's last action caused. The notifications in Semitree are there either way. */
export function mailNotices(db: Db): void {
  void db.functions.invoke("academic-mail", { body: { action: "notices" } }).catch(() => {});
}
