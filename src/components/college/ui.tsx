"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { fieldBase } from "@/components/ui/Input";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { invitationLink } from "@/lib/college/routes";
import { logoUrls } from "@/lib/college/logo";
import { mailInvitations, PAGE, type Answer, type Db, type MailResult, type NewLink } from "@/lib/college/api";
import { statusLabel, day } from "@/lib/college/text";
import { cn } from "@/lib/utils/cn";

export { Dialog };

/** A card with a heading, as on the student dashboard. */
export function Panel({ title, action, children, testId, intro }: { title: string; action?: ReactNode; children: ReactNode; testId?: string; intro?: string }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5" data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {intro && <p className="mt-1 text-sm text-muted-foreground">{intro}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const s = statusLabel(status);
  return <Badge variant={s.tone}>{s.label}</Badge>;
}

/** Loads something when `key` changes, and again with reload(). The old answer stays on screen while a new one loads. */
export function useLoad<T>(load: (() => Promise<Answer<T>>) | null, key: string) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const run = useRef(0);
  const fn = useRef(load);
  fn.current = load;
  const reload = useCallback(async () => {
    if (!fn.current) return;
    const mine = ++run.current;
    setState((s) => ({ ...s, loading: true }));
    const r = await fn.current();
    if (mine !== run.current) return;
    setState((s) => (r.error !== null ? { data: s.data, error: r.error, loading: false } : { data: r.data, error: null, loading: false }));
  }, []);
  const ready = !!load;
  useEffect(() => {
    const mine = run;
    void reload();
    return () => {
      mine.current++;
    };
  }, [key, ready, reload]);
  return { ...state, reload };
}

/** A question before something that is hard to take back. The action's error stays in the dialog. */
export function ConfirmDialog({ open, onClose, title, children, confirm, danger = false, run }: { open: boolean; onClose: () => void; title: string; children: ReactNode; confirm: string; danger?: boolean; run: () => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);
  return (
    <Dialog open={open} onClose={() => !busy && onClose()} title={title} testId="confirm-dialog">
      <div className="space-y-4 text-sm">
        <div className="text-muted-foreground">{children}</div>
        {error && <Alert variant="danger">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Go back
          </Button>
          <Button
            variant={danger ? "danger" : "primary"}
            disabled={busy}
            data-testid="confirm-yes"
            onClick={async () => {
              setBusy(true);
              setError(null);
              const e = await run();
              setBusy(false);
              if (e) setError(e);
              else onClose();
            }}
          >
            {busy ? "Working…" : confirm}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function Pager({ page, total, onPage }: { page: number; total: number; onPage: (p: number) => void }) {
  if (total <= PAGE && page === 0) return null;
  const last = Math.max(0, Math.ceil(total / PAGE) - 1);
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-sm">
      <Button size="sm" variant="outline" disabled={page === 0} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <span className="text-muted-foreground">
        {Math.min(page * PAGE + 1, total).toLocaleString("en-IN")} to {Math.min((page + 1) * PAGE, total).toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}
      </span>
      <Button size="sm" variant="outline" disabled={page >= last} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
}

/** Waits for a pause in typing before it searches. */
export function SearchBox({ label, onSearch }: { label: string; onSearch: (q: string) => void }) {
  const [v, setV] = useState("");
  const first = useRef(true);
  const cb = useRef(onSearch);
  cb.current = onSearch;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => cb.current(v.trim()), 300);
    return () => clearTimeout(t);
  }, [v]);
  return <input type="search" aria-label={label} placeholder={label} value={v} onChange={(e) => setV(e.target.value)} className={cn(fieldBase, "h-9 w-full sm:w-64")} data-testid="search" />;
}

export function FilterSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<{ value: string; label: string }> }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn(fieldBase, "h-9 min-w-0 max-w-full grow basis-[45%] py-1 sm:grow-0 sm:basis-auto")} data-testid={`filter-${label.toLowerCase().replace(/\s+/g, "-")}`}>
      <option value="">{label}: all</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** A college's logo, or its first letter. Logos are private files, so each needs a signed address. */
export function CollegeLogo({ db, path, name, size = 48 }: { db: Db | null; path: string | null; name: string; size?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (db && path) void logoUrls(db, [path]).then((m) => live && setUrl(m[path] ?? null));
    return () => {
      live = false;
    };
  }, [db, path]);
  const box = { width: size, height: size };
  if (url)
    // eslint-disable-next-line @next/next/no-img-element -- static export, and a signed address
    return <img src={url} alt={`Logo of ${name}`} style={box} className="shrink-0 rounded-lg border border-border bg-white object-contain p-1" data-testid="college-logo" />;
  return (
    <span aria-hidden="true" style={box} className="flex shrink-0 items-center justify-center rounded-lg bg-brand/10 text-lg font-bold text-brand">
      {name.replace(/^the /i, "").charAt(0).toUpperCase()}
    </span>
  );
}

export function CopyButton({ text, label = "Copy link" }: { text: string; label?: string }) {
  const [state, setState] = useState<"" | "ok" | "no">("");
  return (
    <Button
      size="sm"
      variant="outline"
      data-testid="copy-link"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setState("ok");
        } catch {
          setState("no");
        }
      }}
    >
      {state === "ok" ? "Copied" : state === "no" ? "Select and copy it" : label}
    </Button>
  );
}

/** Emails a new invitation, and shows its link in any case: this is the only time it can be shown. */
export function LinkResult({ db, link }: { db: Db; link: NewLink }) {
  const [mail, setMail] = useState<MailResult | "sending">("sending");
  useEffect(() => {
    let live = true;
    setMail("sending");
    void mailInvitations(db, [link.token]).then((r) => live && setMail(r.result));
    return () => {
      live = false;
    };
  }, [db, link.token]);
  const url = invitationLink(window.location.origin, link.token);
  return (
    <div className="space-y-3 text-sm" data-testid="link-result" data-mail={mail}>
      {mail === "sending" && <p className="text-muted-foreground">Sending the email…</p>}
      {mail === "sent" && <Alert variant="success">We emailed the invitation to {link.email}.</Alert>}
      {mail === "not_set_up" && <Alert variant="warning">The invitation is ready, but email isn&apos;t set up on Semitree yet. Copy the link and send it to {link.email} yourself.</Alert>}
      {mail === "failed" && <Alert variant="warning">The invitation is ready, but the email couldn&apos;t be sent. Copy the link and send it to {link.email} yourself. One address gets at most one email a minute and five a day.</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <input readOnly aria-label="Invitation link" value={url} onFocus={(e) => e.target.select()} className={cn(fieldBase, "h-9 min-w-0 flex-1 font-mono text-xs")} data-testid="invitation-link" />
        <CopyButton text={url} />
      </div>
      <p className="text-xs text-muted-foreground">
        It works once, until {day(link.expires_at)}, and only for {link.email}. We can&apos;t show it again. If it gets lost, use Send again.
      </p>
    </div>
  );
}

/** Saves a file that was made in the browser. */
export function saveFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A button that saves a text file made in the browser. */
export function DownloadButton({ name, text, children, variant = "outline", testId }: { name: string; text: () => string; children: ReactNode; variant?: "outline" | "primary"; testId?: string }) {
  return (
    <Button
      size="sm"
      variant={variant}
      data-testid={testId}
      onClick={() => saveFile(name, text(), `text/${name.endsWith(".csv") ? "csv" : "plain"};charset=utf-8`)}
    >
      {children}
    </Button>
  );
}
