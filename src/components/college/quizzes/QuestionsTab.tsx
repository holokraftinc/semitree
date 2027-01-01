"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useAuth } from "@/components/auth/context";
import type { Db } from "@/lib/college/api";
import { createBank, deleteBank, renameBank, type ListedBank } from "@/lib/college/quizzes";
import { questionHref } from "@/lib/college/routes";
import { ConfirmDialog, Dialog, Panel } from "../ui";
import { Check, count, type CourseProps } from "../courses/shared";
import { QuestionBrowser } from "./QuestionBrowser";

/** The question banks a teacher can use: this course's, and the college's own. */
export function QuestionsTab({ db, course, rights, sections }: CourseProps) {
  const [dialog, setDialog] = useState<"new" | ListedBank | null>(null);
  const [deleting, setDeleting] = useState<ListedBank | null>(null);
  const whole = rights.course.includes("manage_activities");
  const section = whole ? null : (sections.find((s) => rights.sections[s.id]?.includes("manage_activities"))?.id ?? null);
  return (
    <Panel title="Question bank" intro="Write questions once and use them in any quiz. Students never see a bank." testId="question-bank">
      <QuestionBrowser
        db={db}
        institution={course.institution_id}
        href={(q) => questionHref(course.id, { id: q.id })}
        head={(list, filter, reload) => {
          const mine = list.banks.filter((b) => b.can_edit);
          const chosen = mine.find((b) => b.id === filter.bank) ?? mine.find((b) => b.course_id === course.id) ?? mine[0];
          return (
            <div className="mb-5 space-y-4">
              <div className="flex flex-wrap gap-2">
                {chosen && (
                  <ButtonLink size="sm" href={questionHref(course.id, { bank: chosen.id })} data-testid="new-question">
                    Write a question
                  </ButtonLink>
                )}
                <Button size="sm" variant={chosen ? "outline" : "primary"} onClick={() => setDialog("new")} data-testid="new-bank">
                  Add a bank
                </Button>
              </div>
              {list.banks.length === 0 ? (
                <p className="text-sm text-muted-foreground">Start with a bank, such as one for this course. Questions go into it.</p>
              ) : (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium">{count(list.banks.length, "bank")}</summary>
                  <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                    {list.banks.map((b) => (
                      <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-testid="bank">
                        <span className="min-w-0 break-words">
                          <span className="font-medium">{b.name}</span>
                          <span className="block text-muted-foreground">
                            {b.course ? `Course ${b.course}` : "Whole college"}, {count(b.questions, "question")}
                            {!b.can_edit && ", to use only"}
                          </span>
                        </span>
                        {b.can_edit && (
                          <span className="flex gap-1">
                            <Button size="sm" variant="ghost" onClick={() => setDialog(b)}>
                              Rename
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setDeleting(b)}>
                              Delete
                            </Button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <Dialog open={dialog !== null} onClose={() => setDialog(null)} title={dialog === "new" ? "Add a bank" : "Rename the bank"} testId="bank-dialog">
                <BankForm
                  db={db}
                  course={course}
                  bank={dialog === "new" ? null : dialog}
                  college={rights.admin}
                  section={section}
                  done={() => {
                    setDialog(null);
                    reload();
                  }}
                />
              </Dialog>
              <ConfirmDialog
                open={deleting !== null}
                onClose={() => setDeleting(null)}
                title={`Delete ${deleting?.name ?? ""}?`}
                confirm="Delete it"
                danger
                run={async () => {
                  const r = await deleteBank(db, deleting!.id);
                  if (r.error === null) reload();
                  return r.error;
                }}
              >
                Its {count(deleting?.questions ?? 0, "question")} go too, and this can&apos;t be undone. A bank with a question that is in a quiz can&apos;t be deleted.
              </ConfirmDialog>
            </div>
          );
        }}
      />
    </Panel>
  );
}

function BankForm({ db, course, bank, college, section, done }: { db: Db; course: CourseProps["course"]; bank: ListedBank | null; college: boolean; section: string | null; done: () => void }) {
  const { notify } = useAuth();
  const [name, setName] = useState(bank?.name ?? course.title);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (name.trim().length < 2) return setError("Enter a name.");
        setBusy(true);
        const r = await (bank ? renameBank(db, bank.id, name) : createBank(db, course, name, all ? "college" : { section }));
        setBusy(false);
        if (r.error !== null) return setError(r.error);
        notify(bank ? "Renamed." : "The bank is ready.");
        done();
      }}
    >
      <Input label="Name" name="bank-name" maxLength={150} value={name} onChange={(e) => setName(e.target.value)} />
      {!bank && college && <Check label="For the whole college" help="All its teachers can use the questions. Only administrators can change them." checked={all} onChange={(e) => setAll(e.target.checked)} />}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" disabled={busy} data-testid="save-bank">
        {busy ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
