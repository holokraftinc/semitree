"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { Input } from "@/components/ui/Input";
import { LoadingState } from "@/components/ui/Loading";
import { AuthCard, RequireAccount } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { mailNotices, resendInvitation, reviewCollege, reviewList, type Db, type NewLink, type ReviewItem } from "@/lib/college/api";
import { COLLEGE } from "@/lib/college/routes";
import { collegeStatus, day, INSTITUTION_TYPES } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";
import { CollegeLogo, ConfirmDialog, Dialog, LinkResult, useLoad } from "./ui";

export function ReviewPage() {
  return (
    <RequireAccount>
      <Review />
    </RequireAccount>
  );
}

const TABS = ["pending", "approved", "suspended", "rejected"] as const;
type Step = { item: ReviewItem; to: "approved" | "rejected" | "suspended" };

/** Semitree's own page: who gets to open a college. */
function Review() {
  const { db } = useAuth();
  const [tab, setTab] = useState<(typeof TABS)[number]>("pending");
  const { data, error, loading, reload } = useLoad(db ? () => reviewList(db, tab) : null, tab);
  const [step, setStep] = useState<Step | null>(null);
  const [link, setLink] = useState<NewLink | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (!db || (!data && !error)) return <Container className="py-12"><LoadingState label="Loading registrations…" /></Container>;
  if (!data)
    return error?.startsWith("You don't have permission") ? (
      <AuthCard title="This page is for Semitree">
        <div className="space-y-4 text-sm" data-testid="no-access">
          <p className="text-muted-foreground">Only Semitree&apos;s own administrators approve colleges.</p>
          <ButtonLink href={COLLEGE.home}>My colleges</ButtonLink>
        </div>
      </AuthCard>
    ) : (
      <Container className="py-12"><ErrorState title="The registrations couldn't be loaded" description={error ?? undefined} onRetry={() => void reload()} /></Container>
    );
  return (
    <Container className="space-y-6 py-10" data-testid="review">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">College registrations</h1>
        <p className="mt-1 text-sm text-muted-foreground">Compare each one with the college&apos;s own website before you approve it.</p>
      </div>
      <nav aria-label="Status" className="flex flex-wrap gap-1.5">
        {TABS.map((t) => (
          <button key={t} type="button" aria-current={t === tab ? "page" : undefined} onClick={() => setTab(t)} data-testid={`review-${t}`} className={cn("rounded-full border px-3 py-1 text-sm", t === tab ? "border-brand bg-brand/10 font-medium text-brand" : "border-border text-muted-foreground hover:bg-muted")}>
            {collegeStatus(t).label}
          </button>
        ))}
      </nav>
      {(error || problem) && <Alert variant="danger">{error ?? problem}</Alert>}
      {data.filter((i) => i.status === tab).length === 0 ? (
        loading ? <LoadingState label="Loading registrations…" /> : <EmptyState title={tab === "pending" ? "Nothing is waiting" : "None"} />
      ) : (
        <ul className="space-y-4">
          {data.map((i) => (
            <li key={i.id} className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5" data-testid="review-item">
              <div className="flex items-start gap-3">
                <CollegeLogo db={db} path={i.logo_path} name={i.name} />
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold">{i.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    {[INSTITUTION_TYPES.find((t) => t.value === i.institution_type)?.label, i.address, i.city, i.state, i.country].filter(Boolean).join(", ")}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">{day(i.created_at)}</span>
              </div>
              <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Website</dt>
                  <dd className="break-all">
                    {i.website && /^https?:\/\//.test(i.website) ? (
                      <a href={i.website} target="_blank" rel="noopener noreferrer nofollow" className="text-brand hover:underline">
                        {i.website}
                      </a>
                    ) : (
                      "None"
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Official address and contact</dt>
                  <dd className="break-words">
                    {i.contact ? (
                      <>
                        {i.contact.official_email}
                        <br />
                        {i.contact.contact_name}, {i.contact.contact_email}
                      </>
                    ) : (
                      "None"
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Sent by</dt>
                  <dd className="break-words">
                    {i.applicant.name ?? "No name"}
                    <br />
                    {i.applicant.email ?? "The account was deleted"}{" "}
                    {i.applicant.is_official && <Badge variant="success">Owns the official address</Badge>}
                  </dd>
                </div>
              </dl>
              {i.similar.length > 0 && (
                <Alert variant="warning" className="mt-4" title="It looks like another college">
                  Same name, website or email domain: {i.similar.map((s) => `${s.name} (${collegeStatus(s.status).label.toLowerCase()})`).join(", ")}.
                </Alert>
              )}
              {i.status_note && <p className="mt-3 text-sm text-muted-foreground">Note: {i.status_note}</p>}
              {i.status === "approved" && i.admins === 0 && (
                <Alert variant="info" className="mt-4" title="No administrator yet">
                  {i.admin_invitation ? `${i.admin_invitation.email} is invited until ${day(i.admin_invitation.expires_at)}.` : "Nobody is invited."}
                  {i.admin_invitation && (
                    <div className="mt-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const r = await resendInvitation(db, i.admin_invitation!.id);
                          if (r.error !== null) return setProblem(r.error);
                          setProblem(null);
                          setLink(r.data);
                          void reload();
                        }}
                      >
                        Send the invitation again
                      </Button>
                    </div>
                  )}
                </Alert>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {i.status !== "approved" && (
                  <Button size="sm" onClick={() => setStep({ item: i, to: "approved" })} data-testid="approve">
                    {i.status === "suspended" ? "Open it again" : "Approve"}
                  </Button>
                )}
                {i.status === "pending" && (
                  <Button size="sm" variant="outline" onClick={() => setStep({ item: i, to: "rejected" })} data-testid="reject">
                    Reject
                  </Button>
                )}
                {i.status === "approved" && (
                  <Button size="sm" variant="outline" onClick={() => setStep({ item: i, to: "suspended" })}>
                    Suspend
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Decision
        db={db}
        step={step}
        onClose={() => setStep(null)}
        onDone={(l) => {
          setStep(null);
          if (l) setLink(l);
          else mailNotices(db);
          void reload();
        }}
      />
      <Dialog
        open={!!link}
        onClose={() => {
          setLink(null);
          mailNotices(db);
        }}
        title="The administrator's invitation"
        testId="admin-link"
      >
        {link && <LinkResult db={db} link={link} />}
      </Dialog>
    </Container>
  );
}

function Decision({ db, step, onClose, onDone }: { db: Db; step: Step | null; onClose: () => void; onDone: (link: NewLink | null) => void }) {
  const [note, setNote] = useState("");
  const [domain, setDomain] = useState("");
  const [admin, setAdmin] = useState<"applicant" | "official" | "">("");
  const [shown, setShown] = useState<Step | null>(null);
  if (step !== shown) {
    setShown(step);
    setNote("");
    setDomain(step?.item.email_domain ?? "");
    setAdmin(step?.item.applicant.is_official ? "applicant" : "");
  }
  if (!step) return null;
  const { item, to } = step;
  const first = to === "approved" && item.admins === 0 && item.status !== "suspended";
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={to === "approved" ? `Approve ${item.name}?` : to === "rejected" ? `Reject ${item.name}?` : `Suspend ${item.name}?`}
      confirm={to === "approved" ? "Approve" : to === "rejected" ? "Reject" : "Suspend"}
      danger={to !== "approved"}
      run={async () => {
        if (first && !admin) return "Choose who runs the college.";
        if (to !== "approved" && !note.trim()) return "Write the reason. The college reads it.";
        const r = await reviewCollege(db, item.id, to, { note: note.trim() || undefined, domain: domain.trim() || undefined, admin: admin || undefined });
        if (r.error !== null) return r.error;
        onDone(r.data.invitation ?? null);
        return null;
      }}
    >
      <div className="space-y-4 text-foreground">
        {first && (
          <fieldset className="space-y-2">
            <legend className="mb-2 font-medium">Who runs the college?</legend>
            {(
              [
                ["applicant", `The person who applied (${item.applicant.email ?? "deleted"})`, item.applicant.is_official ? "They have confirmed that they own the official address." : "They have not shown that they own the official address. Choose this only if you checked them another way."],
                ["official", `Whoever owns ${item.contact?.official_email ?? "the official address"}`, "They get an invitation and become the administrator when they accept."],
              ] as const
            ).map(([value, label, why]) => (
              <label key={value} className="flex items-start gap-2.5 rounded-lg border border-border p-3">
                <input type="radio" name="admin" value={value} checked={admin === value} onChange={() => setAdmin(value)} className="mt-1 accent-[rgb(var(--brand))]" disabled={value === "applicant" ? !item.applicant.confirmed : !item.contact} />
                <span className="min-w-0 break-words">
                  {label}
                  <span className="block text-muted-foreground">{why}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {to === "approved" && <Input label="Email domain (optional)" name="domain" placeholder="college.edu" value={domain} onChange={(e) => setDomain(e.target.value)} help="With a domain, only its addresses can join through a course code. Invitations work for any address." />}
        <Input label={to === "approved" ? "Note to the college (optional)" : "Reason, for the college to read"} name="note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </ConfirmDialog>
  );
}
