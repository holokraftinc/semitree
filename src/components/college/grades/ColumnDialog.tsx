"use client";

import Link from "next/link";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Field, fieldBase, Input } from "@/components/ui/Input";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { releaseMarks } from "@/lib/college/assignments";
import { activityHref, addColumn, CATEGORY_OPTIONS, categoryName, deleteColumn, n2, saveColumn, type Category, type Column, type Gradebook } from "@/lib/college/grades";
import { cn } from "@/lib/utils/cn";
import { Dialog } from "../ui";

/** What a column is, how much it counts, and whether students see it. Without `column`: a new one of the teacher's own. */
export function ColumnDialog({ db, course, book, column: c, sections, onClose, done }: { db: Db; course: { id: string; institution_id: string }; book: Gradebook; column: Column | null; sections: Array<{ id: string; name: string }>; onClose: () => void; done: () => void }) {
  const { notify } = useAuth();
  const own = !c || c.own;
  const mine = sections.filter((s) => book.can_add || book.can_columns.includes(s.id));
  const [title, setTitle] = useState(c?.title ?? "");
  const [max, setMax] = useState(c ? n2(c.max) : "");
  const [category, setCategory] = useState<Category>(c?.category ?? "internal");
  const [weight, setWeight] = useState(c ? n2(c.weight) : "1");
  const [section, setSection] = useState(book.can_add ? "" : (mine[0]?.id ?? ""));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const after = (r: { error: string | null }, said: string) => {
    setBusy(false);
    setError(r.error);
    if (r.error !== null) return;
    notify(said);
    done();
  };
  const href = c && activityHref(c.kind, c.activity_id);
  const may = !c || c.can_edit;
  return (
    <Dialog open onClose={() => !busy && onClose()} title={c?.title ?? "Add a column"} testId="column-dialog">
      <div className="space-y-5 text-sm">
        {!c && <p className="text-muted-foreground">For marks without an assignment, quiz or examination in Semitree: a lab record, attendance, a viva or a paper test.</p>}
        {c && (
          <p className="text-muted-foreground">
            {[c.own ? "Your own column" : categoryName(c.category), `of ${n2(c.max)} marks`, c.section && `Section ${c.section}`].filter(Boolean).join(", ")}.{" "}
            {href && (
              <Link href={href} className="font-medium text-brand hover:underline">
                Open it
              </Link>
            )}
          </p>
        )}
        {c?.can_release && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3">
            <p>{c.released ? "Students see these marks." : "Students don't see these marks yet."}</p>
            <Button
              size="sm"
              variant={c.released ? "outline" : "primary"}
              disabled={busy}
              data-testid="release-column"
              onClick={async () => {
                setBusy(true);
                after(await releaseMarks(db, c.id, !c.released), c.released ? "The marks are hidden again." : "The marks are released.");
              }}
            >
              {c.released ? "Hide them again" : "Release the marks"}
            </Button>
          </div>
        )}
        {may && (
          <form
            noValidate
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const m = Number(max);
              const w = Number(weight);
              if (own && !title.trim()) return setError("Give the column a name.");
              if (own && (max.trim() === "" || !(m > 0 && m <= 100000))) return setError("Enter the highest marks, for example 10.");
              if (weight.trim() === "" || !(w >= 0 && w <= 1000)) return setError("Enter how many times it counts: 1 as usual, 0 for not at all.");
              setBusy(true);
              after(
                c
                  ? await saveColumn(db, c.id, { ...(c.own && { title: title.trim(), max_marks: m }), category: c.chosen === null && category === c.category ? null : category, weight: w })
                  : await addColumn(db, course, { title, max_marks: m, category, section_id: section || null }),
                c ? "Saved." : "The column is in the gradebook.",
              );
            }}
          >
            {own && <Input label="Name" name="title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />}
            {own && <Input label="Highest marks" name="max" type="number" min={0} step="any" value={max} onChange={(e) => setMax(e.target.value)} />}
            <Field id="column-category" label="Counts as" help={category === "bonus" ? "Bonus marks are added to the total, up to the highest bonus in the grading rules. Nobody loses anything without them." : undefined}>
              {(aria) => (
                <select {...aria} value={category} onChange={(e) => setCategory(e.target.value as Category)} className={cn(fieldBase, "h-10 w-full")} data-testid="column-category">
                  {CATEGORY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {c && category !== "bonus" && <Input label="Counts how many times" name="weight" type="number" min={0} step="any" value={weight} onChange={(e) => setWeight(e.target.value)} help="1 as usual, 2 for twice, 0 to leave it out of the result." />}
            {!c && mine.length > 0 && (
              <Field id="column-section" label="For">
                {(aria) => (
                  <select {...aria} value={section} onChange={(e) => setSection(e.target.value)} className={cn(fieldBase, "h-10 w-full")}>
                    {book.can_add && <option value="">Everybody in the course</option>}
                    {mine.map((s) => (
                      <option key={s.id} value={s.id}>
                        Section {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={busy} data-testid="save-column">
                {busy ? "Saving…" : c ? "Save" : "Add the column"}
              </Button>
              {c?.own &&
                (asking ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      after(await deleteColumn(db, c.id), "The column is deleted.");
                    }}
                  >
                    Yes, delete it
                  </Button>
                ) : (
                  <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(true)}>
                    Delete the column
                  </Button>
                ))}
            </div>
          </form>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
}
