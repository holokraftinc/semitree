"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { USER_TYPE_LABEL } from "@/lib/auth/profile";
import { STATE_LABEL, callAccount, failureMessage, stateText, type Account, type Failure } from "../lib/account";
import { goTo } from "../lib/bridge";
import { useDesktop } from "./Shell";

const card = "space-y-3 rounded-xl border border-border bg-card p-4";
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const projects = (n: number) => `${n} ${n === 1 ? "project" : "projects"} on this Mac`;

/** Settings: who is signed in, how the session stands, and every way out of it. */
export function AccountSection() {
  const { account: status, refreshAccount, reload } = useDesktop();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<Account | null>(null);
  const [moved, setMoved] = useState<number | null>(null);
  if (!status) return null;
  const { account, others } = status;

  const run = async <T,>(command: string, args?: Record<string, unknown>): Promise<T | null> => {
    setBusy(true);
    setError(null);
    const r = await callAccount<T>(command, args);
    setBusy(false);
    if (r.failure) setError(failureMessage(r.failure as Failure));
    refreshAccount();
    return r.data;
  };

  return (
    <section className={card} data-testid="settings-account" data-state={status.state}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">Semitree account</h2>
        <span className="text-xs font-medium text-muted-foreground" data-testid="account-state">
          {STATE_LABEL[status.state]}
        </span>
      </div>
      {error && <Alert variant="danger" data-testid="account-error">{error}</Alert>}
      {account && (
        <div>
          <p className="font-medium" data-testid="account-name">
            {account.name || account.email}
          </p>
          <p className="text-sm text-muted-foreground" data-testid="account-email">
            {[account.name && account.email, account.username && `@${account.username}`, account.role && USER_TYPE_LABEL[account.role as keyof typeof USER_TYPE_LABEL]].filter(Boolean).join(" · ")}
          </p>
        </div>
      )}
      <p className="text-sm text-muted-foreground">{stateText(status)}</p>
      {account && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Signed in</dt>
          <dd>{when(account.lastAuthenticated)}</dd>
          <dt className="text-muted-foreground">Last confirmed online</dt>
          <dd>{when(account.lastValidated)}</dd>
          <dt className="text-muted-foreground">Synchronized</dt>
          <dd>{account.lastSynchronized ? when(account.lastSynchronized) : "Not yet: this version keeps projects on this Mac only"}</dd>
        </dl>
      )}
      {status.keychain && status.state === "online" && <Alert variant="warning">{status.keychain} You will need to sign in again after you quit the app.</Alert>}
      {account && !account.onboarded && status.state === "online" && (
        <p className="text-sm text-muted-foreground">
          Your profile isn&apos;t finished.{" "}
          <a href="https://semitree.in/account/onboarding/" className="text-brand underline underline-offset-2">
            Finish it on the website
          </a>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(!account || status.state === "expired" || status.state === "revalidate") && (
          <Button size="sm" onClick={() => goTo("/sign-in/")} data-testid="account-sign-in">
            {account ? "Sign in again" : "Sign in"}
          </Button>
        )}
        {account && (status.state === "offline" || status.state === "revalidate") && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("check_session")} data-testid="account-check">
            {busy ? "Checking…" : "Check now"}
          </Button>
        )}
        {account && (
          <>
            {status.state !== "expired" && (
              <Button size="sm" variant="outline" onClick={() => goTo("/sign-in/")} data-testid="account-switch">
                Use another account
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("sign_out")} data-testid="account-sign-out">
              Sign out
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(account)} data-testid="account-remove">
              Remove from this Mac…
            </Button>
          </>
        )}
      </div>
      {account && <p className="text-xs text-muted-foreground">Signing out keeps your projects on this Mac, closed until you sign in again. It doesn&apos;t sign you out of the website.</p>}
      {!!status.withoutAccount && (
        <Alert variant="info" data-testid="account-move">
          <p>
            {status.withoutAccount === 1 ? "1 project was" : `${status.withoutAccount} projects were`} made on this Mac without an account. You can move {status.withoutAccount === 1 ? "it" : "them"} into this account, still on this Mac only. A draft you haven&apos;t saved isn&apos;t moved, so save first.
          </p>
          <Button
            size="sm"
            variant="outline"
            className="mt-2"
            disabled={busy}
            onClick={() =>
              void run<number>("move_projects_here").then((n) => {
                setMoved(n);
                reload();
              })
            }
            data-testid="account-move-button"
          >
            Move into this account
          </Button>
        </Alert>
      )}
      {!!moved && <Alert variant="success">Moved {moved === 1 ? "1 project" : `${moved} projects`} into this account.</Alert>}
      {others.length > 0 && (
        <div className="space-y-2 border-t border-border pt-3">
          <h3 className="text-sm font-medium">Other accounts on this Mac</h3>
          <ul className="space-y-2" data-testid="other-accounts">
            {others.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  {o.email} <span className="text-muted-foreground">· {projects(o.projects)}, closed</span>
                </span>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving(o)} data-testid="other-remove">
                  Remove…
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">To open one, sign in to that account.</p>
        </div>
      )}
      {removing && (
        <Removal
          account={removing}
          active={removing.id === account?.id}
          busy={busy}
          onKeep={() => {
            setRemoving(null);
            if (removing.id === account?.id) void run("sign_out");
          }}
          onDelete={(confirm) => void run("remove_account", { id: removing.id, confirm }).then(() => setRemoving(null))}
          onCancel={() => setRemoving(null)}
        />
      )}
    </section>
  );
}

/** Keep or delete: deleting needs the account's address typed. */
function Removal({ account, active, busy, onKeep, onDelete, onCancel }: { account: Account; active: boolean; busy: boolean; onKeep: () => void; onDelete: (confirm: string) => void; onCancel: () => void }) {
  const [typed, setTyped] = useState("");
  const [sure, setSure] = useState(false);
  return (
    <div role="group" aria-label={`Remove ${account.email}`} className="space-y-3 rounded-lg border border-danger/40 p-3" data-testid="account-removal">
      <p className="text-sm">
        <strong>{account.email}</strong> has {projects(account.projects)}. They aren&apos;t in your Semitree account, so deleting them here can&apos;t be undone. Folders you opened from elsewhere on this Mac are never deleted, and nothing on the website changes.
      </p>
      {sure ? (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            onDelete(typed);
          }}
        >
          <label className="block text-sm">
            Type <strong>{account.email}</strong> to delete them
            <input className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus data-testid="removal-confirm" />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" variant="danger" disabled={busy || typed.trim().toLowerCase() !== account.email.toLowerCase()} data-testid="removal-delete">
              Delete the projects
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={onKeep} data-testid="removal-keep">
            {active ? "Sign out and keep the projects" : "Keep the projects"}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setSure(true)} data-testid="removal-ask">
            Delete the projects…
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}
