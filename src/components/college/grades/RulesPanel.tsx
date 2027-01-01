"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { fieldBase, Input } from "@/components/ui/Input";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { categoriesName, EXAMPLE_GRADES, n2, rulesForm, rulesProblems, saveRules, WEIGHTED, weightSum, type Rules, type RulesForm } from "@/lib/college/grades";
import { cn } from "@/lib/utils/cn";
import { Panel } from "../ui";
import { Check } from "../courses/shared";

/** The rules in sentences, for everybody who can't change them, students too. */
export function RulesWords({ rules: r }: { rules: Rules }) {
  const shares = WEIGHTED.filter((w) => r.weights[w] > 0);
  const lines = [
    r.method === "weighted" ? `The result is made of ${shares.map((w) => `${categoriesName(w).toLowerCase()} ${n2(r.weights[w])}%`).join(", ")}.` : "All marks are added up, and every mark counts the same.",
    `The course has ${n2(r.total_marks)} marks.${r.passing_marks !== null ? ` You pass with ${n2(r.passing_marks)}.` : ""}`,
    r.missing_zero ? "Work that isn't handed in counts as 0." : "Work that isn't handed in is left out.",
    r.bonus_max > 0 && `Up to ${n2(r.bonus_max)} bonus marks are added.`,
    r.boundaries.length > 0 && `Grades: ${r.boundaries.map((b) => `${b.grade} from ${n2(b.from)}%`).join(", ")}.`,
  ].filter((x): x is string => !!x);
  return (
    <ul className="space-y-1 text-sm" data-testid="rules-words">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

export function RulesPanel({ db, course, rules, edit, released, done }: { db: Db; course: string; rules: Rules; edit: boolean; /** Whether any student already has a final result. */ released: boolean; done: () => void }) {
  const { notify } = useAuth();
  const [f, setF] = useState<RulesForm>(() => rulesForm(rules));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (v: Partial<RulesForm>) => setF((x) => ({ ...x, ...v }));
  const bad = rulesProblems(f);
  const shown = tried ? bad : {};
  if (!edit)
    return (
      <Panel title="Grading rules" testId="rules" intro="Only teachers of the whole course can change them.">
        <RulesWords rules={rules} />
      </Panel>
    );
  const setGrade = (i: number, v: Partial<{ grade: string; from: string }>) => set({ boundaries: f.boundaries.map((b, k) => (k === i ? { ...b, ...v } : b)) });
  return (
    <Panel title="Grading rules" testId="rules" intro={rules.set ? "Every total in the gradebook follows them at once." : "Nothing is set yet: all marks are added up, out of 100."}>
      <form
        noValidate
        className="max-w-2xl space-y-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setTried(true);
          if (Object.keys(bad).length) return;
          setBusy(true);
          const r = await saveRules(db, course, f);
          setBusy(false);
          setError(r.error);
          if (r.error !== null) return;
          notify("The grading rules are saved.");
          done();
        }}
      >
        {released && <Alert variant="info">Some students already have a final result. New rules don&apos;t change it. To correct a result, approve it again with a reason.</Alert>}
        <fieldset className="space-y-2 text-sm">
          <legend className="mb-1 font-medium">How marks become a result</legend>
          {(
            [
              ["points", "Add up all marks", "A test of 50 marks counts five times as much as one of 10."],
              ["weighted", "Give each kind of work a share", "For example examinations 50%, assignments 30%, quizzes 20%, whatever their marks are."],
            ] as const
          ).map(([v, label, help]) => (
            <label key={v} className="flex items-start gap-2.5">
              <input type="radio" name="method" value={v} checked={f.method === v} onChange={() => set({ method: v })} className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" data-testid={`method-${v}`} />
              <span>
                {label}
                <span className="block text-muted-foreground">{help}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {f.method === "weighted" && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Shares, in per cent</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {WEIGHTED.map((w) => (
                <Input key={w} label={categoriesName(w)} name={`weight-${w}`} type="number" min={0} max={100} step="any" value={f.weights[w]} onChange={(e) => set({ weights: { ...f.weights, [w]: e.target.value } })} />
              ))}
            </div>
            <p className={cn("text-sm tabular-nums", weightSum(f) === 100 ? "text-muted-foreground" : "font-medium text-warning")} data-testid="weight-sum">
              Together {n2(weightSum(f))} of 100
            </p>
            {shown.weights && <p role="alert" className="text-sm font-medium text-danger">{shown.weights}</p>}
          </fieldset>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="Marks of the course" name="total" type="number" min={1} step="any" value={f.total} onChange={(e) => set({ total: e.target.value })} error={shown.total} />
          <Input label="Pass mark" name="pass" type="number" min={0} step="any" value={f.pass} onChange={(e) => set({ pass: e.target.value })} error={shown.pass} help="Empty: none" />
          <Input label="Highest bonus" name="bonus" type="number" min={0} step="any" value={f.bonus} onChange={(e) => set({ bonus: e.target.value })} error={shown.bonus} help="In marks of the course" />
        </div>
        <Check label="Work that isn't handed in counts as 0" help="Only after its time is over. Otherwise it is left out." checked={f.missing_zero} onChange={(e) => set({ missing_zero: e.target.checked })} data-testid="missing-zero" />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Grades</legend>
          {f.boundaries.length === 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              No grades.
              <Button type="button" size="sm" variant="outline" onClick={() => set({ boundaries: EXAMPLE_GRADES.map((g) => ({ ...g })) })} data-testid="example-grades">
                Start with a ten-point scale
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => set({ boundaries: [{ grade: "", from: "" }] })}>
                Start empty
              </Button>
            </div>
          ) : (
            <>
              <ul className="space-y-2">
                {f.boundaries.map((b, i) => (
                  <li key={i} className="flex items-center gap-2 text-sm">
                    <input aria-label={`Name of grade ${i + 1}`} maxLength={20} value={b.grade} onChange={(e) => setGrade(i, { grade: e.target.value })} className={cn(fieldBase, "h-9 w-24")} />
                    from
                    <input aria-label={`Grade ${i + 1} starts at, in per cent`} type="number" min={0} max={100} step="any" value={b.from} onChange={(e) => setGrade(i, { from: e.target.value })} className={cn(fieldBase, "h-9 w-20")} />%
                    <Button type="button" size="sm" variant="ghost" aria-label={`Remove grade ${b.grade || i + 1}`} onClick={() => set({ boundaries: f.boundaries.filter((_, k) => k !== i) })}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
              {f.boundaries.length < 15 && (
                <Button type="button" size="sm" variant="outline" onClick={() => set({ boundaries: [...f.boundaries, { grade: "", from: "" }] })}>
                  Add a grade
                </Button>
              )}
              {shown.boundaries && <p role="alert" className="text-sm font-medium text-danger">{shown.boundaries}</p>}
            </>
          )}
        </fieldset>
        {error && <Alert variant="danger">{error}</Alert>}
        <Button type="submit" disabled={busy} data-testid="save-rules">
          {busy ? "Saving…" : "Save the rules"}
        </Button>
      </form>
    </Panel>
  );
}
