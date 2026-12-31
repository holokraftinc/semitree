"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Container } from "@/components/ui/Container";
import { ErrorState } from "@/components/ui/ErrorState";
import { AuthCard, PageSpinner, RequireAccount, useQueryParam } from "@/components/auth/pages/shared";
import { useAuth } from "@/components/auth/context";
import { getContact, getInstitution, withdrawApplication, type Answer, type Contact, type Institution } from "@/lib/college/api";
import { removeLogo } from "@/lib/college/logo";
import { COLLEGE, manageHref } from "@/lib/college/routes";
import { collegeStatus, day, INSTITUTION_TYPES } from "@/lib/college/text";
import { LogoPicker } from "./LogoPicker";
import { ConfirmDialog, useLoad } from "./ui";

export function ApplicationPage() {
  return (
    <RequireAccount>
      <Status />
    </RequireAccount>
  );
}

const UUID = /^[0-9a-f-]{36}$/;
async function both(i: Promise<Answer<Institution | null>>, c: Promise<Answer<Contact | null>>): Promise<Answer<{ college: Institution | null; contact: Contact | null }>> {
  const [a, b] = await Promise.all([i, c]);
  if (a.error !== null) return a;
  return { data: { college: a.data, contact: b.data }, error: null };
}

/** The status of a registration, for the person who sent it. */
function Status() {
  const id = useQueryParam("id");
  const { db, user, notify } = useAuth();
  const router = useRouter();
  const ok = !!id && UUID.test(id);
  const { data, error, reload } = useLoad(db && ok ? () => both(getInstitution(db, id), getContact(db, id)) : null, id ?? "");
  const [asking, setAsking] = useState(false);
  if (id === undefined || (ok && !data && !error)) return <PageSpinner label="Loading the registration" />;
  if (error && !data) return <Container className="py-12"><ErrorState title="The registration couldn't be loaded" description={error} onRetry={() => void reload()} /></Container>;
  const c = data?.college;
  if (!c || c.created_by !== user?.id)
    return (
      <AuthCard title="Registration not found">
        <p className="text-sm text-muted-foreground">It may have been withdrawn, or it was sent from another account.</p>
        <ButtonLink href={COLLEGE.home} className="mt-4">
          My colleges
        </ButtonLink>
      </AuthCard>
    );
  const s = collegeStatus(c.status);
  const facts: Array<[string, string | null | undefined]> = [
    ["Official email", data?.contact?.official_email],
    ["Website", c.website],
    ["Type", INSTITUTION_TYPES.find((t) => t.value === c.institution_type)?.label],
    ["Address", [c.address, c.city, c.state, c.country].filter(Boolean).join(", ")],
    ["Contact person", data?.contact ? `${data.contact.contact_name}, ${data.contact.contact_email}` : null],
    ["Sent", day(c.created_at)],
  ];
  return (
    <AuthCard wide title={c.name}>
      <div className="space-y-6" data-testid="application" data-status={c.status}>
        <Badge variant={s.tone} className="text-sm" data-testid="application-status">
          {s.label}
        </Badge>
        {c.status === "pending" && (
          <Alert variant="info" title="We are checking your registration">
            A person at Semitree compares it with the college&apos;s website and may write to the official address. You&apos;ll see the decision here and under My colleges. Until then the college is closed and nobody can be invited.
          </Alert>
        )}
        {c.status === "approved" && (
          <Alert variant="success" title="The college is approved">
            Its administrator can now add departments, teachers and students.
          </Alert>
        )}
        {c.status === "rejected" && (
          <Alert variant="danger" title="We couldn't approve this registration">
            {c.status_note ?? "The details didn't match."} You can send a new registration with corrected details.
          </Alert>
        )}
        {c.status === "suspended" && (
          <Alert variant="warning" title="The college is suspended">
            {c.status_note ?? "It is closed for now."} Nothing was deleted.
          </Alert>
        )}
        {c.status === "pending" && db && <LogoPicker db={db} institution={c} onSaved={() => void reload()} />}
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[10rem_1fr]">
          {facts.map(([k, v]) =>
            v ? (
              <div key={k} className="contents">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="-mt-2 break-words sm:mt-0">{v}</dd>
              </div>
            ) : null,
          )}
        </dl>
        <div className="flex flex-wrap gap-2">
          {c.status === "approved" && <ButtonLink href={manageHref(c.id)}>Open the college</ButtonLink>}
          {c.status === "rejected" && <ButtonLink href={COLLEGE.register}>Send a new registration</ButtonLink>}
          <ButtonLink href={COLLEGE.home} variant="outline">
            My colleges
          </ButtonLink>
          {c.status === "pending" && (
            <Button variant="ghost" onClick={() => setAsking(true)} data-testid="withdraw">
              Withdraw
            </Button>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Withdraw this registration?"
        confirm="Withdraw"
        danger
        run={async () => {
          if (!db) return null;
          if (c.logo_path) await removeLogo(db, c.id, c.logo_path);
          const r = await withdrawApplication(db, c.id);
          if (r.error !== null) return r.error;
          notify("The registration is withdrawn.");
          router.replace(COLLEGE.home);
          return null;
        }}
      >
        We stop checking it and delete the details you sent. You can register the college again later.
      </ConfirmDialog>
    </AuthCard>
  );
}
