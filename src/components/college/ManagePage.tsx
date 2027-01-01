"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { AuthCard, PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { listDepartments, listTerms, myColleges, type Answer, type Db, type Department, type Institution, type Term } from "@/lib/college/api";
import { COLLEGE, newCourseHref } from "@/lib/college/routes";
import { collegeStatus } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { CourseList } from "./courses/CourseList";
import { ActivityTab } from "./manage/ActivityTab";
import { AnalyticsTab } from "./manage/AnalyticsTab";
import { DepartmentsTab } from "./manage/DepartmentsTab";
import { InvitationsTab } from "./manage/InvitationsTab";
import { OverviewTab } from "./manage/OverviewTab";
import { PeopleTab } from "./manage/PeopleTab";
import { SettingsTab } from "./manage/SettingsTab";
import { TermsTab } from "./manage/TermsTab";
import { CollegeLogo, Panel, useLoad } from "./ui";

/** What every tab gets. */
export interface College {
  db: Db;
  institution: Institution;
  /** The administrator of the whole college, or of the departments in `departments` only. */
  whole: boolean;
  departments: Department[];
  terms: Term[];
  reload: () => void;
  go: (tab: TabId) => void;
}

const TABS = [
  { id: "overview", label: "Overview", whole: true },
  { id: "students", label: "Students", whole: false },
  { id: "staff", label: "Teachers and staff", whole: false },
  { id: "courses", label: "Courses", whole: false },
  { id: "invitations", label: "Invitations", whole: false },
  { id: "analytics", label: "Analytics", whole: false },
  { id: "departments", label: "Departments", whole: true },
  { id: "terms", label: "Academic years", whole: true },
  { id: "activity", label: "Activity", whole: true },
  { id: "settings", label: "Details and settings", whole: true },
] as const;
export type TabId = (typeof TABS)[number]["id"];

export function ManagePage() {
  return (
    <RequireAccount>
      <Manage />
    </RequireAccount>
  );
}

interface Loaded {
  institution: Institution | null;
  whole: boolean;
  departments: Department[];
  terms: Term[];
}

/** Which college this is and what the person runs there. The database decides again for everything a tab does. */
async function load(db: Db, userId: string, asked: string | null): Promise<Answer<Loaded>> {
  const mine = await myColleges(db, userId);
  if (mine.error !== null) return mine;
  const runs = mine.data.memberships.filter((m) => m.status === "active" && (m.role === "institution_admin" || m.role === "department_admin"));
  const open = (id: string) => mine.data!.institutions.find((i) => i.id === id && i.status === "approved");
  const id = asked ?? runs.find((m) => open(m.institution_id))?.institution_id;
  const rows = runs.filter((m) => m.institution_id === id);
  const institution = (id && mine.data.institutions.find((i) => i.id === id)) || null;
  const none = { whole: false, departments: [], terms: [] };
  if (!rows.length || !institution) return { data: { institution: null, ...none }, error: null };
  if (institution.status !== "approved") return { data: { institution, ...none }, error: null };
  const whole = rows.some((m) => m.role === "institution_admin");
  const [d, t] = await Promise.all([listDepartments(db, institution.id), listTerms(db, institution.id)]);
  if (d.error !== null) return d;
  if (t.error !== null) return t;
  return { data: { institution, whole, departments: whole ? d.data : d.data.filter((x) => rows.some((m) => m.department_id === x.id)), terms: t.data }, error: null };
}

function Manage() {
  const { db, user } = useAuth();
  const [query, setQuery] = useState<{ id: string | null; tab: string | null } | null>(null);
  useEffect(() => {
    const read = () => {
      const q = new URLSearchParams(window.location.search);
      setQuery({ id: q.get("id"), tab: q.get("tab") });
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const { data, error, reload } = useLoad(db && user && query ? () => load(db, user.id, query.id) : null, `${user?.id}:${query?.id}`);

  const tabs = useMemo(() => TABS.filter((t) => data?.whole || !t.whole), [data?.whole]);
  if (!data || !query) return error ? <Container className="py-12"><ErrorState title="The college couldn't be loaded" description={error} onRetry={() => void reload()} /></Container> : <PageSpinner label="Loading the college" />;
  const c = data.institution;
  if (!c)
    return (
      <AuthCard title="You don't manage this college">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">Only its administrators can open this page. If you should be one, ask the college&apos;s administrator to invite you.</p>
          <ButtonLink href={COLLEGE.home}>My colleges</ButtonLink>
        </div>
      </AuthCard>
    );
  if (c.status !== "approved" || !db)
    return (
      <AuthCard title={c.name}>
        <div className="space-y-4 text-sm" data-testid="college-closed">
          <p className="font-medium">{collegeStatus(c.status).label}</p>
          <p className="text-muted-foreground">{c.status_note ? `${c.status_note} ` : ""}The college is closed for now. Nothing was deleted, and it can be opened again.</p>
          <ButtonLink href={COLLEGE.home}>My colleges</ButtonLink>
        </div>
      </AuthCard>
    );
  const current: TabId = tabs.find((t) => t.id === query.tab)?.id ?? tabs[0].id;
  const go = (tab: TabId) => {
    const q = new URLSearchParams({ id: c.id, tab });
    window.history.pushState(window.history.state, "", `${window.location.pathname}?${q}`);
    setQuery({ id: c.id, tab });
  };
  const college: College = { db, institution: c, whole: data.whole, departments: data.departments, terms: data.terms, reload: () => void reload(), go };

  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="manage">
      <div className="flex items-center gap-4">
        <CollegeLogo db={db} path={c.logo_path} name={c.name} size={56} />
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">
            <Link href={COLLEGE.home} className="hover:text-foreground hover:underline">
              My colleges
            </Link>
          </p>
          <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{c.name}</h1>
          {!data.whole && <p className="text-sm text-muted-foreground">{data.departments.map((d) => d.name).join(", ")}</p>}
        </div>
      </div>
      <nav aria-label="College administration" className="flex flex-wrap gap-1.5" data-testid="manage-nav">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-current={t.id === current ? "page" : undefined}
            onClick={() => go(t.id)}
            className={cn("rounded-full border px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", t.id === current ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}
            data-testid={`tab-${t.id}`}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {current === "overview" && <OverviewTab {...college} />}
      {current === "students" && <PeopleTab key="students" kind="students" {...college} />}
      {current === "staff" && <PeopleTab key="staff" kind="staff" {...college} />}
      {current === "courses" && (
        <Panel
          title="Courses"
          testId="courses"
          action={
            <ButtonLink href={newCourseHref(c.id)} size="sm" data-testid="new-course">
              Add a course
            </ButtonLink>
          }
        >
          <CourseList db={db} institution={c.id} departments={data.departments} terms={data.terms} create />
        </Panel>
      )}
      {current === "invitations" && <InvitationsTab {...college} />}
      {current === "analytics" && <AnalyticsTab {...college} />}
      {current === "departments" && <DepartmentsTab {...college} />}
      {current === "terms" && <TermsTab {...college} />}
      {current === "activity" && <ActivityTab {...college} />}
      {current === "settings" && <SettingsTab {...college} />}
    </Container>
  );
}
