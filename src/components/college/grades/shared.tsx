"use client";

import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { fieldBase } from "@/components/ui/Input";
import type { Answer } from "@/lib/college/api";
import { feedbackKind, feedbackPlace, FEEDBACK_KINDS, fileName, fileOf, historyText, type FileKind, type HistoryLine } from "@/lib/college/grades";
import { moment } from "@/lib/college/text";
import type { Sheet } from "@/lib/college/xlsx";
import { cn } from "@/lib/utils/cn";
import { saveFile } from "../ui";

/**
 * Bars that stand side by side: how many students, or how much work, in each of some ordered groups. One measure, so one colour. The numbers stand on the
 * bars, which makes the chart its own table; a screen reader gets them as a list.
 */
export function Columns({ values, labels, unit, caption, testId, every = 1 }: { values: number[]; labels: string[]; unit: [one: string, many: string]; caption: string; testId?: string; /** Labels below: each one, or only some where they are many. */ every?: number }) {
  const top = Math.max(1, ...values);
  const words = (v: number, i: number) => `${labels[i]}: ${v.toLocaleString("en-IN")} ${v === 1 ? unit[0] : unit[1]}`;
  return (
    <figure data-testid={testId}>
      <figcaption className="mb-2 text-sm text-muted-foreground">{caption}</figcaption>
      <ul className="flex h-36 items-end gap-0.5 border-b border-border" aria-label={caption}>
        {values.map((v, i) => (
          <li key={labels[i]} className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end" title={words(v, i)}>
            <span className="sr-only">{words(v, i)}</span>
            {v > 0 && (
              <span aria-hidden="true" className="mb-0.5 text-xs tabular-nums text-muted-foreground group-hover:text-foreground">
                {v}
              </span>
            )}
            <span aria-hidden="true" className="w-full max-w-10 rounded-t bg-brand transition-opacity group-hover:opacity-80" style={{ height: `${(v / top) * 82}%` }} />
          </li>
        ))}
      </ul>
      <div aria-hidden="true" className="mt-1 flex gap-0.5 text-[0.6875rem] leading-tight text-muted-foreground">
        {labels.map((l, i) => (
          <span key={l} className={cn("min-w-0 flex-1 text-center", every > 1 && "whitespace-nowrap")}>
            {i % every === 0 ? l.replace("–", every > 1 ? "–" : "–\u200b") : ""}
          </span>
        ))}
      </div>
    </figure>
  );
}

/** How much of a whole, with the words that say it. */
export function Meter({ label, value, children }: { label: string; /** 0 to 100, or null when there is nothing to measure. */ value: number | null; children?: ReactNode }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="flex flex-wrap justify-between gap-x-3">
        <span className="min-w-0 break-words">{label}</span>
        <span className="tabular-nums text-muted-foreground">{children ?? (value === null ? "–" : `${Math.round(value)}%`)}</span>
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {value !== null && <div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />}
      </div>
    </div>
  );
}

/** Why final marks change. It stays in the history for good. */
export function Reason({ value, onChange, was }: { value: string; onChange: (v: string) => void; was: string }) {
  return (
    <label className="block space-y-1 text-sm" data-testid="reason">
      <span className="font-medium">Reason for the change</span>
      <input value={value} maxLength={1000} onChange={(e) => onChange(e.target.value)} className={cn(fieldBase, "h-9 w-full")} data-testid="reason-input" />
      <span className="block text-xs text-muted-foreground">It replaces {was}. The old marks, your name and the reason stay in the history.</span>
    </label>
  );
}
export const NEEDS_REASON = "Say in a few words why the marks change.";

export function HistoryList({ lines, where }: { lines: HistoryLine[]; where?: boolean }) {
  return (
    <ul className="divide-y divide-border text-sm" data-testid="grade-history">
      {lines.map((h) => (
        <li key={h.id} className="py-2.5 first:pt-0 last:pb-0" data-entity={h.entity}>
          {where && (h.student || h.item) && <p className="text-muted-foreground">{[h.student && `${h.student}${h.roll_number ? ` (${h.roll_number})` : ""}`, h.item].filter(Boolean).join(", ")}</p>}
          <p className="font-medium">{historyText(h)}</p>
          {h.question && <p className="break-words text-muted-foreground">{h.question}</p>}
          {h.reason && <p className="break-words">Reason: {h.reason}</p>}
          <p className="text-xs text-muted-foreground">
            {h.actor ?? "Automatic"}, {moment(h.at)}
          </p>
        </li>
      ))}
    </ul>
  );
}

const MIME = { csv: "text/csv;charset=utf-8", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
/** Two buttons: the records are asked for at the click, with the rights the person has then. */
export function ExportButtons<T>({ name, load, sheets }: { name: string; load: () => Promise<Answer<T>>; sheets: (d: T) => Sheet[] }) {
  const [busy, setBusy] = useState<FileKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const get = async (kind: FileKind) => {
    setBusy(kind);
    const r = await load();
    setBusy(null);
    setError(r.error);
    if (r.error === null) saveFile(fileName(name, kind), fileOf(sheets(r.data), kind), MIME[kind]);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {(["xlsx", "csv"] as const).map((k) => (
        <Button key={k} size="sm" variant="outline" disabled={busy !== null} onClick={() => void get(k)} data-testid={`export-${k}`}>
          {busy === k ? "Preparing…" : k === "csv" ? "Export CSV" : "Export Excel"}
        </Button>
      ))}
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}

/** What sort of comment it is, and for code: where. */
export interface FeedbackMeta {
  kind: string;
  file: string;
  line: string;
}
export const NO_META: FeedbackMeta = { kind: "comment", file: "", line: "" };
export const metaRow = (m: FeedbackMeta) => ({ kind: m.kind, file: m.kind === "code" && m.file.trim() ? m.file.trim() : null, line: m.kind === "code" && Number.isInteger(Number(m.line)) && Number(m.line) > 0 ? Number(m.line) : null });
export function FeedbackFields({ value, onChange, files }: { value: FeedbackMeta; onChange: (v: FeedbackMeta) => void; files?: string[] }) {
  return (
    <div className="flex flex-wrap gap-2 text-sm">
      <select aria-label="Kind of feedback" value={value.kind} onChange={(e) => onChange({ ...value, kind: e.target.value })} className={cn(fieldBase, "h-9 min-w-0 flex-1 py-1")} data-testid="feedback-kind">
        {FEEDBACK_KINDS.map((k) => (
          <option key={k.value} value={k.value}>
            {k.label}
          </option>
        ))}
      </select>
      {value.kind === "code" && (
        <>
          {files?.length ? (
            <select aria-label="File" value={value.file} onChange={(e) => onChange({ ...value, file: e.target.value })} className={cn(fieldBase, "h-9 min-w-0 flex-1 py-1")} data-testid="feedback-file">
              <option value="">Any file</option>
              {files.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          ) : null}
          <input aria-label="Line" placeholder="Line" type="number" min={1} value={value.line} onChange={(e) => onChange({ ...value, line: e.target.value })} className={cn(fieldBase, "h-9 w-20")} data-testid="feedback-line" />
        </>
      )}
    </div>
  );
}
/** "Code review, counter.v, line 7". Nothing for an ordinary comment. */
export function FeedbackTag({ f }: { f: { kind?: string; file?: string | null; line?: number | null } }) {
  if (!f.kind || f.kind === "comment") return null;
  return <p className="text-xs font-medium text-muted-foreground">{[feedbackKind(f.kind), feedbackPlace(f)].filter(Boolean).join(", ")}</p>;
}
