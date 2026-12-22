"use client";

/** The small form pieces the project settings and the simulation configuration share. */
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils/cn";

export const field = "w-full rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
export const label = "mb-0.5 block text-xs font-medium text-muted-foreground";

export const lines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
export const mapText = (m: Record<string, string>) =>
  Object.entries(m)
    .map(([k, v]) => (v ? `${k}=${v}` : k))
    .join("\n");
export const parseMap = (s: string) => {
  const out: Record<string, string> = {};
  for (const l of lines(s)) {
    const i = l.indexOf("=");
    if (i < 0) out[l] = "";
    else out[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  return out;
};

/** A textarea that edits a list or map, committed when it loses focus (so typing isn't fought by re-parsing). */
export function ListField({ id, value, onCommit, placeholder, testId }: { id: string; value: string; onCommit: (s: string) => void; placeholder: string; testId: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <textarea
      id={id}
      className={cn(field, "min-h-[3.25rem] font-mono text-xs")}
      rows={2}
      value={text}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onCommit(text)}
      data-testid={testId}
    />
  );
}
