"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { AuthCard, PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { canSomewhere, isStaff, openCourse, type Rights } from "@/lib/college/courses";
import { COLLEGE } from "@/lib/college/routes";
import { cn } from "@/lib/utils/cn";
import { StatusBadge, useLoad } from "../ui";
import { AssignmentsTab } from "../assignments/AssignmentsTab";
import { QuestionsTab } from "../quizzes/QuestionsTab";
import { QuizzesTab } from "../quizzes/QuizzesTab";
import { CourseAnalyticsTab } from "../grades/CourseAnalyticsTab";
import { GradebookTab } from "../grades/GradebookTab";
import { ActivityTab } from "./ActivityTab";
import { AnnouncementsTab } from "./AnnouncementsTab";
import { MaterialsTab } from "./MaterialsTab";
import { OverviewTab } from "./OverviewTab";
import { SectionsTab } from "./SectionsTab";
import { SettingsTab } from "./SettingsTab";
import { CoursePicture, type CourseProps, type TabId } from "./shared";
import { StudentCourse } from "./StudentCourse";
import { StudentsTab } from "./StudentsTab";
import { TeachersTab } from "./TeachersTab";

const TABS: Array<{ id: TabId; label: string; when: (r: Rights) => boolean }> = [
  { id: "overview", label: "Overview", when: () => true },
  { id: "sections", label: "Sections", when: () => true },
  { id: "teachers", label: "Teachers", when: () => true },
  { id: "students", label: "Students", when: (r) => canSomewhere(r, "view_students") },
  { id: "materials", label: "Topics and materials", when: () => true },
  { id: "assignments", label: "Assignments", when: () => true },
  { id: "quizzes", label: "Quizzes", when: () => true },
  { id: "exams", label: "Examinations", when: () => true },
  { id: "questions", label: "Question bank", when: (r) => canSomewhere(r, "manage_activities") },
  { id: "gradebook", label: "Gradebook", when: (r) => canSomewhere(r, "grade") },
  { id: "analytics", label: "Analytics", when: (r) => canSomewhere(r, "grade") },
  { id: "announcements", label: "Announcements", when: () => true },
  { id: "activity", label: "Activity", when: (r) => r.course.includes("manage_course") },
  { id: "settings", label: "Details and settings", when: (r) => r.course.includes("manage_course") },
];

export function CoursePage() {
  return (
    <RequireAccount>
      <CourseView />
    </RequireAccount>
  );
}

function CourseView() {
  const { db, user } = useAuth();
  const [query, setQuery] = useState<{ id: string; tab: string | null } | null>(null);
  useEffect(() => {
    const read = () => {
      const q = new URLSearchParams(window.location.search);
      setQuery({ id: q.get("id") ?? "", tab: q.get("tab") });
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const { data, error, loading, reload } = useLoad(db && user && query ? () => openCourse(db, query.id) : null, `${user?.id}:${query?.id}`);
  if (!db || !query || (!data && loading)) return <PageSpinner label="Loading the course" />;
  if (!data && error) return <Container className="py-12"><ErrorState title="The course couldn't be loaded" description={error} onRetry={() => void reload()} /></Container>;
  if (!data)
    return (
      <AuthCard title="You can't open this course">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">It doesn&apos;t exist, isn&apos;t published yet, or you aren&apos;t in it. Ask your teacher.</p>
          <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink>
        </div>
      </AuthCard>
    );
  const { course, institution, rights } = data;
  const staff = isStaff(rights);
  const tabs = TABS.filter((t) => t.when(rights));
  const current = tabs.find((t) => t.id === query.tab)?.id ?? "overview";
  const go = (tab: TabId) => {
    window.history.pushState(window.history.state, "", `${window.location.pathname}?${new URLSearchParams({ id: course.id, tab })}`);
    setQuery({ id: course.id, tab });
  };
  const props: CourseProps = { ...data, db, reload: () => void reload(), go };
  return (
    <Container className="space-y-6 py-8 sm:py-10" data-testid="course" data-view={staff ? "staff" : "student"}>
      <div className="flex items-center gap-4">
        <CoursePicture db={db} path={course.thumbnail_path} code={course.code.slice(0, 5)} className="h-16 w-20 shrink-0 rounded-lg sm:h-20 sm:w-32" />
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">
            <Link href={COLLEGE.courses} className="hover:text-foreground hover:underline">
              My courses
            </Link>
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{course.title}</h1>
            {course.status !== "active" && <StatusBadge status={course.status} />}
          </div>
          <p className="text-sm text-muted-foreground">{[course.code, data.term, data.department, institution?.name].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {!staff ? (
        <StudentCourse {...props} tab={query.tab} />
      ) : (
        <>
          <nav aria-label="Course" className="flex flex-wrap gap-1.5" data-testid="course-nav">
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
          {current === "overview" && <OverviewTab {...props} />}
          {current === "sections" && <SectionsTab {...props} />}
          {current === "teachers" && <TeachersTab {...props} />}
          {current === "students" && <StudentsTab {...props} />}
          {current === "materials" && <MaterialsTab {...props} />}
          {current === "assignments" && <AssignmentsTab {...props} />}
          {current === "quizzes" && <QuizzesTab {...props} />}
          {current === "exams" && <QuizzesTab key="exams" kind="exam" {...props} />}
          {current === "questions" && <QuestionsTab {...props} />}
          {current === "gradebook" && <GradebookTab {...props} />}
          {current === "analytics" && <CourseAnalyticsTab {...props} />}
          {current === "announcements" && <AnnouncementsTab {...props} />}
          {current === "activity" && <ActivityTab {...props} />}
          {current === "settings" && <SettingsTab {...props} />}
        </>
      )}
    </Container>
  );
}
