"use client";

/** The parts of the compile settings that belong to the engine: which files, how much the compiler reports, what it supports. */
import { cn } from "@/lib/utils/cn";
import type { WarningLevel } from "../compiler/compiler-types";
import { PRODUCT } from "../branding";
import { LANGUAGE_FEATURES, SUPPORT_LABEL } from "./language-support";

const label = "mb-0.5 block text-xs font-medium text-muted-foreground";
const help = "mt-1 text-[11px] leading-snug text-muted-foreground";

/** Every design source, each in or out of the compile. Testbenches, include files and documents aren't sources, so they aren't listed. */
export function SourceSelection({ sources, exclude, onExclude }: { sources: string[]; exclude: string[]; onExclude: (next: string[]) => void }) {
  const used = sources.filter((s) => !exclude.includes(s)).length;
  const others = exclude.filter((e) => !sources.includes(e));
  return (
    <details data-testid="ws-sources">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">
        Source files:{" "}
        <span className="text-foreground" data-testid="ws-sources-count">
          {used === sources.length ? `all ${sources.length}` : `${used} of ${sources.length}`}
        </span>
      </summary>
      <div className="mt-1 max-h-48 space-y-0.5 overflow-auto rounded-md border border-border p-1.5">
        {sources.map((s) => (
          <label key={s} className="flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={!exclude.includes(s)} onChange={(e) => onExclude(e.target.checked ? exclude.filter((x) => x !== s) : [...exclude, s])} data-testid="ws-source" data-path={s} />
            <span className="break-all font-mono">{s}</span>
          </label>
        ))}
        {!sources.length && <p className="text-xs text-muted-foreground">No Verilog or SystemVerilog design files yet.</p>}
      </div>
      {used < sources.length && (
        <button type="button" className="mt-1 text-xs underline" onClick={() => onExclude(others)} data-testid="ws-sources-all">
          Use all source files
        </button>
      )}
      <p className={help}>Include files are found through the include folders. Testbenches are added by Run testbench. Documents, constraints and scripts are never compiled.</p>
    </details>
  );
}

const PROFILES: { value: WarningLevel; label: string; text: string }[] = [
  { value: "minimal", label: "Errors only", text: "Almost no warnings." },
  { value: "standard", label: "Standard", text: "Undeclared signals, port and width problems, and other common mistakes." },
  { value: "detailed", label: "Detailed", text: "Adds loops that never wait, unconnected inputs, mixed time units and blocks that wake up more often than written." },
];

export function CompilerProfile({ value, onChange }: { value: WarningLevel; onChange: (v: WarningLevel) => void }) {
  return (
    <div>
      <label htmlFor="ws-profile" className={label}>
        Compiler profile
      </label>
      <select id="ws-profile" className="w-full rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring" value={value} onChange={(e) => onChange(e.target.value as WarningLevel)} data-testid="ws-profile">
        {PROFILES.map((x) => (
          <option key={x.value} value={x.value}>
            {x.label}
          </option>
        ))}
      </select>
      <p className={help}>{PROFILES.find((x) => x.value === value)?.text} Errors are always reported.</p>
      <p className={help} data-testid="ws-target-simulator">
        Target simulator: {PRODUCT.simulator}. It is the only one, so there is nothing to choose.
      </p>
    </div>
  );
}

const levelCls = { supported: "text-success", partial: "text-warning", unsupported: "text-danger", untested: "text-muted-foreground" } as const;

/** The tested feature list, so nobody has to find out by trial and error. */
export function LanguageSupport() {
  return (
    <details data-testid="ws-language-support">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">Which language features work</summary>
      <p className={help}>Each line was tested on this compiler. Chip Lab supports part of SystemVerilog, not all of it.</p>
      <ul className="mt-1 max-h-72 space-y-1 overflow-auto text-xs">
        {LANGUAGE_FEATURES.map((f) => (
          <li key={f.id} data-testid="ws-language-feature" data-level={f.level}>
            {f.name}: <span className={cn("font-medium", levelCls[f.level])}>{SUPPORT_LABEL[f.level]}</span>
            {f.note && <span className="block text-[11px] text-muted-foreground">{f.note}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}
