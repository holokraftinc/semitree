"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { cn } from "@/lib/utils/cn";
import { KIND_LABEL, grade, logicOutput, logicTrace, orderScore, shuffled, type CalculationQuestion, type LogicQuestion, type MatchQuestion, type Question, type Response } from "@/lib/learn/quiz";
import { LABS, labHref } from "@/lib/learn/labLaunch";
import { LAB_ENABLED } from "@/lib/features";
import { FlowRunner, defaultValues, stepIndex } from "@/lib/lab/fab/flow";
import type { RenderMaterial } from "@/lib/lab/fab/process";
import { CrossSectionView, MATERIAL_LABEL, presentMaterials, sectionRange } from "@/components/lab/manufacturing/CrossSection";

// The 3D viewport (three.js) loads only when a model question is shown.
const ModelPick = dynamic(() => import("./ModelPick"), {
  ssr: false,
  loading: () => (
    <div className="grid h-72 place-items-center rounded-lg border border-border bg-muted/30 text-sm text-muted-foreground sm:h-80" role="status">
      Loading the 3D model…
    </div>
  ),
});


const runner = new FlowRunner(16);

export interface Answered {
  response: Response;
  correct: boolean;
}

/**
 * One quiz question of any kind. The visitor answers, presses Check (or picks
 * directly for multiple choice and true/false) and sees why.
 */
export function QuestionCard({
  q,
  index,
  total,
  sources,
  onAnswered,
  allowRetry = false,
  from,
}: {
  q: Question;
  index: number;
  total?: number;
  /** Short citations by reference id. */
  sources?: Record<string, string>;
  onAnswered?(a: Answered): void;
  /** Inline checks can be retried; quiz questions are answered once. */
  allowRetry?: boolean;
  /** Lesson slug, for "open in the lab" links. */
  from?: string;
}) {
  const [result, setResult] = useState<Answered | null>(null);
  const [attempt, setAttempt] = useState(0);
  const submit = useCallback(
    (response: Response) => {
      const a = { response, correct: grade(q, response) };
      setResult(a);
      onAnswered?.(a);
    },
    [q, onAnswered],
  );
  const reset = () => {
    setResult(null);
    setAttempt((n) => n + 1);
  };
  const answered = result !== null;

  return (
    <fieldset className="rounded-xl border border-border bg-card p-5" data-testid={`question-${q.id}`} data-kind={q.kind}>
      <legend className="sr-only">
        Question {index + 1}
        {total ? ` of ${total}` : ""}
      </legend>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {total ? `Question ${index + 1} of ${total} · ` : ""}
        {KIND_LABEL[q.kind]}
      </p>
      <p className="mt-1 font-semibold text-foreground">{q.prompt}</p>
      <div className="mt-3" key={attempt}>
        {q.kind === "mcq" && <Choices options={q.options} answer={q.answer} picked={result ? (result.response as { choice: number }).choice : null} onPick={(i) => submit({ kind: "mcq", choice: i })} />}
        {q.kind === "true-false" && (
          <Choices
            options={["True", "False"]}
            answer={q.answer ? 0 : 1}
            picked={result ? ((result.response as { choice: boolean }).choice ? 0 : 1) : null}
            onPick={(i) => submit({ kind: "true-false", choice: i === 0 })}
          />
        )}
        {q.kind === "order" && <OrderList items={q.items} seed={`${q.id}:${attempt}`} answered={answered} onSubmit={(choice) => submit({ kind: "order", choice })} />}
        {q.kind === "identify" && <IdentifyPick step={q.scene.step} answer={q.answer} answered={answered} onSubmit={(m) => submit({ kind: "identify", choice: m })} />}
        {q.kind === "match" && <MatchPairs q={q} seed={`${q.id}:${attempt}`} answered={answered} onSubmit={(choice) => submit({ kind: "match", choice })} />}
        {q.kind === "logic" && <LogicAnswer q={q} answered={answered} picked={result ? (result.response as { choice: 0 | 1 }).choice : null} onPick={(choice) => submit({ kind: "logic", choice })} />}
        {q.kind === "calculation" && <CalcAnswer q={q} answered={answered} onSubmit={(choice) => submit({ kind: "calculation", choice })} />}
        {q.kind === "model" && <ModelAnswer modelId={q.modelId} level={q.level} answered={answered} onSubmit={(id, ancestors) => submit({ kind: "model", choice: id, ancestors })} />}
      </div>
      {result && (
        <div className={cn("mt-3 rounded-lg p-3 text-sm", result.correct ? "bg-success/10" : "bg-danger/10")} role="status" data-testid="feedback">
          <p className={cn("font-semibold", result.correct ? "text-success" : "text-danger")}>{result.correct ? "Correct." : "Not quite."}</p>
          {q.kind === "order" && !result.correct && (
            <p className="mt-1 text-foreground">
              {Math.round(orderScore(q, (result.response as { choice: string[] }).choice) * q.items.length)} of {q.items.length} in the right place. The order is: {q.items.join(" → ")}.
            </p>
          )}
          {q.kind === "calculation" && (
            <p className="mt-1 text-foreground">
              Answer: {q.answer}
              {q.unit ? ` ${q.unit}` : ""}. {q.working}
            </p>
          )}
          {q.kind === "logic" && (
            <p className="mt-1 font-mono text-xs text-foreground">
              {logicTrace(q).map((n) => `${n.id} = ${n.gate}(${n.from.join(", ")}) = ${n.value}`).join("; ")}
            </p>
          )}
          {q.kind === "match" && !result.correct && <p className="mt-1 text-foreground">{q.pairs.map((p) => `${p.left}: ${p.right}`).join("; ")}.</p>}
          {q.kind === "identify" && !result.correct && <p className="mt-1 text-foreground">The answer is {q.answer.map((m) => MATERIAL_LABEL[m as RenderMaterial] ?? m).join(" or ")}.</p>}
          <p className="mt-1 text-muted-foreground">{q.explanation}</p>
          {q.source && sources?.[q.source] && <p className="mt-1 text-xs text-muted-foreground">Source: {sources[q.source]}</p>}
          <div className="mt-2 flex flex-wrap gap-3">
            {LAB_ENABLED && q.kind === "model" && q.lab && (
              <Link href={labHref(q.lab, { from, task: q.prompt })} className="text-xs font-medium text-brand hover:underline">
                Look closer in the {LABS[q.lab.lab].title} →
              </Link>
            )}
            {allowRetry && (
              <button type="button" onClick={reset} className="text-xs font-medium text-brand hover:underline">
                Try again
              </button>
            )}
          </div>
        </div>
      )}
    </fieldset>
  );
}

function Choices({ options, answer, picked, onPick }: { options: string[]; answer: number; picked: number | null; onPick(i: number): void }) {
  const answered = picked !== null;
  return (
    <div className="space-y-2">
      {options.map((opt, i) => {
        const right = i === answer;
        const mine = i === picked;
        return (
          <button
            key={opt}
            type="button"
            disabled={answered}
            onClick={() => onPick(i)}
            aria-pressed={mine}
            className={cn(
              "flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              !answered && "border-border hover:border-brand/40 hover:bg-muted/40",
              answered && right && "border-success/50 bg-success/5",
              answered && mine && !right && "border-danger/50 bg-danger/5",
              answered && !mine && !right && "border-border opacity-70",
            )}
            data-testid="option"
          >
            <span>{opt}</span>
            {answered && right && <span className="ml-auto text-xs font-semibold text-success">Answer</span>}
            {answered && mine && !right && <span className="ml-auto text-xs font-semibold text-danger">Your pick</span>}
          </button>
        );
      })}
    </div>
  );
}

function OrderList({ items, seed, answered, onSubmit }: { items: string[]; seed: string; answered: boolean; onSubmit(order: string[]): void }) {
  const [order, setOrder] = useState(() => shuffled(items, seed));
  const move = (i: number, d: -1 | 1) =>
    setOrder((o) => {
      const n = o.slice();
      [n[i], n[i + d]] = [n[i + d], n[i]];
      return n;
    });
  return (
    <div className="space-y-2">
      <ol className="space-y-1.5" aria-label="Your order">
        {order.map((it, i) => (
          <li key={it} className={cn("flex items-center gap-2 rounded-lg border px-3 py-2 text-sm", answered && (items[i] === it ? "border-success/50 bg-success/5" : "border-danger/50 bg-danger/5"), !answered && "border-border")} data-testid="order-item">
            <span className="w-5 font-mono text-xs text-muted-foreground">{i + 1}.</span>
            <span className="flex-1">{it}</span>
            {!answered && (
              <span className="flex gap-1">
                <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move "${it}" up`} className="rounded border border-border px-2 py-0.5 text-xs disabled:opacity-30 hover:bg-muted" data-testid="move-up">
                  ↑
                </button>
                <button type="button" onClick={() => move(i, 1)} disabled={i === order.length - 1} aria-label={`Move "${it}" down`} className="rounded border border-border px-2 py-0.5 text-xs disabled:opacity-30 hover:bg-muted" data-testid="move-down">
                  ↓
                </button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {!answered && <CheckButton onClick={() => onSubmit(order)} />}
    </div>
  );
}

function IdentifyPick({ step, answer, answered, onSubmit }: { step: string; answer: string[]; answered: boolean; onSubmit(m: RenderMaterial): void }) {
  const state = useMemo(() => runner.after(defaultValues(), stepIndex(step)), [step]);
  const range = useMemo(() => sectionRange([state]), [state]);
  const materials = useMemo(() => presentMaterials([state]), [state]);
  const [picked, setPicked] = useState<RenderMaterial | null>(null);
  const shownPick = answered ? ((answer[0] as RenderMaterial) ?? picked) : picked;
  return (
    <div className="space-y-2">
      <div className="max-w-xl">
        <CrossSectionView state={state} hidden={new Set()} yRange={range} onPick={answered ? undefined : setPicked} picked={shownPick} testId="identify-section" />
      </div>
      <p className="text-xs text-muted-foreground">Click a region of the cross-section, or choose from the list. Drawn at equal horizontal and vertical scale; very thin films are drawn thicker so they stay visible.</p>
      <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Materials in this cross-section">
        {materials.map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={picked === m}
            disabled={answered}
            onClick={() => setPicked(m)}
            className={cn("rounded-full border px-2.5 py-0.5 text-xs", picked === m ? "border-brand bg-brand/10 text-brand" : "border-border text-muted-foreground hover:bg-muted")}
            data-testid={`pick-${m}`}
          >
            {MATERIAL_LABEL[m]}
          </button>
        ))}
      </div>
      {!answered && (
        <p className="text-sm text-foreground" aria-live="polite">
          {picked ? (
            <>
              Selected: <span className="font-semibold">{MATERIAL_LABEL[picked]}</span>
            </>
          ) : (
            "Nothing selected yet."
          )}
        </p>
      )}
      {!answered && <CheckButton disabled={!picked} onClick={() => picked && onSubmit(picked)} />}
    </div>
  );
}

function ModelAnswer({ modelId, level, answered, onSubmit }: { modelId: string; level?: string; answered: boolean; onSubmit(id: string, ancestors: string[]): void }) {
  const [pick, setPick] = useState<{ id: string; label: string; ancestors: string[] } | null>(null);
  const onPick = useCallback((id: string, label: string, ancestors: string[]) => setPick({ id, label, ancestors }), []);
  return (
    <div className="space-y-2">
      <ModelPick modelId={modelId} level={level} disabled={answered} onPick={onPick} />
      <p className="text-xs text-muted-foreground">Drag to rotate, scroll or pinch to zoom, and click a part to select it. The model is a simplified illustration, not to scale.</p>
      {!answered && (
        <p className="text-sm text-foreground" aria-live="polite" data-testid="model-picked">
          {pick ? (
            <>
              Selected: <span className="font-semibold">{pick.label}</span>
            </>
          ) : (
            "Nothing selected yet."
          )}
        </p>
      )}
      {!answered && <CheckButton disabled={!pick} onClick={() => pick && onSubmit(pick.id, pick.ancestors)} />}
    </div>
  );
}

function MatchPairs({ q, seed, answered, onSubmit }: { q: MatchQuestion; seed: string; answered: boolean; onSubmit(c: Record<string, string>): void }) {
  const rights = useMemo(() => shuffled(q.pairs.map((p) => p.right), seed), [q.pairs, seed]);
  const [pick, setPick] = useState<Record<string, string>>({});
  const ready = q.pairs.every((p) => pick[p.left]);
  return (
    <div className="space-y-2">
      {q.pairs.map((p) => (
        <div key={p.left} className="flex flex-wrap items-center gap-2 text-sm">
          <span className="w-40 shrink-0 font-medium">{p.left}</span>
          <select
            value={pick[p.left] ?? ""}
            disabled={answered}
            onChange={(e) => setPick({ ...pick, [p.left]: e.target.value })}
            aria-label={`Match for ${p.left}`}
            className={cn("min-w-0 flex-1 rounded-lg border bg-background px-2 py-1.5", answered ? (pick[p.left] === p.right ? "border-success/50" : "border-danger/50") : "border-border")}
            data-testid={`match-${p.left}`}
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
      {!answered && <CheckButton disabled={!ready} onClick={() => onSubmit(pick)} />}
    </div>
  );
}

function LogicAnswer({ q, answered, picked, onPick }: { q: LogicQuestion; answered: boolean; picked: 0 | 1 | null; onPick(v: 0 | 1): void }) {
  const right = logicOutput(q);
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
      <div className="flex gap-2" role="group" aria-label="Output value">
        {([0, 1] as const).map((v) => (
          <button
            key={v}
            type="button"
            disabled={answered}
            onClick={() => onPick(v)}
            className={cn(
              "w-16 rounded-lg border py-2 font-mono text-sm",
              !answered && "border-border hover:border-brand/40 hover:bg-muted/40",
              answered && v === right && "border-success/50 bg-success/5",
              answered && picked === v && v !== right && "border-danger/50 bg-danger/5",
            )}
            data-testid={`logic-${v}`}
          >
            {v}
          </button>
        ))}
      </div>
    </div>
  );
}

function CalcAnswer({ q, answered, onSubmit }: { q: CalculationQuestion; answered: boolean; onSubmit(n: number): void }) {
  const [v, setV] = useState("");
  const n = Number(v);
  const ok = v.trim() !== "" && Number.isFinite(n);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <input
          type="number"
          inputMode="decimal"
          value={v}
          disabled={answered}
          onChange={(e) => setV(e.target.value)}
          aria-label="Your answer"
          className="w-40 rounded-lg border border-border bg-background px-3 py-1.5 text-sm"
          data-testid="calc-input"
        />
        {q.unit && <span className="text-sm text-muted-foreground">{q.unit}</span>}
      </div>
      {!answered && <CheckButton disabled={!ok} onClick={() => onSubmit(n)} />}
    </div>
  );
}

function CheckButton({ onClick, disabled }: { onClick(): void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-lg bg-brand px-4 py-1.5 text-sm font-semibold text-brand-foreground transition-opacity hover:opacity-90 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid="check"
    >
      Check answer
    </button>
  );
}
