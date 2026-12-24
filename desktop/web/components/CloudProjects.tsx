"use client";

import { useEffect, useState } from "react";
import { HDL_LABEL } from "@/lib/chip-lab/designs";
import { callAccount, failureMessage, type CloudProject } from "../lib/account";
import { useDesktop } from "./Shell";

/** The projects kept in the person's Semitree account: a list to see, opened on the website until projects are synchronized. */
export function CloudProjects() {
  const { account } = useDesktop();
  const [rows, setRows] = useState<CloudProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = account?.state === "online";
  useEffect(() => {
    if (!online) return;
    void callAccount<CloudProject[]>("cloud_projects").then((r) => {
      setRows(r.data);
      setError(r.failure && failureMessage(r.failure));
    });
  }, [online]);
  if (!account?.account) return null;
  return (
    <section aria-labelledby="cloud-title" data-testid="cloud-projects">
      <h2 id="cloud-title" className="mb-1 text-lg font-semibold tracking-tight">
        In your Semitree account
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">These open on the website. This version of the app doesn&apos;t copy projects between your account and this Mac.</p>
      {!online && !rows ? (
        <p className="text-sm text-muted-foreground">{account.state === "expired" ? "Sign in again to see them." : "They show when you are online."}</p>
      ) : error ? (
        <p className="text-sm text-danger">{error}</p>
      ) : rows === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No projects there yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {rows.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm" data-testid="cloud-project">
              <a href={`https://semitree.in/chip-lab/design/?id=${encodeURIComponent(p.id)}`} className="min-w-0 truncate font-medium hover:text-brand hover:underline">
                {p.name}
              </a>
              <span className="shrink-0 text-xs text-muted-foreground">
                {HDL_LABEL[p.language as keyof typeof HDL_LABEL] ?? p.language} · changed {new Date(p.updated_at).toLocaleDateString("en-IN", { dateStyle: "medium" })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
