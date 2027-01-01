"use client";

import dynamic from "next/dynamic";
import { useCallback, useMemo, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { KIND_LABEL } from "@/lib/learn/quiz";
import type { PublicQuestion, ServerAnswer } from "@/lib/learn/serverQuiz";
import { FlowRunner, defaultValues, stepIndex } from "@/lib/lab/fab/flow";
import type { RenderMaterial } from "@/lib/lab/fab/process";
import { CrossSectionView, MATERIAL_LABEL, presentMaterials, sectionRange } from "@/components/lab/manufacturing/CrossSection";

// The 3D viewport (three.js) loads only when a model question is shown.
const ModelPick = dynamic(() => import("@/components/learn/platform/ModelPick"), {
  ssr: false,
  loading: () => (
    <div className="grid h-72 place-items-center rounded-lg border border-border bg-muted/30 text-sm text-muted-foreground sm:h-80" role="status">
      Loading the 3D model…
    </div>
  ),
});

const runner = new FlowRunner(16);

/**
 * One question of a quiz graded by the database. The student picks or types an answer and can change it until the
 * quiz is submitted; nothing here knows the right answer, so nothing is marked right or wrong before submission.
 */
export function AnswerInput({
  q,
  index,
  total,
  value,
  onChange,
  disabled = false,
}: {
  q: PublicQuestion;
  index: number;
  total: number;
  value: ServerAnswer | undefined;
  onChange(v: ServerAnswer): void;
  disabled?: boolean;
}) {
  return (
    <fieldset className="rounded-xl border border-border bg-card p-5" data-testid={`question-${q.id}`} data-kind={q.kind} disabled={disabled}>
      <legend className="sr-only">
        Question {index + 1} of {total}
      </legend>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Question {index + 1} of {total} · {KIND_LABEL[q.kind]}
      </p>
      <p className="mt-1 font-semibold text-foreground">{q.prompt}</p>
      <div className="mt-3">
        {q.kind === "mcq" && <Choices options={q.options} picked={typeof value === "number" ? value : null} onPick={(i) => onChange(i)} />}
        {q.kind === "true-false" && <Choices options={["True", "False"]} picked={value === true ? 0 : value === false ? 1 : null} onPick={(i) => onChange(i === 0)} />}
        {q.kind === "order" && <OrderList items={q.items} value={Array.isArray(value) ? value : null} onChange={onChange} />}
        {q.kind === "identify" && <IdentifyPick step={q.scene.step} value={typeof value === "string" ? value : null} onChange={onChange} />}
        {q.kind === "match" && <MatchPairs lefts={q.lefts} rights={q.rights} value={value && typeof value === "object" && !Array.isArray(value) ? value : {}} onChange={onChange} />}
        {q.kind === "logic" && <LogicAnswer q={q} picked={value === 0 || value === 1 ? value : null} onPick={onChange} />}
        {q.kind === "calculation" && <CalcAnswer unit={q.unit} value={typeof value === "number" ? value : null} onChange={onChange} />}
        {q.kind === "model" && <ModelAnswer modelId={q.modelId} level={q.level} value={typeof value === "string" ? value : null} onChange={onChange} />}
      </div>
    </fieldset>
  );
}

/** Also used by the quizzes of college courses, where several can be right (`many`). */
export function Choices({ options, picked, onPick, many = false }: { options: string[]; picked: number | number[] | null; onPick(i: number): void; many?: boolean }) {
  return (
    <div className="space-y-2" role={many ? "group" : "radiogroup"}>
      {options.map((opt, i) => {
        const on = Array.isArray(picked) ? picked.includes(i) : picked === i;
        return (
          <button
            key={`${i}:${opt}`}
            type="button"
            role={many ? "checkbox" : "radio"}
            aria-checked={on}
            onClick={() => onPick(i)}
            className={cn(
              "flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              on ? "border-brand bg-brand/10" : "border-border hover:border-brand/40 hover:bg-muted/40",
            )}
            data-testid="option"
          >
            <span className={cn("mt-0.5 h-3.5 w-3.5 shrink-0 border", many ? "rounded-sm" : "rounded-full", on ? "border-brand bg-brand" : "border-muted-foreground/50")} aria-hidden="true" />
            <span className="min-w-0 break-words">{opt}</span>
          </button>
        );
      })}
    </div>
  );
}

function OrderList({ items, value, onChange }: { items: string[]; value: string[] | null; onChange(v: string[]): void }) {
  // The database serves the items already shuffled; the student's order is the answer.
  const order = value && value.length === items.length ? value : items;
  const move = (i: number, d: -1 | 1) => {
    const n = order.slice();
    [n[i], n[i + d]] = [n[i + d], n[i]];
    onChange(n);
  };
  return (
    <div className="space-y-2">
      <ol className="space-y-1.5" aria-label="Your order">
        {order.map((it, i) => (
          <li key={it} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm" data-testid="order-item">
            <span className="w-5 font-mono text-xs text-muted-foreground">{i + 1}.</span>
            <span className="flex-1">{it}</span>
            <span className="flex gap-1">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move "${it}" up`} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-30" data-testid="move-up">
                ↑
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === order.length - 1} aria-label={`Move "${it}" down`} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-30" data-testid="move-down">
                ↓
              </button>
            </span>
          </li>
        ))}
      </ol>
      {!value && (
        <button type="button" onClick={() => onChange(order)} className="text-sm font-medium text-brand hover:underline" data-testid="order-keep">
          Use this order
        </button>
      )}
      {value && <p className="text-xs text-muted-foreground">Order saved. You can still move items until you submit.</p>}
    </div>
  );
}

function IdentifyPick({ step, value, onChange }: { step: string; value: string | null; onChange(m: string): void }) {
  const state = useMemo(() => runner.after(defaultValues(), stepIndex(step)), [step]);
  const range = useMemo(() => sectionRange([state]), [state]);
  const materials = useMemo(() => presentMaterials([state]), [state]);
  const picked = (value as RenderMaterial | null) ?? null;
  return (
    <div className="space-y-2">
      <div className="max-w-xl">
        <CrossSectionView state={state} hidden={new Set()} yRange={range} onPick={(m) => onChange(m)} picked={picked} testId="identify-section" />
      </div>
      <p className="text-xs text-muted-foreground">Click a region of the cross-section, or choose from the list. Drawn at equal horizontal and vertical scale; very thin films are drawn thicker so they stay visible.</p>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Materials in this cross-section">
        {materials.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={picked === m}
            onClick={() => onChange(m)}
            className={cn("rounded-full border px-2.5 py-0.5 text-xs", picked === m ? "border-brand bg-brand/10 text-brand" : "border-border text-muted-foreground hover:bg-muted")}
            data-testid={`pick-${m}`}
          >
            {MATERIAL_LABEL[m]}
          </button>
        ))}
      </div>
      <p className="text-sm text-foreground" aria-live="polite">
        {picked ? (
          <>
            Selected: <span className="font-semibold">{MATERIAL_LABEL[picked] ?? picked}</span>
          </>
        ) : (
          "Nothing selected yet."
        )}
      </p>
    </div>
  );
}

function ModelAnswer({ modelId, level, value, onChange }: { modelId: string; level?: string; value: string | null; onChange(id: string): void }) {
  const [label, setLabel] = useState<string | null>(null);
  const onPick = useCallback(
    (id: string, name: string) => {
      setLabel(name);
      onChange(id);
    },
    [onChange],
  );
  return (
    <div className="space-y-2">
      <ModelPick modelId={modelId} level={level} onPick={onPick} />
      <p className="text-xs text-muted-foreground">Drag to rotate, scroll or pinch to zoom, and click a part to select it. The model is a simplified illustration, not to scale.</p>
      <p className="text-sm text-foreground" aria-live="polite" data-testid="model-picked">
        {value ? (
          <>
            Selected: <span className="font-semibold">{label ?? humanize(value)}</span>
          </>
        ) : (
          "Nothing selected yet."
        )}
      </p>
    </div>
  );
}

function MatchPairs({ lefts, rights, value, onChange }: { lefts: string[]; rights: string[]; value: Record<string, string>; onChange(v: Record<string, string>): void }) {
  return (
    <div className="space-y-2">
      {lefts.map((l) => (
        <div key={l} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-40 shrink-0 font-medium">{l}</span>
          <select
            value={value[l] ?? ""}
            onChange={(e) => {
              const n = { ...value };
              if (e.target.value) n[l] = e.target.value;
              else delete n[l];
              onChange(n);
            }}
            aria-label={`Match for ${l}`}
            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2 py-1.5"
            data-testid={`match-${l}`}
          >
            <option value="">Choose…</option>
            {rights.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      ))}
    </div>
  );
}

function LogicAnswer({ q, picked, onPick }: { q: Extract<PublicQuestion, { kind: "logic" }>; picked: 0 | 1 | null; onPick(v: 0 | 1): void }) {
  return (
    <div className="space-y-2">
      <div className="rounded-lg border border-border bg-muted/30 p-3 font-mono text-xs leading-relaxed" data-testid="logic-circuit">
        <p>Inputs: {Object.entries(q.inputs).map(([k, v]) => `${k} = ${v}`).join(", ")}</p>
        {q.nodes.map((n) => (
          <p key={n.id}>
            {n.id} = {n.gate}({n.from.join(", ")})
          </p>
        ))}
        <p className="font-semibold">What is {q.ask}?</p>
      </div>
      <div className="flex gap-2" role="radiogroup" aria-label="Output value">
        {([0, 1] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={picked === v}
            onClick={() => onPick(v)}
            className={cn("w-16 rounded-lg border py-2 font-mono text-sm", picked === v ? "border-brand bg-brand/10" : "border-border hover:border-brand/40 hover:bg-muted/40")}
            data-testid={`logic-${v}`}
          >
            {v}
          </button>
        ))}
      </div>
    </div>
  );
}

export function CalcAnswer({ unit, value, onChange, onClear }: { unit?: string; value: number | null; onChange(n: number): void; onClear?(): void }) {
  const [v, setV] = useState(value != null ? String(value) : "");
  return (
    <div className="flex items-center gap-2">
      <input
        type="number"
        step="any"
        inputMode="decimal"
        value={v}
        onChange={(e) => {
          setV(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(n)) onChange(n);
          else onClear?.();
        }}
        aria-label="Your answer"
        className="w-40 rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
        data-testid="calc-input"
      />
      {unit && <span className="text-sm text-muted-foreground">{unit}</span>}
    </div>
  );
}

export const humanize = (id: string) => id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());

/** A stored answer as text, for the result review. */
export function answerText(q: PublicQuestion | undefined, v: unknown): string {
  if (v == null) return "No answer";
  if (q?.kind === "mcq" && typeof v === "number") return q.options[v] ?? String(v);
  if (typeof v === "boolean") return v ? "True" : "False";
  if (Array.isArray(v)) return v.map(String).join(" → ");
  if (typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${k}: ${String(x)}`).join("; ");
  if (q?.kind === "identify" && typeof v === "string") return MATERIAL_LABEL[v as RenderMaterial] ?? v;
  if (q?.kind === "model" && typeof v === "string") return humanize(v);
  if (q?.kind === "calculation" && typeof v === "number") return `${v}${q.unit ? ` ${q.unit}` : ""}`;
  return String(v);
}

/** The right answer as text (the database sends a display value). */
export function rightAnswerText(q: PublicQuestion | undefined, v: unknown): string {
  if (v == null) return "";
  if (q?.kind === "identify" && typeof v === "string") return MATERIAL_LABEL[v as RenderMaterial] ?? v;
  if (q?.kind === "model" && typeof v === "string") return humanize(v);
  return answerText(q?.kind === "mcq" ? undefined : q, v);
}
