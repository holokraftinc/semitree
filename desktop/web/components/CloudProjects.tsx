"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import { HDL_LABEL } from "@/lib/chip-lab/designs";
import { callAccount, failureMessage, type CloudProject } from "../lib/account";
import { goTo } from "../lib/bridge";
import { useDesktop } from "./Shell";

/** The projects kept in the person's Semitree account: copied here with one press, and the same project from then on. */
export function CloudProjects({ signedOutText = false }: { signedOutText?: boolean }) {
  const { account, sync } = useDesktop();
  const [copying, setCopying] = useState<string | null>(null);
  const copy = async (id: string) => {
    setCopying(id);
    setError(null);
    const r = await callAccount("sync_copy_here", { id });
    setCopying(null);
    if (r.failure) setError(failureMessage(r.failure));
    else goTo(designHref(id));
  };
  const [rows, setRows] = useState<CloudProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = account?.state === "online";
  const signedIn = !!account?.account;
  // The list as it was the last time, until the account answers. It says so while there is no connection.
  useEffect(() => {
    if (signedIn) void callAccount<CloudProject[]>("cloud_projects_kept").then((r) => r.data?.length && setRows((now) => now ?? r.data));
  }, [signedIn]);
  useEffect(() => {
    if (!online) return;
    void callAccount<CloudProject[]>("cloud_projects").then((r) => {
      setRows((now) => r.data ?? now);
      setError(r.failure && failureMessage(r.failure));
    });
  }, [online]);
  if (!account?.account) return signedOutText ? <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Sign in to your Semitree account to see the projects you keep there.</p> : null;
  return (
    <section aria-labelledby="cloud-title" data-testid="cloud-projects">
      <h2 id="cloud-title" className="mb-1 text-lg font-semibold tracking-tight">
        In your Semitree account
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">They need a connection until you copy them. Copy one to this Mac to work on it here, offline too. It stays the same project: changes on either side reach the other.</p>
      {!online && !rows ? (
        <p className="text-sm text-muted-foreground">{account.state === "expired" ? "Sign in again to see them." : "They show when you are online."}</p>
      ) : error && !rows ? (
        <p className="text-sm text-danger">{error}</p>
      ) : rows === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No projects there yet.</p>
      ) : (
        <>
        {error && <p className="mb-2 text-sm text-danger">{error}</p>}
        {!online && <p className="mb-2 text-sm text-muted-foreground">As of the last time this Mac was online.</p>}
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rows.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm" data-testid="cloud-project">
              <a href={`https://semitree.in/chip-lab/design/?id=${encodeURIComponent(p.id)}`} className="min-w-0 truncate font-medium hover:text-brand hover:underline">
                {p.name}
              </a>
              <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                {HDL_LABEL[p.language as keyof typeof HDL_LABEL] ?? p.language} · changed {new Date(p.updated_at).toLocaleDateString("en-IN", { dateStyle: "medium" })}
                <Badge title={sync[p.id] ? "This Mac has a copy, so it opens without a connection" : "Not on this Mac, so it can't be opened offline until you copy it here"}>{sync[p.id] ? "Available offline" : "In your account only"}</Badge>
                {sync[p.id] ? (
                  <Button size="sm" variant="outline" onClick={() => goTo(designHref(p.id))} data-testid="cloud-open">
                    Open here
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" disabled={!online || copying !== null} onClick={() => void copy(p.id)} data-testid="cloud-copy">
                    {copying === p.id ? "Copying…" : "Copy to this Mac"}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
        </>
      )}
    </section>
  );
}
