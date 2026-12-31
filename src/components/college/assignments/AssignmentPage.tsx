"use client";

import { useEffect, useState } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { AuthCard, PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import type { Answer, Db } from "@/lib/college/api";
import { listTypes, myAssignment, readAssignment, type Assignment, type MyAssignment } from "@/lib/college/assignments";
import { isStaff, openCourse, type OpenedCourse } from "@/lib/college/courses";
import { COLLEGE } from "@/lib/college/routes";
import { useLoad } from "../ui";
import { StaffAssignment } from "./StaffAssignment";
import { StudentAssignment } from "./StudentAssignment";

export interface StaffData {
  assignment: Assignment;
  type: string;
  opened: OpenedCourse;
}
type Loaded = { mine: MyAssignment; staff: null } | { mine: null; staff: StaffData } | null;

async function load(db: Db, id: string): Promise<Answer<Loaded>> {
  const mine = await myAssignment(db, id);
  if (mine.error !== null) return mine;
  if (mine.data) return { data: { mine: mine.data, staff: null }, error: null };
  const a = await readAssignment(db, id);
  if (a.error !== null) return a;
  if (!a.data) return { data: null, error: null };
  const [o, t] = await Promise.all([openCourse(db, a.data.course_id), listTypes(db)]);
  if (o.error !== null) return o;
  if (t.error !== null) return t;
  if (!o.data || !isStaff(o.data.rights)) return { data: null, error: null };
  return { data: { mine: null, staff: { assignment: a.data, type: t.data.find((x) => x.id === a.data!.type_id)?.name ?? "", opened: o.data } }, error: null };
}

export function AssignmentPage() {
  return (
    <RequireAccount>
      <View />
    </RequireAccount>
  );
}

function View() {
  const { db, user } = useAuth();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => setId(new URLSearchParams(window.location.search).get("id") ?? ""), []);
  const { data, error, loading, reload } = useLoad(db && user && id !== null ? () => load(db, id) : null, `${user?.id}:${id}`);
  if (!db || !user || id === null || (!data && loading)) return <PageSpinner label="Loading the assignment" />;
  if (!data && error) return <Container className="py-12"><ErrorState title="The assignment couldn't be loaded" description={error} onRetry={() => void reload()} /></Container>;
  if (!data)
    return (
      <AuthCard title="You can't open this assignment">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">It doesn&apos;t exist, isn&apos;t open yet, or you aren&apos;t in its course. Ask your teacher.</p>
          <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink>
        </div>
      </AuthCard>
    );
  return data.mine ? <StudentAssignment db={db} userId={user.id} data={data.mine} reload={reload} /> : <StaffAssignment db={db} data={data.staff} reload={() => void reload()} />;
}
