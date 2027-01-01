"use client";

import { useEffect, useState } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { AuthCard, PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import type { Answer, Db } from "@/lib/college/api";
import { isStaff, openCourse, type OpenedCourse } from "@/lib/college/courses";
import { myQuiz, readQuiz, type MyQuiz, type Quiz } from "@/lib/college/quizzes";
import { COLLEGE } from "@/lib/college/routes";
import { useLoad } from "../ui";
import { StaffExam } from "../exams/StaffExam";
import { StaffQuiz } from "./StaffQuiz";
import { StudentQuiz } from "./StudentQuiz";

export interface StaffQuizData {
  quiz: Quiz;
  opened: OpenedCourse;
}
type Loaded = { mine: MyQuiz; staff: null } | { mine: null; staff: StaffQuizData } | null;

async function load(db: Db, id: string, kind: "quiz" | "exam"): Promise<Answer<Loaded>> {
  const mine = await myQuiz(db, id);
  if (mine.error !== null) return mine;
  // An address with the other word in it doesn't lead anywhere.
  if (mine.data && (mine.data.parts !== null) !== (kind === "exam")) return { data: null, error: null };
  if (mine.data) return { data: { mine: mine.data, staff: null }, error: null };
  const q = await readQuiz(db, id, kind);
  if (q.error !== null) return q;
  if (!q.data) return { data: null, error: null };
  const o = await openCourse(db, q.data.course_id);
  if (o.error !== null) return o;
  return { data: o.data && isStaff(o.data.rights) ? { mine: null, staff: { quiz: q.data, opened: o.data } } : null, error: null };
}

/** One quiz or one examination. The address of an examination says so, and what both share is the same page. */
export function QuizPage({ kind = "quiz" }: { kind?: "quiz" | "exam" }) {
  return (
    <RequireAccount>
      <View kind={kind} />
    </RequireAccount>
  );
}

function View({ kind }: { kind: "quiz" | "exam" }) {
  const word = kind === "exam" ? "examination" : "quiz";
  const Staff = kind === "exam" ? StaffExam : StaffQuiz;
  const { db, user } = useAuth();
  const [id, setId] = useState<string | null>(null);
  useEffect(() => setId(new URLSearchParams(window.location.search).get("id") ?? ""), []);
  const { data, error, loading, reload } = useLoad(db && user && id !== null ? () => load(db, id, kind) : null, `${user?.id}:${id}`);
  if (!db || !user || id === null || (!data && loading)) return <PageSpinner label={`Loading the ${word}`} />;
  if (!data && error) return <Container className="py-12"><ErrorState title={`The ${word} couldn't be loaded`} description={error} onRetry={() => void reload()} /></Container>;
  if (!data)
    return (
      <AuthCard title={`You can't open this ${word}`}>
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">It doesn&apos;t exist, isn&apos;t published, or isn&apos;t for your course or section. Ask your teacher.</p>
          <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink>
        </div>
      </AuthCard>
    );
  return data.mine ? <StudentQuiz db={db} quiz={data.mine} reload={reload} /> : <Staff db={db} data={data.staff} reload={() => void reload()} />;
}
