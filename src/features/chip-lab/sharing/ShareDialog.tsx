"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { useAuth } from "@/components/auth/context";
import { Dialog } from "../projects/Dialog";
import { createShare, deleteShare, listShares, revokeShare, type ShareRow } from "../projects/DesignRepository";
import { EXPIRY_OPTIONS, expiryDays, shareState, shareUrl, SHARE_VISIBILITY_TEXT } from "./share-token";

type ListedShare = Pick<ShareRow, "id" | "token_hint" | "include_testbench" | "include_description" | "include_simulation" | "author_label" | "source_version_number" | "expires_at" | "revoked_at" | "created_at">;

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

function Check({ label, help, checked, onChange, disabled, testId }: { label: string; help?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; testId: string }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span>
        {label}
        {help && <span className="block text-xs text-muted-foreground">{help}</span>}
      </span>
    </label>
  );
}

/**
 * Make and manage read-only share links for one design. A link shows a frozen copy of the design as it was last
 * saved, with only the parts picked here. Links are unlisted, not private: the dialog says so before every link
 * is made, and never calls them private or confidential.
 */
export function ShareDialog({
  open,
  onClose,
  designId,
  hasUnsavedChanges,
  hasDescription,
  hasSimulation,
  versionNumber,
}: {
  open: boolean;
  onClose: () => void;
  designId: string;
  hasUnsavedChanges: boolean;
  hasDescription: boolean;
  hasSimulation: boolean;
  versionNumber: number;
}) {
  const { db } = useAuth();
  const [testbench, setTestbench] = useState(true);
  const [description, setDescription] = useState(false);
  const [simulation, setSimulation] = useState(false);
  const [author, setAuthor] = useState("");
  const [expiry, setExpiry] = useState("30");
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ url: string; expires_at: string | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const [shares, setShares] = useState<ListedShare[] | null>(null);

  const load = useCallback(async () => {
    if (!db) return;
    const { data } = await listShares(db, designId);
    setShares((data as ListedShare[] | null) ?? []);
  }, [db, designId]);

  useEffect(() => {
    if (!open) return;
    setMade(null);
    setError(null);
    setCopied(false);
    setUnderstood(false);
    void load();
  }, [open, load]);

  const create = async () => {
    if (!db) return;
    setBusy(true);
    setError(null);
    const { error, share } = await createShare(db, designId, {
      includeTestbench: testbench,
      includeDescription: description && hasDescription,
      includeSimulation: simulation && hasSimulation,
      authorLabel: author,
      expiresInDays: expiryDays(expiry),
    });
    setBusy(false);
    if (error || !share) return setError(error?.includes("10 working links") ? "This design already has 10 working links. Turn one off first." : "The link couldn't be made. Please try again.");
    setMade({ url: shareUrl(window.location.origin, share.token), expires_at: share.expires_at });
    setCopied(false);
    void load();
  };

  const copy = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Share a read-only link" testId="share-dialog">
      <div className="space-y-4">
        <Alert variant="warning" data-testid="share-visibility">
          {SHARE_VISIBILITY_TEXT}
        </Alert>

        {made ? (
          <div className="space-y-2 rounded-lg border border-border p-3" data-testid="share-made">
            <p className="text-sm font-medium">Your link is ready. Copy it now: for safety it is shown only once.</p>
            <input readOnly value={made.url} onFocus={(e) => e.target.select()} className="w-full rounded-md border border-input bg-muted/40 px-3 py-2 font-mono text-xs" data-testid="share-url" aria-label="Share link" />
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => void copy()} data-testid="share-copy">
                {copied ? "Copied" : "Copy link"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => setMade(null)}>
                Make another link
              </Button>
              <span className="text-xs text-muted-foreground">{made.expires_at ? `Stops working ${when(made.expires_at)}.` : "Works until you turn it off."}</span>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              The link shows version {versionNumber} as it is saved now. Viewers can read and download it, and keep their own copy if they sign in; they can never change your design. Later changes you make
              don&apos;t appear in this link.
            </p>
            {hasUnsavedChanges && <Alert variant="info">You have changes that aren&apos;t saved yet. Save first if you want them in the link.</Alert>}
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">Show</legend>
              <Check label="Design code" help="Always included." checked disabled onChange={() => {}} testId="share-include-design" />
              <Check label="Testbench" checked={testbench} onChange={setTestbench} testId="share-include-testbench" />
              <Check label="Description" help={hasDescription ? undefined : "This design has no description."} checked={description && hasDescription} disabled={!hasDescription} onChange={setDescription} testId="share-include-description" />
              <Check label="Last simulation result" help={hasSimulation ? undefined : "Run Simulate and Save first to include a result."} checked={simulation && hasSimulation} disabled={!hasSimulation} onChange={setSimulation} testId="share-include-simulation" />
            </fieldset>
            <Input label="Name to show on the link (optional)" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={60} help="Leave empty to share without a name. Your email and profile are never shown." data-testid="share-author" />
            <Select label="Link stops working after" value={expiry} onChange={(e) => setExpiry(e.target.value)} options={EXPIRY_OPTIONS.map((o) => ({ value: o.value, label: o.label }))} data-testid="share-expiry" />
            <Check label="I understand that anyone with the link can view what it shows." checked={understood} onChange={setUnderstood} testId="share-understood" />
            {error && <Alert variant="danger">{error}</Alert>}
            <div className="flex justify-end">
              <Button onClick={() => void create()} disabled={busy || !understood} data-testid="share-create">
                {busy ? "Making the link…" : "Make link"}
              </Button>
            </div>
          </div>
        )}

        <div>
          <h3 className="mb-2 text-sm font-semibold">Links for this design</h3>
          {shares === null ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : shares.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="share-none">
              No links yet.
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border" data-testid="share-list">
              {shares.map((s) => {
                const st = shareState(s);
                const parts = ["design", s.include_testbench && "testbench", s.include_description && "description", s.include_simulation && "simulation result"].filter(Boolean).join(", ");
                return (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm" data-testid="share-row" data-state={st}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs">…{s.token_hint}</span>
                        <Badge variant={st === "live" ? "success" : "neutral"}>{st === "live" ? "Working" : st === "revoked" ? "Turned off" : "Expired"}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Version {s.source_version_number} · shows {parts}
                        {s.author_label ? ` · as "${s.author_label}"` : ""} · made {when(s.created_at)}
                        {s.expires_at && st === "live" ? ` · until ${when(s.expires_at)}` : ""}
                      </p>
                    </div>
                    {st === "live" ? (
                      <Button
                        size="sm"
                        variant="outline"
                        data-testid="share-revoke"
                        onClick={async () => {
                          if (!db) return;
                          await revokeShare(db, s.id);
                          void load();
                        }}
                      >
                        Turn off
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-testid="share-delete"
                        onClick={async () => {
                          if (!db) return;
                          await deleteShare(db, s.id);
                          void load();
                        }}
                      >
                        Remove
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
