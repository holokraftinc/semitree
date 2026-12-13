"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { ROUTES } from "@/lib/auth/routes";
import {
  findImportableWork,
  groupBySource,
  importConfirmedWork,
  itemId,
  keepLocally,
  keptLocally,
  loadAccountWork,
  readLocalWork,
  SOURCE_LABEL,
  summarize,
  type ImportItem,
} from "@/lib/auth/import-anonymous-work";
import { useAuth } from "./context";

type State = { phase: "loading" } | { phase: "unavailable" } | { phase: "ready"; items: ImportItem[] } | { phase: "done"; message: string; failed: boolean };

/** Finds work in this browser that the signed-in account doesn't have yet. Reads only; sends nothing. */
export function useImportableWork(enabled: boolean) {
  const { db, user } = useAuth();
  const [state, setState] = useState<State>({ phase: "loading" });
  const load = useCallback(async () => {
    if (!db || !user) return;
    setState({ phase: "loading" });
    const { account, error } = await loadAccountWork(db, keptLocally(window.localStorage, user.id));
    if (error) return setState({ phase: "unavailable" });
    setState({ phase: "ready", items: findImportableWork(readLocalWork(window.localStorage), account) });
  }, [db, user]);
  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);
  return { state, setState, reload: load };
}

/**
 * The review list: every item is shown with what it is and where it will go, ticked by default, and nothing is
 * sent until the user presses "Import selected". "Keep in this browser only" records the choice in this browser
 * so the same items are not offered again.
 */
export function ImportPanel({ onFinished, onDismiss, compact = false }: { onFinished?: () => void; onDismiss?: () => void; compact?: boolean }) {
  const { db, user, notify } = useAuth();
  const { state, setState, reload } = useImportableWork(true);
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);

  const items = useMemo(() => (state.phase === "ready" ? state.items : []), [state]);
  const selected = useMemo(() => chosen ?? new Set(items.map(itemId)), [chosen, items]);
  const groups = groupBySource(items);
  const toggle = (id: string) =>
    setChosen(() => {
      const s = new Set(selected);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });

  const confirm = async () => {
    if (!db || !user) return;
    const picked = items.filter((i) => selected.has(itemId(i)));
    const left = items.filter((i) => !selected.has(itemId(i)));
    setBusy(true);
    const results = await importConfirmedWork(db, picked);
    // What the user unticked stays in the browser and is not offered again.
    if (left.length) keepLocally(window.localStorage, user.id, left.map(itemId));
    setBusy(false);
    const failed = results.some((r) => r.outcome === "failed");
    const message = picked.length ? summarize(results) : "Nothing was imported. Your work stays in this browser.";
    setState({ phase: "done", message, failed });
    notify(message);
    onFinished?.();
  };

  const keepAll = () => {
    if (!user) return;
    keepLocally(window.localStorage, user.id, items.map(itemId));
    setState({ phase: "done", message: "Kept in this browser only. Nothing was sent to your account.", failed: false });
    onDismiss?.();
  };

  if (state.phase === "loading") return <p className="text-sm text-muted-foreground">Looking for work saved in this browser…</p>;
  if (state.phase === "unavailable")
    return (
      <Alert variant="warning" data-testid="import-unavailable">
        Importing isn&apos;t available right now, so nothing was sent. Your work is still in this browser. Please try again later.
      </Alert>
    );
  if (state.phase === "done")
    return (
      <div className="space-y-3" data-testid="import-done">
        <Alert variant={state.failed ? "warning" : "success"}>{state.message}</Alert>
        {state.failed && (
          <Button variant="outline" size="sm" onClick={() => void reload()}>
            Try the rest again
          </Button>
        )}
      </div>
    );
  if (!items.length)
    return (
      <p className="text-sm text-muted-foreground" data-testid="import-empty">
        There&apos;s nothing in this browser that your account doesn&apos;t already have.
      </p>
    );

  return (
    <div className="space-y-4" data-testid="import-panel">
      <div className={compact ? "max-h-[45vh] space-y-4 overflow-y-auto pr-1" : "space-y-4"}>
        {groups.map((g) => (
          <fieldset key={g.source} className="rounded-lg border border-border p-3" data-testid={`import-group-${g.source}`}>
            <legend className="px-1 text-sm font-semibold">
              {SOURCE_LABEL[g.source].title} <span className="font-normal text-muted-foreground">→ {SOURCE_LABEL[g.source].where}</span>
            </legend>
            <ul className="space-y-2">
              {g.items.map((i) => {
                const id = itemId(i);
                return (
                  <li key={id}>
                    <label className="flex cursor-pointer items-start gap-3 text-sm">
                      <input type="checkbox" className="mt-1" checked={selected.has(id)} onChange={() => toggle(id)} data-testid="import-item" data-item={id} />
                      <span>
                        <span className="font-medium">{i.title}</span>
                        <span className="block text-xs text-muted-foreground">{i.detail}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Nothing is sent until you confirm. Anything newer already in your account is kept; imported copies never replace it.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void confirm()} disabled={busy || selected.size === 0} data-testid="import-confirm">
          {busy ? "Importing…" : `Import selected (${selected.size})`}
        </Button>
        <Button variant="outline" onClick={keepAll} disabled={busy} data-testid="import-keep-local">
          Keep in this browser only
        </Button>
        {onDismiss && (
          <Button variant="ghost" onClick={onDismiss} disabled={busy} data-testid="import-later">
            Not now
          </Button>
        )}
      </div>
    </div>
  );
}

const DISMISSED = (userId: string) => `semitree.import-prompt-dismissed.${userId}`;

/**
 * Shown once after signing in, when this browser has work the account doesn't. Lives in AccountsProvider so it
 * follows any sign-in (Google, email code, password). "Not now" hides it until the next visit.
 */
export function ImportPrompt() {
  const { status, user, profile } = useAuth();
  const pathname = usePathname() ?? "/";
  const ready = status === "signed-in" && !!user && !!profile?.onboarding_completed;
  // Not on the account pages themselves (onboarding, the import page, settings).
  const here = !pathname.startsWith("/account/");
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    if (!user) return;
    try {
      setDismissed(window.sessionStorage.getItem(DISMISSED(user.id)) === "1");
    } catch {
      setDismissed(false);
    }
  }, [user]);
  const { state } = useImportableWork(ready && here && !dismissed);
  const ref = useRef<HTMLDivElement>(null);

  const dismiss = useCallback(() => {
    if (user) {
      try {
        window.sessionStorage.setItem(DISMISSED(user.id), "1");
      } catch {
        /* ignore */
      }
    }
    setDismissed(true);
  }, [user]);

  useEffect(() => {
    if (state.phase !== "ready" || !state.items.length) return;
    ref.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && dismiss();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [state, dismiss]);

  if (!ready || !here || dismissed || state.phase !== "ready" || !state.items.length) return null;
  return (
    <div className="fixed inset-0 z-[55] flex items-center justify-center bg-black/50 p-4">
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="import-title" className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-background p-6 shadow-xl" data-testid="import-prompt">
        <h2 id="import-title" className="text-lg font-semibold">
          Bring your work into your account?
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          This browser has work you saved before signing in. Choose what to add to your account. You can also do this later from{" "}
          <Link href={ROUTES.importWork} className="text-brand hover:underline" onClick={dismiss}>
            Import work
          </Link>
          .
        </p>
        <div className="mt-4">
          <ImportPanel compact onDismiss={dismiss} onFinished={() => setTimeout(dismiss, 2500)} />
        </div>
      </div>
    </div>
  );
}
