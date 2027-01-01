"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { fieldBase } from "@/components/ui/Input";
import type { EditorLanguage } from "@/components/chip-lab/editor/editor-types";
import { CalcAnswer, Choices } from "@/components/quizzes/AnswerInput";
import { ReadOnlyCode } from "@/features/chip-lab/sharing/ReadOnlyCode";
import type { Db } from "@/lib/college/api";
import { answerWords, isAnswered, isCodeText, inText, kindLabel, questionImageUrl, RELEASE_LEVELS, verdict, type AnsweredQuestion, type Body, type PaperQuestion } from "@/lib/college/quizzes";
import { moment } from "@/lib/college/text";
import { formatDuration } from "@/lib/learn/serverQuiz";
import { cn } from "@/lib/utils/cn";

/** Code in the Chip Lab's colours, as tall as it needs up to a limit. */
export function Code({ text, language, label }: { text: string; language?: string; label: string }) {
  const lang: EditorLanguage = language === "systemverilog" || language === "vhdl" ? language : "verilog";
  return (
    <div className="overflow-hidden rounded-lg border border-border" style={{ height: Math.min(Math.max(text.split("\n").length, 2), 24) * 21 + 20 }}>
      <ReadOnlyCode text={text} language={lang} label={label} />
    </div>
  );
}
export const Plain = ({ text, testId }: { text: string; testId?: string }) => (
  <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed" tabIndex={0} data-testid={testId}>
    {text}
  </pre>
);

/** Pictures of questions are private files: the address is asked for, and works for some hours. */
export function QuestionImage({ db, path, alt }: { db: Db; path: string; alt: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setUrl(undefined);
    void questionImageUrl(db, path).then((u) => live && setUrl(u));
    return () => {
      live = false;
    };
  }, [db, path]);
  if (url === undefined) return <div className="grid h-40 place-items-center rounded-lg border border-border text-sm text-muted-foreground">Loading the picture…</div>;
  if (url === null) return <p className="rounded-lg border border-border p-3 text-sm text-muted-foreground">The picture couldn&apos;t be loaded. It shows: {alt}</p>;
  // eslint-disable-next-line @next/next/no-img-element -- static export, and a signed address
  return <img src={url} alt={alt} className="max-h-[28rem] max-w-full rounded-lg border border-border bg-white object-contain" data-testid="question-image" />;
}

/** What is asked: the words, the picture and the code. The same for the student, the preview and the review. */
export function Asked({ db, q }: { db: Db; q: Pick<PaperQuestion, "prompt" | "body" | "image" | "image_alt"> }) {
  return (
    <div className="space-y-3">
      <p className="whitespace-pre-wrap break-words font-medium" data-testid="prompt">
        {q.prompt}
      </p>
      {q.image && <QuestionImage db={db} path={q.image} alt={q.image_alt ?? ""} />}
      {q.body.code && <Code text={q.body.code} language={q.body.language} label="Code of the question (read-only)" />}
    </div>
  );
}

const Mono = ({ label, rows, value, onChange, testId }: { label: string; rows: number; value: unknown; onChange: (v: string) => void; testId: string }) => (
  <textarea aria-label={label} rows={rows} spellCheck={false} autoCapitalize="off" autoCorrect="off" maxLength={60000} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value)} className={cn(fieldBase, "w-full font-mono text-sm leading-relaxed")} data-testid={testId} />
);

/** The place for the answer. null takes an answer back. */
export function AnswerField({ q, value, onChange }: { q: Pick<PaperQuestion, "kind" | "body">; value: unknown; onChange: (v: unknown) => void }) {
  const body: Body = q.body;
  const options = body.options ?? [];
  switch (q.kind) {
    case "mcq":
      return <Choices options={options} picked={typeof value === "number" ? value : null} onPick={onChange} />;
    case "multi": {
      const on = Array.isArray(value) ? (value as number[]) : [];
      return (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Choose all that are right.</p>
          <Choices
            many
            options={options}
            picked={on}
            onPick={(i) => {
              const next = on.includes(i) ? on.filter((x) => x !== i) : [...on, i].sort((a, b) => a - b);
              onChange(next.length ? next : null);
            }}
          />
        </div>
      );
    }
    case "true-false":
      return <Choices options={["True", "False"]} picked={value === true ? 0 : value === false ? 1 : null} onPick={(i) => onChange(i === 0)} />;
    case "calculation":
      return <CalcAnswer unit={body.unit} value={typeof value === "number" ? value : null} onChange={onChange} onClear={() => onChange(null)} />;
    case "blanks": {
      const given = Array.isArray(value) ? (value as string[]) : [];
      return (
        <ol className="space-y-2">
          {Array.from({ length: body.blanks ?? 1 }, (_, i) => (
            <li key={i} className="flex items-center gap-2 text-sm">
              <span className="w-16 shrink-0 text-muted-foreground">Blank {i + 1}</span>
              <input
                aria-label={`Blank ${i + 1}`}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                maxLength={500}
                value={given[i] ?? ""}
                onChange={(e) => {
                  const next = Array.from({ length: body.blanks ?? 1 }, (_, n) => (n === i ? e.target.value : (given[n] ?? "")));
                  onChange(isAnswered(next) ? next : null);
                }}
                className={cn(fieldBase, "h-9 min-w-0 flex-1 sm:max-w-md")}
                data-testid="blank"
              />
            </li>
          ))}
        </ol>
      );
    }
    case "error-line":
      return (
        <label className="flex items-center gap-2 text-sm">
          Line
          <input
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            value={typeof value === "number" ? value : ""}
            onChange={(e) => onChange(/^\d{1,6}$/.test(e.target.value) ? Number(e.target.value) : null)}
            className={cn(fieldBase, "h-9 w-28")}
            data-testid="line"
          />
        </label>
      );
    case "output":
      return <Mono label="What the code prints" rows={5} value={value} onChange={(v) => onChange(v === "" ? null : v)} testId="output-answer" />;
    case "code":
    case "testbench":
      return <Mono label="Your code" rows={16} value={value} onChange={(v) => onChange(v === "" ? null : v)} testId="code-answer" />;
    default:
      return <textarea aria-label="Your answer" rows={4} maxLength={20000} value={typeof value === "string" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)} className={cn(fieldBase, "w-full")} data-testid="text-answer" />;
  }
}

const VERDICT = { right: ["Right", "success"], partly: ["Partly right", "warning"], wrong: ["Wrong", "danger"], empty: ["Not answered", "neutral"], waiting: ["Waits for the teacher", "info"] } as const;
export const number = (n: number) => String(Number(n));

function Given({ q, v, label, right }: { q: PaperQuestion; v: unknown; label: string; right?: boolean }) {
  const code = isCodeText(q.kind) && typeof v === "string" && isAnswered(v);
  return (
    <div className="space-y-1 text-sm" data-testid={right ? "right-answer" : "given-answer"}>
      <p className={cn(!code && "inline", "text-muted-foreground")}>{label}:{!code && " "}</p>
      {!code ? <span className="whitespace-pre-wrap break-words font-medium">{answerWords(q, v, right)}</span> : q.kind === "output" ? <Plain text={v} /> : <Code text={v} language="verilog" label={`${label} (read-only)`} />}
    </div>
  );
}

/**
 * One question of a handed-in attempt: the answer given, how it went and, where they came along, the right answer and the explanation.
 * `plain`: only the question with its answer, when nobody has answered it.
 */
export function Reviewed({ db, q, n, children, plain = false }: { db: Db; q: AnsweredQuestion; n: number; children?: ReactNode; plain?: boolean }) {
  const v = verdict(q);
  const options = q.body.options;
  const answer = q.answer;
  const shown = answer !== undefined && answer !== null;
  const good = (i: number) => (Array.isArray(answer) ? answer.includes(i) : answer === i);
  const mine = (i: number) => (Array.isArray(q.response) ? q.response.includes(i) : q.response === i);
  return (
    <li className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-card sm:p-5" data-testid="reviewed-question" data-verdict={v} id={`q-${q.question_id}`}>
      {!plain && <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p className="text-muted-foreground">
          Question {n}, {q.kind === "rtl" ? "coding task" : inText(kindLabel(q.kind))}
        </p>
        <p className="flex items-center gap-2">
          <Badge variant={VERDICT[v][1]}>{VERDICT[v][0]}</Badge>
          <span className="tabular-nums" data-testid="awarded">
            {q.awarded === null ? "–" : number(q.awarded)} of {number(q.marks)}
          </span>
        </p>
      </div>}
      <Asked db={db} q={q} />
      {q.kind === "rtl" ? null : options ? (
        <ul className="space-y-1.5">
          {options.map((o, i) => (
            <li key={i} className={cn("flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm", shown && good(i) ? "border-success/50 bg-success/5" : mine(i) ? "border-foreground/40" : "border-border")}>
              <span className="min-w-0 break-words">{o}</span>
              <span className="flex gap-1.5 text-xs">
                {mine(i) && <Badge>Chosen</Badge>}
                {shown && good(i) && <Badge variant="success">Right answer</Badge>}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <>
          {!plain && <Given q={q} v={q.response} label="Answer given" />}
          {shown && isAnswered(answer) && <Given q={q} v={answer} label={q.kind === "code" || q.kind === "testbench" ? "Model answer" : "Right answer"} right />}
          {!!q.accepted?.length && <p className="text-sm text-muted-foreground">{shown && isAnswered(answer) ? "Also accepted" : "Accepted"}: {q.accepted.join(", ")}</p>}
          {!!q.tolerance && <p className="text-sm text-muted-foreground">Accepted within ±{q.tolerance}.</p>}
        </>
      )}
      {q.explanation && (
        <div className="rounded-lg bg-muted/50 p-3 text-sm" data-testid="explanation">
          <p className="font-medium">Explanation</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{q.explanation}</p>
        </div>
      )}
      {children}
    </li>
  );
}

export function Tiles({ rows }: { rows: Array<[string, ReactNode] | false | null> }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {rows
        .filter((r): r is [string, ReactNode] => !!r)
        .map(([label, v]) => (
          <div key={label} className="rounded-xl border border-border bg-card p-4 shadow-card">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-xl font-bold tabular-nums" data-testid={`tile-${label.toLowerCase().replace(/ /g, "-")}`}>
              {v}
            </dd>
          </div>
        ))}
    </dl>
  );
}

/** When results come out, in a sentence for students (`you`) or teachers. */
export function releaseWords(mode: string, level: string, at: string | null, word = "quiz"): string {
  const what = RELEASE_LEVELS.find((l) => l.value === level);
  const when = { manual: "when the teacher releases them", immediately: "right after handing in", after_close: at ? `when the ${word} ends, ${moment(at)}` : `when the ${word} ends`, on_date: at ? `on ${moment(at)}` : "on a date" }[mode] ?? "";
  const parts = ["the score", "which answers were right", "the right answers", "the explanations", "the class average"].slice(0, ["score", "correctness", "answers", "explanations", "full"].indexOf(what?.value ?? "score") + 1);
  return `${when.charAt(0).toUpperCase()}${when.slice(1)}: ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}.`;
}
export const took = (seconds: number | null) => (seconds === null ? "" : formatDuration(seconds));
