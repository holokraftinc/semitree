"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { AuthCard, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { joinCourse, showCode, tidyCode, type JoinAnswer } from "@/lib/college/courses";
import { COLLEGE, courseHref } from "@/lib/college/routes";

const KEPT = "semitree.joining-code";
/** The code of an opened link, kept for a day on this device: signing in or making an account loses the address. */
function keptCode(): string {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEPT) ?? "null") as { code?: string; at?: number } | null;
    return v?.code && Date.now() - (v.at ?? 0) < 86_400_000 ? v.code : "";
  } catch {
    return "";
  }
}

export function JoinPage() {
  useEffect(() => {
    const read = () => {
      const c = tidyCode(new URLSearchParams(window.location.hash.slice(1)).get("c") ?? "");
      if (/^[0-9A-Z]{10}$/.test(c))
        try {
          window.localStorage.setItem(KEPT, JSON.stringify({ code: c, at: Date.now() }));
        } catch {
          // No storage: the code is typed again after signing in.
        }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  return (
    <RequireAccount>
      <Join />
    </RequireAccount>
  );
}

function Join() {
  const { db, user } = useAuth();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<JoinAnswer | null>(null);
  useEffect(() => {
    const read = () => {
      const c = tidyCode(new URLSearchParams(window.location.hash.slice(1)).get("c") ?? "") || keptCode();
      if (c) setCode(showCode(c));
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  if (done)
    return (
      <AuthCard title={done.status === "waiting" || done.waiting ? "Your teacher has to accept you" : done.status === "already" ? "You are already in this course" : "You are in"}>
        <div className="space-y-4 text-sm" data-testid="joined" data-status={done.status}>
          <p className="text-muted-foreground">{done.status === "waiting" || done.waiting ? "We passed on your request. The course appears under My courses once it is accepted." : "The course's materials and announcements are waiting for you."}</p>
          {done.status === "waiting" || done.waiting || !done.course_id ? <ButtonLink href={COLLEGE.courses}>My courses</ButtonLink> : <ButtonLink href={courseHref(done.course_id)}>Open the course</ButtonLink>}
        </div>
      </AuthCard>
    );
  return (
    <AuthCard title="Join a course">
      <form
        noValidate
        className="space-y-4 text-sm"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!db || busy) return;
          if (tidyCode(code).length !== 10) return setError("A joining code has 10 letters and digits, such as ABCDE-23456.");
          setBusy(true);
          setError(null);
          const r = await joinCourse(db, tidyCode(code));
          setBusy(false);
          if (r.error !== null) return setError(r.error);
          if (r.data.status === "invalid" || r.data.status === "refused") return setError(r.data.message ?? "This code doesn't work.");
          window.localStorage.removeItem(KEPT);
          setDone(r.data);
        }}
      >
        <p className="text-muted-foreground">Type the code from your teacher. You join as a student, with {user?.email ?? "this account"}.</p>
        <Input label="Joining code" name="code" value={code} autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={20} className="font-mono text-base uppercase tracking-widest" onChange={(e) => setCode(e.target.value)} />
        {error && <Alert variant="danger">{error}</Alert>}
        <Button type="submit" disabled={busy} className="w-full" data-testid="join">
          {busy ? "Joining…" : "Join the course"}
        </Button>
      </form>
    </AuthCard>
  );
}
