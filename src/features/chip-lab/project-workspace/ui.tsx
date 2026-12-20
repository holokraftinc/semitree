"use client";

import type { ReactNode } from "react";
import { diffLines, hunks } from "../git/merge";

export const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—");
export const bytesLabel = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

export const inputClass =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

export function Card({ title, children, actions, testId }: { title?: string; children: ReactNode; actions?: ReactNode; testId?: string }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 sm:p-5" data-testid={testId}>
      {(title || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold tracking-tight">{title}</h2>}
          {actions && <div className="flex flex-wrap gap-1.5">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function Fact({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words text-sm" data-testid={testId}>
        {children}
      </dd>
    </div>
  );
}

/** Plain text, shown as text (never as HTML). */
export function TextBlock({ text, testId, maxHeight = "28rem" }: { text: string; testId?: string; maxHeight?: string }) {
  return (
    <pre className="overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed" style={{ maxHeight }} data-testid={testId}>
      {text || "(no text)"}
    </pre>
  );
}

/** A line diff between two texts, as hunks with context. */
export function DiffView({ a, b, testId }: { a: string; b: string; testId?: string }) {
  const lines = diffLines(a, b);
  const hs = hunks(lines, 2);
  const added = lines.filter((l) => l.kind === "add").length;
  const removed = lines.filter((l) => l.kind === "del").length;
  return (
    <div data-testid={testId}>
      <p className="mb-2 text-xs text-muted-foreground" data-testid={testId ? `${testId}-stats` : undefined}>
        {added === 0 && removed === 0 ? "No differences." : `${added} line${added === 1 ? "" : "s"} added, ${removed} removed.`}
      </p>
      {hs.length > 0 && (
        <div className="max-h-[28rem] overflow-auto rounded-md border border-border font-mono text-xs">
          {hs.map((h, i) => (
            <div key={i} className={i ? "border-t border-dashed border-border" : ""}>
              {h.lines.map((l, j) => (
                <div key={j} className={l.kind === "add" ? "bg-success/10 text-success" : l.kind === "del" ? "bg-danger/10 text-danger" : ""}>
                  <span className="inline-block w-5 select-none text-center text-muted-foreground">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}</span>
                  <span className="whitespace-pre-wrap break-all">{l.text}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export async function readFileBytes(f: File): Promise<Uint8Array> {
  return new Uint8Array(await f.arrayBuffer());
}
