"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils/cn";

/** Small dark-lab UI primitives for the engine workbench (the lab is always dark). */

export function LabButton({
  active,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 disabled:pointer-events-none disabled:opacity-40",
        active
          ? "border-teal-400/70 bg-teal-500/20 text-teal-100"
          : "border-slate-600/60 bg-slate-800/80 text-slate-200 hover:bg-slate-700/80",
        className,
      )}
    />
  );
}

export function Panel({ title, children, className, actions }: { title?: string; children: ReactNode; className?: string; actions?: ReactNode }) {
  return (
    <section className={cn("rounded-lg border border-slate-700/70 bg-slate-900/85 text-slate-200 shadow-xl backdrop-blur", className)}>
      {title && (
        <header className="flex items-center justify-between gap-2 border-b border-slate-700/70 px-3 py-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h2>
          {actions}
        </header>
      )}
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Slider({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  onChange,
  format,
  id,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  id: string;
}) {
  return (
    <label htmlFor={id} className="block text-xs text-slate-300">
      <span className="flex justify-between">
        <span>{label}</span>
        <span className="font-mono text-slate-400">{format ? format(value) : value.toFixed(2)}</span>
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full accent-teal-400"
      />
    </label>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: Array<{ value: T; label: string; disabled?: boolean }>;
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border border-slate-600/60 bg-slate-800/80 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "h-7 rounded px-2.5 text-xs font-medium transition-colors disabled:opacity-40",
            value === o.value ? "bg-teal-500/25 text-teal-100" : "text-slate-300 hover:bg-slate-700/70",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: string; id: string }) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-center justify-between gap-3 text-xs text-slate-300">
      <span>{label}</span>
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-teal-400" />
    </label>
  );
}
