"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { PageSpinner, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { answerInvitation, mailNotices, markNotificationsRead, myColleges, type MyInvitation } from "@/lib/college/api";
import { COLLEGE, applicationHref, manageHref } from "@/lib/college/routes";
import { aRole, collegeStatus, day, moment, notificationHref, notificationText, roleLabel } from "@/lib/college/text";
import { CollegeLogo, ConfirmDialog, Panel, StatusBadge, useLoad } from "./ui";

export function MyCollegesPage() {
  return (
    <RequireAccount>
      <MyColleges />
    </RequireAccount>
  );
}

function MyColleges() {
  const { db, user, notify } = useAuth();
  const { data, error, reload } = useLoad(db && user ? () => myColleges(db, user.id) : null, user?.id ?? "");
  const [declining, setDeclining] = useState<MyInvitation | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (!data) return error ? <Container className="py-12"><ErrorState title="Your colleges couldn't be loaded" description={error} onRetry={() => void reload()} /></Container> : <PageSpinner label="Loading your colleges" />;
  const colleges = new Map(data.institutions.map((i) => [i.id, i]));
  const byCollege = new Map<string, typeof data.memberships>();
  for (const m of data.memberships) byCollege.set(m.institution_id, [...(byCollege.get(m.institution_id) ?? []), m]);
  const applications = data.institutions.filter((i) => i.created_by === user?.id && (i.status === "pending" || i.status === "rejected"));
  const unread = data.notifications.filter((n) => !n.read_at);

  const accept = async (v: MyInvitation) => {
    if (!db) return;
    setBusy(v.id);
    setProblem(null);
    const r = await answerInvitation(db, v.id, true);
    setBusy(null);
    if (r.error !== null) return setProblem(r.error);
    mailNotices(db);
    notify(`You joined ${v.institution_name}.`);
    void reload();
  };

  return (
    <Container className="space-y-6 py-10" data-testid="my-colleges">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">My colleges</h1>
          <p className="mt-1 text-sm text-muted-foreground">Where you teach, study or run a college on Semitree Chip Lab.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {data.semitreeAdmin && (
            <ButtonLink href={COLLEGE.review} variant="outline" size="sm" data-testid="open-review">
              Approve colleges
            </ButtonLink>
          )}
          {byCollege.size > 0 && (
            <ButtonLink href={COLLEGE.courses} size="sm" data-testid="open-courses">
              My courses
            </ButtonLink>
          )}
          <ButtonLink href={COLLEGE.register} variant="outline" size="sm">
            Register a college
          </ButtonLink>
        </div>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {problem && <Alert variant="danger">{problem}</Alert>}

      {data.invitations.length > 0 && (
        <Panel title="Invitations" testId="my-invitations">
          <ul className="divide-y divide-border">
            {data.invitations.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 text-sm">
                  <p className="font-medium">{v.institution_name}</p>
                  <p className="text-muted-foreground">
                    Join as {aRole(v.role)}
                    {v.department_name ? `, ${v.department_name}` : ""}. Open until {day(v.expires_at)}.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy !== null} onClick={() => void accept(v)} data-testid="accept-invitation">
                    {busy === v.id ? "Joining…" : "Accept"}
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setDeclining(v)}>
                    Decline
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {byCollege.size === 0 && data.invitations.length === 0 && applications.length === 0 ? (
        <EmptyState
          title="You don't belong to a college yet"
          description={`Ask your college to invite ${user?.email ?? "your address"}. If you run a college or a department, register it.`}
          action={<ButtonLink href={COLLEGE.register}>Register a college</ButtonLink>}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {[...byCollege].map(([id, rows]) => {
            const c = colleges.get(id);
            const name = c?.name ?? "A college you left";
            const admin = c?.status === "approved" && rows.some((r) => r.status === "active" && (r.role === "institution_admin" || r.role === "department_admin"));
            return (
              <section key={id} className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5" data-testid="college-card">
                <div className="flex items-start gap-3">
                  <CollegeLogo db={db} path={c?.logo_path ?? null} name={name} />
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold">{name}</h2>
                    {c && <p className="text-sm text-muted-foreground">{[c.city, c.state, c.country].filter(Boolean).join(", ")}</p>}
                  </div>
                  {c && c.status !== "approved" && <Badge variant={collegeStatus(c.status).tone}>{collegeStatus(c.status).label}</Badge>}
                </div>
                <ul className="mt-3 space-y-1.5 text-sm">
                  {rows.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{roleLabel(r.role)}</span>
                      <StatusBadge status={r.status} />
                      {r.roll_number && <span className="text-muted-foreground">Roll number {r.roll_number}</span>}
                      {r.academic_year && <span className="text-muted-foreground">{r.academic_year}</span>}
                    </li>
                  ))}
                </ul>
                {admin && (
                  <ButtonLink href={manageHref(id)} size="sm" className="mt-4" data-testid="manage-college">
                    Manage the college
                  </ButtonLink>
                )}
              </section>
            );
          })}
          {applications.map((c) => (
            <section key={c.id} className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5" data-testid="application-card">
              <div className="flex items-start gap-3">
                <CollegeLogo db={db} path={c.logo_path} name={c.name} />
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">{c.name}</h2>
                  <p className="text-sm text-muted-foreground">Your registration, sent {day(c.created_at)}</p>
                </div>
                <Badge variant={collegeStatus(c.status).tone}>{collegeStatus(c.status).label}</Badge>
              </div>
              <ButtonLink href={applicationHref(c.id)} size="sm" variant="outline" className="mt-4">
                See the registration
              </ButtonLink>
            </section>
          ))}
        </div>
      )}

      {data.notifications.length > 0 && (
        <Panel
          title="Notifications"
          testId="notifications"
          action={
            unread.length > 0 && (
              <button
                type="button"
                className="text-sm font-medium text-brand hover:underline"
                onClick={async () => {
                  if (!db) return;
                  await markNotificationsRead(db, unread.map((n) => n.id));
                  void reload();
                }}
              >
                Mark all as read
              </button>
            )
          }
        >
          <ul className="space-y-3 text-sm">
            {data.notifications.map((n) => (
              <li key={n.id} className="flex gap-2.5">
                <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read_at ? "bg-border" : "bg-brand"}`} />
                <div className="min-w-0">
                  <p className={n.read_at ? "text-muted-foreground" : "font-medium"}>
                    {!n.read_at && <span className="sr-only">New: </span>}
                    {notificationHref(n) ? (
                      <Link href={notificationHref(n)!} className="hover:underline">
                        {notificationText(n)}
                      </Link>
                    ) : (
                      notificationText(n)
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">{moment(n.created_at)}</p>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <p className="text-sm text-muted-foreground">
        Your Semitree account stays yours: a college sees your name, email address and what you do in its courses, and never your own{" "}
        <Link href="/chip-lab/" className="text-brand hover:underline">
          Chip Lab designs
        </Link>
        .
      </p>
      <ConfirmDialog
        open={!!declining}
        onClose={() => setDeclining(null)}
        title="Decline this invitation?"
        confirm="Decline"
        run={async () => {
          if (!db || !declining) return null;
          const r = await answerInvitation(db, declining.id, false);
          if (r.error !== null) return r.error;
          mailNotices(db);
          void reload();
          return null;
        }}
      >
        {declining?.institution_name} would have to invite you again if you change your mind.
      </ConfirmDialog>
    </Container>
  );
}
