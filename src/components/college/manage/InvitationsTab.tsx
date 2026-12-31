"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { ErrorState } from "@/components/ui/ErrorState";
import { LoadingState } from "@/components/ui/Loading";
import { cancelInvitation, listInvitations, resendInvitation, type InvitationRow, type NewLink } from "@/lib/college/api";
import { day, ROLES, roleLabel, statusLabel } from "@/lib/college/text";
import type { College } from "../ManagePage";
import { ConfirmDialog, Dialog, FilterSelect, LinkResult, Pager, Panel, SearchBox, StatusBadge, useLoad } from "../ui";

export function InvitationsTab({ db, institution, go }: College) {
  const [status, setStatus] = useState("pending");
  const [role, setRole] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [link, setLink] = useState<NewLink | null>(null);
  const [cancelling, setCancelling] = useState<InvitationRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { data, error, loading, reload } = useLoad(() => listInvitations(db, institution.id, { roles: role ? [role] : undefined, status, search }, page), JSON.stringify([institution.id, status, role, search, page]));
  const filter = (set: (v: string) => void) => (v: string) => {
    set(v);
    setPage(0);
  };
  const resend = async (v: InvitationRow) => {
    setBusy(v.id);
    setProblem(null);
    const r = await resendInvitation(db, v.id);
    setBusy(null);
    if (r.error !== null) return setProblem(r.error);
    setLink(r.data);
    void reload();
  };
  return (
    <Panel title="Invitations" testId="invitations">
      <div className="mb-4 flex flex-wrap gap-2">
        <SearchBox label="Search name or email" onSearch={filter(setSearch)} />
        <FilterSelect label="Status" value={status} onChange={filter(setStatus)} options={["pending", "expired", "accepted", "declined", "revoked"].map((s) => ({ value: s, label: statusLabel(s).label }))} />
        <FilterSelect label="Role" value={role} onChange={filter(setRole)} options={ROLES.map((r) => ({ value: r, label: roleLabel(r) }))} />
      </div>
      {problem && (
        <Alert variant="danger" className="mb-4">
          {problem}
        </Alert>
      )}
      {!data ? (
        error ? <ErrorState title="The invitations couldn't be loaded" description={error} onRetry={() => void reload()} /> : <LoadingState label="Loading invitations…" />
      ) : data.rows.length === 0 ? (
        <EmptyState
          title={status === "pending" && !role && !search ? "No invitation is waiting" : "No invitations match"}
          description={status === "pending" && !role && !search ? "Invite people from the lists of students and of teachers." : "Change the filters to see others."}
          action={
            status === "pending" && !role && !search ? (
              <div className="flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => go("staff")}>
                  Invite teachers
                </Button>
                <Button size="sm" variant="outline" onClick={() => go("students")}>
                  Invite students
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : (
        <ul className="divide-y divide-border" aria-busy={loading}>
          {data.rows.map((v) => (
            <li key={v.id} className="grid gap-x-4 gap-y-2 py-3 text-sm first:pt-0 md:grid-cols-[minmax(0,2fr)_minmax(0,1.3fr)_minmax(0,1fr)_auto] md:items-center" data-testid="invitation-row">
              <div className="min-w-0">
                <p className="break-words font-medium">{v.name ?? v.email}</p>
                {v.name && <p className="break-all text-muted-foreground">{v.email}</p>}
              </div>
              <p className="text-muted-foreground">
                {roleLabel(v.role)}
                {v.department ? `, ${v.department}` : ""}
              </p>
              <div>
                <StatusBadge status={v.status} />
                <p className="mt-1 text-xs text-muted-foreground">
                  {v.status === "pending" ? `Open until ${day(v.expires_at)}` : v.status === "expired" ? `Ended ${day(v.expires_at)}` : `Invited ${day(v.created_at)}`}
                  {(v.status === "pending" || v.status === "expired") && (v.last_sent_at ? `, emailed ${day(v.last_sent_at)}` : ", not emailed")}
                </p>
              </div>
              <div className="flex gap-2 whitespace-nowrap md:w-52 md:justify-end">
                {(v.status === "pending" || v.status === "expired") && (
                  <>
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void resend(v)} data-testid="resend">
                      {busy === v.id ? "Sending…" : "Send again"}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setCancelling(v)} data-testid="cancel-invitation">
                      Cancel
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {data && <Pager page={page} total={data.total} onPage={setPage} />}
      <Dialog open={!!link} onClose={() => setLink(null)} title="A new link was made" testId="resend-dialog">
        {link && (
          <div className="space-y-4">
            <LinkResult db={db} link={link} />
            <p className="text-sm text-muted-foreground">The earlier link no longer works.</p>
          </div>
        )}
      </Dialog>
      <ConfirmDialog
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        title="Cancel this invitation?"
        confirm="Cancel the invitation"
        danger
        run={async () => {
          const r = await cancelInvitation(db, cancelling!.id);
          if (r.error !== null) return r.error;
          void reload();
          return null;
        }}
      >
        The link sent to {cancelling?.email} stops working at once.
      </ConfirmDialog>
    </Panel>
  );
}
